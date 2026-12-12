/**
 * EBATT-593 Sprint 6 (DSC-P4; PRD v2 §4.4; plan dsc-p4 rev 2.1 §1): the
 * equipment generate path. POST /api/v1/equipment-racks/optimize (DSC-P2,
 * ADR-023) for the elevation, then ONE POST /api/v1/spatial/optimize for the
 * cabinet's slot, then the commit. Called from runOptimize after the shared
 * abort/latest-wins prelude; owns its try/catch/finally (the H2/H3 discipline
 * of rack-generate.ts / dc-generate.ts). Anonymous: one `equipmentrack` and one
 * `spatial` use (plan §0). Never auto-runs (D8); never reports to an EBATT-051
 * workflow (D9); only the spatial response updates anonQuota (D11).
 * EBATT-609: a manual commit selects Rack 3D (perspective).
 * EBATT-624 (ENCLUI): "Separate enclosed cabinets" fits before any POST and sends `enclosures` in the one spatial POST.
 * EBATT-626 (ENCLRACK): "Separate open racks" sizes with the unmetered racks/optimize first, then places the cabinet and K racks with the same one spatial POST.
 */
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { EquipmentRackProfile, RackElevation, RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import { WALL_MOUNTED_PROFILE_IDS, bridgeEquipmentElevationToScene, equipmentSlotM } from "@/lib/3d/equipment-scene-bridge";
import type { Enclosures, FirstUnit } from "@/lib/spatial/schemas";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { CameraType } from "@/components/3d/BatterySceneCanvas";
import { RACK_3D_PRESET, sceneBoundsFor, type CameraPreset } from "@/lib/3d/camera-presets";
import {
  fitBatteriesBelowEquipment, overflowCabinetCount, overflowCabinetTemplate, withBatteriesInCabinet, withOverflowCabinets,
  type InCabinetBattery, type InCabinetFit,
} from "@/lib/3d/battery-in-cabinet";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { enclosureFootprintM, separateCabinetsFit } from "@/lib/3d/separate-enclosures";
import type { CabinetRow } from "@/lib/cabinets/types";
import { rackFootprintM, separateRacksFit, withSeparateRacks, type SeparateRackSet } from "@/lib/3d/separate-racks";
import { sceneBatteryModel } from "@/lib/3d/bom-lines";
import { validateRackDesignForm } from "../rack-mode";
import { sizeSeparateRacks } from "./separate-racks-sizing";
import { buildOptimizeBody, type OptimizeRequestBody } from "../sector-wiring";
import { clampCandidateIndex } from "../generation-core";
import { batteryEnclosureOf, inCabinetBatteryInputs, validateEquipmentDesignForm, type ValidatedEquipmentInputs } from "../equipment-mode";
import { buildStudioSelection } from "../studio-selection";
import type { FormState } from "../DesignFormPanel";
import {
  accessFailure, formatRuPruneSummary, issueEnvelopeMessage, readAnonQuota, settleRestoreOneShot,
  type CommitContext, type GenerationRunKind,
} from "./generate-context";

/** Re-bridges another candidate with the last equipment commit's elevation (handleCandidateSwitch). */
export type EquipmentRebridge = (
  candidate: LayoutCandidate,
  room: { length: number; width: number; height: number },
  roomAnalysis: LayoutOptimizationResult["roomAnalysis"],
) => SceneData;

/** The commit context minus the workflow report (D9), plus the catalogue rows and the re-bridge slot. */
export interface EquipmentGenerateContext extends Omit<CommitContext, "wfState" | "reportResult" | "wfReportedRef"> {
  equipmentComponentsRef: { readonly current: readonly PowerComponentInput[] };
  equipmentRebridgeRef: { current: EquipmentRebridge | null };
  /** EBATT-609: the client's preset setters (useLayoutGeneration's own params). Optional so hand-built
   *  test and probe contexts compile; absent ⇒ the commit leaves the camera alone. */
  setActivePreset?: (preset: CameraPreset | null) => void;
  setCameraType?: (type: CameraType) => void;
  /** ENCLUI (DP1): the cabinet-mode selection, read only while "Separate enclosed cabinets" is chosen. Optional so
   *  hand-built test and probe contexts compile; absent ⇒ SEPARATE_ENCLOSURE_PICK_ERROR. */
  getSelectedCabinetTemplate?: () => CabinetTemplate | undefined;
  /** ENCLRACK: the open-frame rows (RoomLayout3DClient's partitioned catalogue), read only while "Separate open racks"
   *  is chosen. Optional so hand-built test and probe contexts compile; absent ⇒ RACK_FRAME_MISSING_ERROR. */
  rackFrames?: readonly CabinetRow[];
}

/** EBATT-606: the in-cabinet fit committed with the elevation, plus the overflow battery-cabinet template;
 *  null when the box is unticked. */
type InCabinetCommit =
  { battery: InCabinetBattery; fit: InCabinetFit; blockNominalV: number; template: CabinetTemplate; racks?: SeparateRackSet } | null;

const post = (url: string, body: unknown, signal: AbortSignal): Promise<Response> => fetch(url, {
  method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin",
  cache: "no-store", body: JSON.stringify(body), signal,
});

/** The spatial body for the cabinet's slot plus any overflow battery cabinets (EBATT-606), each the cabinet's
 *  footprint; shared with the §8.A probes (RA-593e, RA-614a). EBATT-614: a wall-mounted profile adds
 *  `firstUnit: { mount: "wall" }` so the engine hangs the cabinet rear-flush on a wall; floor profiles send
 *  today's body unchanged. ENCLUI: `enclosures` (with slotCount 1) places the cabinet and its separate enclosures
 *  in the same request; absent ⇒ the body is byte-identical to today's. EBATT-632 (C1): enclosed declares the battery
 *  units (never the equipment cabinet); a floor profile's overflow cabinets then go as enclosures. Absent/false ⇒
 *  today's bytes. */
export function equipmentSpatialBody(
  room: { length: number; width: number; height: number }, profile: EquipmentRackProfile,
  voltageDc: number, sectorPreset: FormState["sectorPreset"], slotCount = 1, // EBATT-606: 1 + overflow cabinets
  enclosures?: Enclosures,
  enclosed = false, // EBATT-632 (C1): declare the battery units; never covers the equipment cabinet
): OptimizeRequestBody & { firstUnit?: FirstUnit; enclosures?: Enclosures } {
  const slot = equipmentSlotM(profile);
  const wall = WALL_MOUNTED_PROFILE_IDS.includes(profile.id);
  const k = enclosures ? enclosures.count : slotCount - 1;
  const declare = enclosed && k > 0; // C1: a run whose only unit is the equipment cabinet is never declared
  // C1: a floor profile's overflow cabinets go as `enclosures` (count k; footprint = the slot = overflowCabinetTemplate's).
  const encl = enclosures ?? (declare && !wall
    ? { footprint: { width: slot.widthM, depth: slot.depthM, height: slot.heightM }, count: k } : undefined);
  const body = buildOptimizeBody({
    room, batteryWidth: slot.widthM, batteryDepth: slot.depthM, batteryHeight: slot.heightM,
    batteryCount: encl && !enclosures ? 1 : slotCount, systemVoltage: voltageDc, sectorPreset, enclosed: declare,
  });
  const withEncl = encl ? { ...body, enclosures: encl } : body; // conditional: no `enclosures` key when absent
  return wall ? { ...withEncl, firstUnit: { mount: "wall" } } : withEncl;
}

/** The synchronous commit tail: restore index, re-bridge context, scene commit, project patch. */
function commitEquipmentScene(
  ctx: EquipmentGenerateContext, kind: GenerationRunKind, optimResult: LayoutOptimizationResult,
  room: { length: number; width: number; height: number }, elevation: RackElevation, inputs: ValidatedEquipmentInputs,
  batteries: InCabinetCommit,
): void {
  const { form, restoreConsumedRef, persistedIndexRef } = ctx;
  // EBATT-296 one-shot restore; the post-EBATT-588 consume line (plan §0, §R9),
  // and a commit made before the project has loaded arms the late restore
  // instead (EBATT-588 Sprint 3).
  const restoreIndex =
    kind === "manual" && !restoreConsumedRef.current
      ? clampCandidateIndex(persistedIndexRef.current, optimResult.candidates.length)
      : null;
  settleRestoreOneShot(kind, ctx);
  const keepIndex = kind === "auto"
    ? Math.min(ctx.selectedIndexRef.current, optimResult.candidates.length - 1)
    : restoreIndex ?? 0;
  const chosen = kind === "auto" || restoreIndex != null
    ? optimResult.candidates[keepIndex]
    : (optimResult.bestCandidate ?? optimResult.candidates[0]);

  const rebridge: EquipmentRebridge = (c, r, ra) => {
    const scene = bridgeEquipmentElevationToScene(c, r, elevation, inputs.profile, inputs.components, ra, inputs.body.demand.derived);
    // EBATT-606: inside the closure, so a candidate switch and a mode-cache restore keep the batteries
    // and the overflow battery cabinets. ENCLRACK: the sized rack set is captured too (D1: no fetch on a switch).
    if (!batteries) return scene;
    const withFit = withBatteriesInCabinet(scene, batteries.fit, batteries.battery, ctx.currentClearances, batteries.blockNominalV);
    return batteries.racks ? withSeparateRacks(withFit, c, r, ra, batteries.battery, batteries.racks, ctx.currentClearances)
      : withOverflowCabinets(withFit, c, r, ra, batteries.battery, batteries.template, ctx.currentClearances);
  };
  ctx.equipmentRebridgeRef.current = rebridge;
  const committedScene: SceneData = {
    ...rebridge(chosen, room, optimResult.roomAnalysis), ventPorts: ctx.ventPorts, ...sceneBatteryModel(ctx.form.batteryModel),
  };
  if (kind === "auto" || restoreIndex != null) ctx.setSelectedIndex(keepIndex);
  ctx.setSceneData(committedScene);
  // EBATT-609: a manual Generate opens on Rack 3D, the perspective view framed on the rack. Auto runs
  // keep the user's camera (their prelude clears nothing); candidate switches never reach this commit.
  if (kind === "manual" && sceneBoundsFor(committedScene).focus) {
    ctx.setCameraType?.("perspective");
    ctx.setActivePreset?.(RACK_3D_PRESET);
  }
  ctx.onSceneCommitted?.(committedScene, kind);
  if (ctx.project) {
    ctx.patchContextDebounced({
      roomDimensions: { lengthM: inputs.roomLength, widthM: inputs.roomWidth, heightM: inputs.roomHeight },
      cabinetPlacements: chosen.positions ?? [],
      sectorPreset: form.sectorPreset,
      selectedCandidateIndex: keepIndex,
      studioSelection: buildStudioSelection(form, ctx.currentClearances),
    });
  }
}

/** Validate → P2 elevation → spatial placement of the one slot → commit. Latest-wins via `seq`. */
export async function runEquipmentGeneratePath(
  ctx: EquipmentGenerateContext, kind: GenerationRunKind, controller: AbortController, seq: number,
): Promise<void> {
  const { form, setError, runSeqRef } = ctx;
  const endRun = (): void => {
    if (kind === "manual") { ctx.setLoading(false); ctx.manualInFlightRef.current = false; } else ctx.setRegenerating(false);
  };
  const v = validateEquipmentDesignForm(form, ctx.equipmentComponentsRef.current);
  if (!v.ok) { setError(v.error); endRun(); return; }
  const bic = inCabinetBatteryInputs(form); // EBATT-606: null unless the box is ticked
  if (bic && !bic.ok) { setError(bic.error); endRun(); return; } // before any metered POST
  const separate = bic?.ok === true && batteryEnclosureOf(form.equipment) === "separate";
  const sepTemplate = separate ? ctx.getSelectedCabinetTemplate?.() : undefined;
  const sep = separate && bic?.ok ? separateCabinetsFit({
    template: sepTemplate, battery: bic.battery, required: bic.required, stringSize: bic.stringSize,
    stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry, clearances: ctx.currentClearances,
    typedCount: form.equipment?.enclosureCount ?? "",
  }) : null;
  if (sep && !sep.ok) { setError(sep.error); endRun(); return; } // ENCLUI D4: before any metered POST
  const rv = bic?.ok === true && batteryEnclosureOf(form.equipment) === "racks" ? validateRackDesignForm(form) : null;
  if (rv && !rv.ok) { setError(rv.error); endRun(); return; } // ENCLRACK: rack mode's weight refusal, before any POST
  const { roomLength, roomWidth, roomHeight, profile, voltageDc, body } = v.inputs;
  const room = { length: roomLength, width: roomWidth, height: roomHeight };
  try {
    // ENCLRACK DP-R4: the unmetered sizing request first, so no feasible rack spends no metered use.
    const sized = rv?.ok ? await sizeSeparateRacks(rv.inputs, voltageDc, form, ctx.rackFrames ?? [], controller.signal) : null;
    if (seq !== runSeqRef.current) return; // superseded while in flight
    if (sized && !sized.ok) { setError(sized.error, sized.cta); return; }
    const racks = sized?.ok ? sized.set : undefined;
    const res = await post("/api/v1/equipment-racks/optimize", body, controller.signal);
    if (seq !== runSeqRef.current) return; // superseded while in flight
    const denied = accessFailure(res, "rack elevations");
    if (denied) { setError(denied.message, denied.cta); return; }
    if (!res.ok) {
      const err = await res.json().catch(() => null);
      throw new Error(issueEnvelopeMessage(err?.error?.details) ?? err?.error?.message ?? `Request failed (${res.status})`);
    }
    const data = await res.json();
    if (seq !== runSeqRef.current) return; // superseded while parsing
    if (!data.success || !data.result) throw new Error(data.error?.message ?? "No rack elevation returned");
    const ru = data.result as RuSlottingResult;
    if (ru.candidates.length === 0) { setError(`No feasible rack elevation — ${formatRuPruneSummary(ru.stats)}`); return; }
    const elevation = ru.candidates[0];
    // EBATT-606: pure arithmetic on the elevation, before the spatial POST (no extra network call).
    // ENCLUI: a separate fit replaces the below-equipment fit; the enclosures are the selected cabinet.
    const template = sep?.ok && sepTemplate ? sepTemplate : overflowCabinetTemplate(profile);
    const batteries: InCabinetCommit = bic ? {
      battery: bic.battery, blockNominalV: bic.blockNominalV, template, ...(racks ? { racks } : {}),
      fit: racks ? separateRacksFit(bic, racks) : sep?.ok ? sep.fit : fitBatteriesBelowEquipment({
        profile, occupiedStartRus: elevation.slots.map((s) => s.startRu), equipmentWeightKg: elevation.totalWeightKg,
        battery: bic.battery, clearances: ctx.currentClearances, required: bic.required,
        stringSize: bic.stringSize, stringSizeSource: bic.stringSizeSource, chemistry: bic.chemistry,
      }),
    } : null;
    const encl: Enclosures | undefined = racks ? { footprint: rackFootprintM(racks), count: racks.config.racksNeeded }
      : sep?.ok && sepTemplate ? { footprint: enclosureFootprintM(sepTemplate), count: sep.fit.separate.chosen } : undefined;
    // EBATT-606 rule 7: the one spatial POST also places the k overflow battery cabinets (ENCLUI: the C enclosures).
    const k = encl ? encl.count
      : batteries ? overflowCabinetCount(template, batteries.battery, batteries.fit.overflow, ctx.currentClearances) : 0;

    const sres = await post("/api/v1/spatial/optimize", equipmentSpatialBody(room, profile, voltageDc, form.sectorPreset,
      encl ? 1 : 1 + k, encl, racks === undefined), controller.signal); // EBATT-632 (C1): open racks never declare
    if (seq !== runSeqRef.current) return;
    const quota = readAnonQuota(sres);
    if (quota) ctx.setAnonQuota(quota);
    const deniedSpatial = accessFailure(sres, "layouts");
    if (deniedSpatial) { setError(deniedSpatial.message, deniedSpatial.cta); return; }
    if (!sres.ok) {
      const err = await sres.json().catch(() => null);
      throw new Error(err?.error?.message ?? `Request failed (${sres.status})`);
    }
    const sdata = await sres.json();
    if (seq !== runSeqRef.current) return;
    if (!sdata.success || !sdata.result) throw new Error(sdata.error?.message ?? "No layout result returned");
    const optimResult = sdata.result as LayoutOptimizationResult;
    if (kind === "auto") setError(null);
    ctx.setResult(optimResult);
    if (optimResult.candidates.length === 0) {
      const cabs = k > 0 ? ` and ${k} ${racks ? "open rack" : "battery cabinet"}${k === 1 ? "" : "s"}` : "";
      setError(`The ${profile.name}${cabs} does not fit a ${roomLength} × ${roomWidth} m room — increase the room size.`);
      return;
    }
    commitEquipmentScene(ctx, kind, optimResult, room, elevation, v.inputs, batteries);
  } catch (err) {
    if (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError") return;
    if (seq !== runSeqRef.current) return; // superseded — drop stale error
    setError(err instanceof Error ? err.message : "Failed to generate layout");
  } finally {
    if (seq === runSeqRef.current) endRun(); // H2: only the latest run clears its flags
  }
}
