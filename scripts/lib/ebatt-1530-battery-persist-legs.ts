/**
 * EBATT-BUGFIX-1530 §8.A legs RA-1530a–d (#1530), run by BOTH the EBATT-608 and EBATT-612 probes
 * (verify-ebatt-608-equipment-persist-runtime.ts, verify-ebatt-612-save-now-runtime.ts), split out
 * to keep each probe under 300 lines. A design saved with "Batteries in this cabinet" ticked stores
 * the battery inputs through the Worker's strict parse and local D1, rejects invalid blocks, hydrates
 * back to the same form, and redraws the same layout with the same overflow battery cabinet count.
 *
 * Writes per run: 5 PATCHes as the shared E2E user (RA-1530a, c×4) to the caller's own project, plus
 * four anonymous anon_calc_quota rows (RA-1530a/d: one `equipmentrack`, one `spatial` each). No
 * retries on any mutating call. RA-1530b makes no network call; RA-1530d writes nothing shared
 * (the shim captures its patch).
 */
import { isDeepStrictEqual } from "node:util";
import { generate } from "./ebatt-608-generate-shim";
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import {
  buildStudioSelection, equipmentRedrawDecision, samePlacements, studioSelectionFormFields,
  type StudioSelectionSource,
} from "../../src/app/room-layout-3d/studio-selection";
import {
  INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, type EquipmentFormState,
} from "../../src/app/room-layout-3d/equipment-mode";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { PowerComponentInput } from "../../src/lib/components/types";
import type { BatteriesInCabinetSummary, SceneData } from "../../src/lib/3d/scene-types";
import type { ProjectContextPatch } from "../../src/lib/project-context/types";

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;
type Clearances = typeof DEFAULT_CLEARANCES;
type LegResult = [boolean, string];

/** What the calling probe already has: its leg runner, HTTP helper, 429-naming formatter and state. */
export interface BatteryLegDeps {
  leg(id: string, fn: () => Promise<LegResult>): Promise<void>;
  call(label: string, method: string, path: string, opts?: { cookie?: string; body?: unknown }):
    Promise<{ status: number; json: Json | null; text: string }>;
  got(status: number, text: string): string;
  /** The shared E2E session cookie value. */
  cookie: string;
  /** The probe's own project ("" when its create leg failed). */
  projectId: string;
  /** The live component rows the probe loaded (empty when that leg failed). */
  rows: PowerComponentInput[];
}

export const BATTERY_PERSIST_LEGS: Array<[string, string]> = [
  ["RA-1530a", "the battery-on design's Generate commit (1 overflow cabinet) PATCHes 200; owner GET is byte-equal"],
  ["RA-1530b", "studioSelectionFormFields over the GET restores the six battery fields, the toggle and VRLA; redraw is run"],
  ["RA-1530c", "four invalid battery blocks are each 400 validation_error; the stored selection is unchanged"],
  ["RA-1530d", "the generate path on the restored form commits the batteries and the same overflow cabinet count; samePlacements"],
];

/** The EBATT-606 probe's design (verify-ebatt-606-batteries-in-cabinet.ts EQUIPMENT / BATTERY_FORM). */
const BAT_EQUIPMENT: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, profileId: "floor-42u-800", rectificationKw: "6", voltageDc: "48",
  redundancy: "n+1", batteriesInCabinet: true, batteryChemistry: "VRLA",
};
const BATTERY_FORM = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220", batteryWeightKg: "30",
  batteryCount: "4", batteryNominalVoltage: "12",
};
/** CLEARANCE_PRESETS.data_centre plus the client's fixed between_cabinets: the string overflows into
 *  k = 1 battery cabinet (RA-606c). Under DEFAULT_CLEARANCES it fits (k = 0). */
const DATA_CENTRE_CL: Clearances = {
  rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10,
};
const BAT_SOURCE: StudioSelectionSource = {
  designMode: "equipment", cabinetMode: "library", cabinetId: "", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
  equipment: BAT_EQUIPMENT, ...BATTERY_FORM,
};
const SEL_BAT = buildStudioSelection(BAT_SOURCE, DATA_CENTRE_CL);
const ROOM_FORM = { roomLength: "8", roomWidth: "6", roomHeight: "3", sectorPreset: "balanced" } as const;
/** DesignFormPanel.tsx INITIAL_FORM's battery fields (not imported: a React module). */
const INITIAL_BATTERY_FIELDS = {
  batteryWidth: "137", batteryDepth: "228", batteryHeight: "213", batteryCount: "8",
  batteryNominalVoltage: "2", batteryWeightKg: "",
};
/** A reopened studio before the selection restore: every battery value must come from the restore. */
const RESET = {
  ...BAT_SOURCE, equipment: INITIAL_EQUIPMENT_FORM, clearancePreset: "custom", ...INITIAL_BATTERY_FIELDS, ...ROOM_FORM,
} as Partial<FormState>;
const EXPECTED_CALLS: [string, number][] = [["/api/v1/equipment-racks/optimize", 200], ["/api/v1/spatial/optimize", 200]];
const NO_CATALOG = { enclosed: [], rackFrames: [] };

const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** RoomLayout3DClient.tsx currentClearances (≈L514-521), term for term. */
function clearancesFrom(form: Partial<FormState>): Clearances {
  return {
    rear: parseFloat(form.rearClearance ?? "") || DEFAULT_CLEARANCES.rear,
    side: parseFloat(form.sideClearance ?? "") || DEFAULT_CLEARANCES.side,
    above_terminals: parseFloat(form.terminalClearance ?? "") || DEFAULT_CLEARANCES.above_terminals,
    between_blocks: parseFloat(form.betweenBlocks ?? "") || DEFAULT_CLEARANCES.between_blocks,
    shelf_thickness: parseFloat(form.shelfThickness ?? "") || DEFAULT_CLEARANCES.shelf_thickness,
    between_cabinets: DEFAULT_CLEARANCES.between_cabinets,
  };
}

/** The in-cabinet battery inputs a form reads (inCabinetBatteryInputs over the merged form). */
function batteryInputs(form: Partial<FormState>): ReturnType<typeof inCabinetBatteryInputs> {
  return inCabinetBatteryInputs({ ...INITIAL_BATTERY_FIELDS, ...form });
}

/** One generate run's shape check: the two live POSTs, no error, one scene with batteries, one patch. */
function runShape(sink: Awaited<ReturnType<typeof generate>>[0], calls: [string, number][]): string {
  const bic = sink.scenes[0]?.equipmentRack?.batteriesInCabinet;
  if (!isDeepStrictEqual(calls, EXPECTED_CALLS)) return `calls ${JSON.stringify(calls)}`;
  if (sink.errors.length > 0) return `errors ${JSON.stringify(sink.errors)}`;
  if (sink.scenes.length !== 1 || !bic) return `scenes ${sink.scenes.length}, batteriesInCabinet ${JSON.stringify(bic)}`;
  return sink.patches.length === 1 ? "" : `patches ${sink.patches.length}`;
}

interface State { stored: Json | null; restored: Partial<FormState>; pre: BatteriesInCabinetSummary | null }

async function legA(deps: BatteryLegDeps, st: State): Promise<LegResult> {
  if (!deps.projectId || deps.rows.length === 0) return [false, "prerequisite failed (the probe's project or rows)"];
  const [sink, calls] = await generate({ ...BAT_SOURCE, ...ROOM_FORM }, deps.projectId, deps.rows, DATA_CENTRE_CL);
  const shape = runShape(sink, calls);
  if (shape) return [false, `pre-save run: ${shape}`];
  const pre = (sink.scenes[0] as SceneData).equipmentRack?.batteriesInCabinet ?? null;
  if (!pre || !((pre.overflowCabinets ?? 0) >= 1)) return [false, `fixture no longer overflows: ${JSON.stringify(pre)}`];
  st.pre = pre;
  const patch: ProjectContextPatch = sink.patches[0];
  if (!same(patch.studioSelection, SEL_BAT)) return [false, `commit selection ${JSON.stringify(patch.studioSelection)}`];
  const res = await deps.call("RA-1530a", "PATCH", projPath(deps.projectId), { cookie: deps.cookie, body: patch });
  if (res.status !== 200) return [false, `PATCH ${deps.got(res.status, res.text)}`];
  const get = await deps.call("RA-1530a", "GET", projPath(deps.projectId), { cookie: deps.cookie });
  st.stored = get.status === 200 ? (get.json?.result?.project ?? null) : null;
  const sel: Json | undefined = st.stored?.studioSelection;
  const ok = same(sel, SEL_BAT) && sel?.equipment?.batteriesInCabinet !== undefined;
  return [ok, `stored ${JSON.stringify(sel)} vs SEL_BAT ${JSON.stringify(SEL_BAT)}`];
}

function legB(deps: BatteryLegDeps, st: State): LegResult {
  if (!st.stored) return [false, "prerequisite failed (RA-1530a)"];
  st.restored = studioSelectionFormFields(st.stored.studioSelection, NO_CATALOG);
  const r = st.restored;
  const wrong = Object.entries(BATTERY_FORM).filter(([k, v]) => r[k as keyof FormState] !== v).map(([k]) => k);
  const form = { ...RESET, ...r };
  const decision = equipmentRedrawDecision(
    st.stored.studioSelection, { ...form, designMode: "equipment" } as Parameters<typeof equipmentRedrawDecision>[1],
    { status: "ready", components: deps.rows },
  );
  const ok = wrong.length === 0 && isDeepStrictEqual(r.equipment, BAT_EQUIPMENT) && r.terminalClearance === "300"
    && isDeepStrictEqual(batteryInputs(form), batteryInputs(BAT_SOURCE)) && isDeepStrictEqual(decision, { kind: "run" });
  return [ok, `fields differing: ${JSON.stringify(wrong)}, equipment ${JSON.stringify(r.equipment)}, `
    + `terminalClearance ${String(r.terminalClearance)}, inputs ${JSON.stringify(batteryInputs(form))}, decision ${JSON.stringify(decision)}`];
}

async function legC(deps: BatteryLegDeps): Promise<LegResult> {
  const block = SEL_BAT?.equipment?.batteriesInCabinet;
  if (!deps.projectId || !block) return [false, "prerequisite failed (the probe's project)"];
  const invalid: Array<[string, unknown]> = [
    ["count 0", { ...block, count: 0 }], ["widthMm -1", { ...block, widthMm: -1 }],
    ["chemistry AGM", { ...block, chemistry: "AGM" }], ["an extra key", { ...block, extra: 1 }],
  ];
  for (const [label, batteriesInCabinet] of invalid) {
    const studioSelection = { ...SEL_BAT, equipment: { ...SEL_BAT?.equipment, batteriesInCabinet } };
    const res = await deps.call("RA-1530c", "PATCH", projPath(deps.projectId), { cookie: deps.cookie, body: { studioSelection } });
    if (res.status !== 400 || res.json?.error?.type !== "validation_error") return [false, `${label}: ${deps.got(res.status, res.text)}`];
  }
  const get = await deps.call("RA-1530c", "GET", projPath(deps.projectId), { cookie: deps.cookie });
  const sel: unknown = get.json?.result?.project?.studioSelection;
  return [get.status === 200 && same(sel, SEL_BAT), `GET ${get.status}, stored ${JSON.stringify(sel)}`];
}

async function legD(deps: BatteryLegDeps, st: State): Promise<LegResult> {
  if (!st.stored || !st.pre || !st.restored.equipment) return [false, "prerequisite failed (RA-1530a/b)"];
  const form = { ...RESET, ...st.restored };
  const cl = clearancesFrom(form);
  if (!isDeepStrictEqual(cl, DATA_CENTRE_CL)) return [false, `restored clearances ${JSON.stringify(cl)}`];
  const [sink, calls] = await generate(form, deps.projectId, deps.rows, cl);
  const shape = runShape(sink, calls);
  if (shape) return [false, `redraw: ${shape}`];
  const now = (sink.scenes[0] as SceneData).equipmentRack?.batteriesInCabinet;
  const patch: ProjectContextPatch = sink.patches[0];
  const pre = st.pre;
  const ok = now !== undefined && now.overflowCabinets === pre.overflowCabinets && now.count === pre.count
    && now.required === pre.required && now.overflow === pre.overflow
    && samePlacements(st.stored.cabinetPlacements, patch.cabinetPlacements) && same(patch.studioSelection, SEL_BAT);
  return [ok, `overflowCabinets ${now?.overflowCabinets} vs ${pre.overflowCabinets}, count/required/overflow `
    + `${now?.count}/${now?.required}/${now?.overflow} vs ${pre.count}/${pre.required}/${pre.overflow}; stored `
    + `${JSON.stringify(st.stored.cabinetPlacements)} vs redraw ${JSON.stringify(patch.cabinetPlacements)}; `
    + `selection ${JSON.stringify(patch.studioSelection)}`];
}

/** Runs RA-1530a–d in order; each prints exactly one PASS/FAIL line through deps.leg. */
export async function runBatteryPersistLegs(deps: BatteryLegDeps): Promise<void> {
  // A fixture that fails the schema would make every leg compare null with null.
  if (SEL_BAT === null) throw new Error("buildStudioSelection(BAT_SOURCE, DATA_CENTRE_CL) returned null — fixture bug");
  const st: State = { stored: null, restored: {}, pre: null };
  await deps.leg("RA-1530a", () => legA(deps, st));
  await deps.leg("RA-1530b", async () => legB(deps, st));
  await deps.leg("RA-1530c", () => legC(deps));
  await deps.leg("RA-1530d", () => legD(deps, st));
}
