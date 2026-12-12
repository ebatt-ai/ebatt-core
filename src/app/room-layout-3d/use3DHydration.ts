"use client";

// EBATT-253 Sprint 5: hydration effects extracted from RoomLayout3DClient.
// Owns the `hydratedFromPC` guard and runs the two legacy hydration effects
// 1:1 with the previously-inlined code:
//   1. ProjectContext hydration (canonical store) — wins over all legacy sources.
//   2. URL query params, then sessionStorage fallback (AI chat → room bridge).
// EBATT-206 Sprint 2 precedence is preserved exactly: ProjectContext > URL >
// sessionStorage (effect 2 early-returns when a project is present).
// EBATT-541 Sprint 3: the room and the saved studio selection apply in a
// separate, catalog-gated effect, after the cabinet catalog has settled.
// EBATT-634 Sprint 3: every battery-voltage source sets FormState.batteryVoltageSource; URL/prefill derive only from their own block count.
// EBATT-635 Sprint 2: a URL batteryId fetches the catalogue battery (use-battery-id-param.ts) when no project is loaded.

import { useEffect, useRef, useState } from "react";

import {
  hydrateRoomLayout3DFromProject,
  type RoomLayout3DHydration,
} from "@/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "@/lib/project-context/types";
import type { FormState } from "./DesignFormPanel";
import { resolveStoredSectorPreset } from "./sector-wiring";
import { studioSelectionFormFields, type StudioCatalogIds } from "./studio-selection";
import { useBatteryIdParam } from "./use-battery-id-param";

/** Defaults for hydrateRoomLayout3DFromProject. Both project effects read through it.
 *  Hoisted verbatim from the effect-1 literal. */
const HYDRATION_DEFAULTS: RoomLayout3DHydration = {
  roomLengthM: null,
  roomWidthM: null,
  roomHeightM: null,
  batteryId: null,
  cabinetPlacements: [],
  terminalClearanceMm: 180,
  layoutArtifacts: {},
  batteryCountHint: null,
  // EBATT-270 Sprint 2: battery dimension/voltage defaults — applied to the
  // form below. Sprint 3: the 5 display fields are surfaced via
  // setHydratedBattery → BatteryPickerSection identity card.
  batteryWidthMm: null,
  batteryDepthMm: null,
  batteryHeightMm: null,
  batteryNominalVoltageV: null,
  batteryModel: null,
  batteryManufacturer: null,
  batteryChemistry: null,
  batteryCapacityAh: null,
  batteryWeightKg: null,
};

/**
 * EBATT-270 Sprint 3: read-only identity of the battery carried by a hydrated
 * project's snapshot, surfaced to the BatteryPickerSection so the loaded
 * battery's details show without re-opening the picker. These are display-only
 * metadata (not editable form inputs), so they live as separate state rather
 * than in FormState's undo/redo reducer.
 */
export interface HydratedBatteryIdentity {
  model: string | null;
  manufacturer: string | null;
  chemistry: string | null;
  capacityAh: number | null;
  weightKg: number | null;
  widthMm: number | null;
  depthMm: number | null;
  heightMm: number | null;
  nominalVoltageV: number | null;
}

interface Use3DHydrationParams {
  project: ProjectContext | null;
  /** @deprecated EBATT-634: unread since the URL path stopped falling back to the form's default block count (#1119). Kept so existing callers compile. */
  form: FormState;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  setMode: React.Dispatch<React.SetStateAction<"fixtures" | "design">>;
  /** EBATT-270 Sprint 3: optional sink for the hydrated battery identity card. */
  setHydratedBattery?: React.Dispatch<React.SetStateAction<HydratedBatteryIdentity | null>>;
  /** EBATT-541: the loaded catalog's ids; null while the fetch is in flight.
   *  Omitted ⇒ treated as loaded (callers that predate EBATT-541). */
  catalog?: StudioCatalogIds | null;
  /** EBATT-612: while `.current` is set, the project that resolves is receiving the design on
   *  screen ("Save to a project"), so neither project effect applies its saved fields.
   *  Omitted ⇒ never held (callers that predate EBATT-612). */
  holdRestoreRef?: { readonly current: unknown };
}

/**
 * EBATT-634 (D2, #1119): the block voltage a URL or prefill implies when it names no battery: its system voltage ÷
 * its OWN block count, marked "derived" so the field says so. No count ⇒ null and the field keeps its value, never a
 * quotient of the form's default count (108 V ÷ the default 8 was #1119's 13.5 V). A non-finite or non-positive
 * system voltage is also null: the prefill's Number() accepts Infinity.
 */
export function deriveBlockVoltage(
  systemVoltageV: number,
  count: string | undefined,
): Pick<FormState, "batteryNominalVoltage" | "batteryVoltageSource"> | null {
  const blockCount = parseInt(count ?? "", 10);
  if (!(blockCount > 0) || !Number.isFinite(systemVoltageV) || !(systemVoltageV > 0)) return null;
  return {
    batteryNominalVoltage: String(systemVoltageV / blockCount),
    batteryVoltageSource: { kind: "derived", systemVoltageV, blockCount },
  };
}

/** EBATT-541: studioRestored flips true once the saved room and studio
 *  selection have been applied (at most once per mount). */
export interface Use3DHydrationResult {
  studioRestored: boolean;
}

export function use3DHydration({
  project,
  setForm,
  setMode,
  setHydratedBattery,
  catalog,
  holdRestoreRef,
}: Use3DHydrationParams): Use3DHydrationResult {
  const [hydratedFromPC, setHydratedFromPC] = useState(false);

  // EBATT-206 Sprint 2: hydrate form from ProjectContext (canonical store).
  // Wins over all legacy sources (workflow state, URL params, sessionStorage).
  useEffect(() => {
    if (hydratedFromPC || !project) return;
    if (holdRestoreRef?.current) { setHydratedFromPC(true); return; } // EBATT-612: the screen wins
    const h = hydrateRoomLayout3DFromProject(project, HYDRATION_DEFAULTS);
    const updates: Partial<FormState> = {};
    // EBATT-253 Sprint 2: default the sector preset from the project — a stored
    // (valid) sectorPreset wins, else derive from the application category.
    updates.sectorPreset = resolveStoredSectorPreset(project.sectorPreset, project.application);
    // EBATT-248 Sprint 3: pre-fill the corrected block count (advisory — stays editable).
    if (h.batteryCountHint != null) updates.batteryCount = String(h.batteryCountHint);
    // EBATT-270 Sprint 2: pre-fill battery physical dims + nominal voltage from the
    // selected battery's snapshot (Sprint 1 mapped them in hydrateRoomLayout3DFromProject).
    // null-guarded so a project without a snapshot keeps the INITIAL_FORM battery defaults.
    if (h.batteryWidthMm != null) updates.batteryWidth = String(h.batteryWidthMm);
    if (h.batteryDepthMm != null) updates.batteryDepth = String(h.batteryDepthMm);
    if (h.batteryHeightMm != null) updates.batteryHeight = String(h.batteryHeightMm);
    if (h.batteryNominalVoltageV != null) {
      updates.batteryNominalVoltage = String(h.batteryNominalVoltageV);
      updates.batteryVoltageSource = { kind: "catalog", catalogV: h.batteryNominalVoltageV }; // EBATT-634
    }
    // EBATT-299: carry the snapshot weight into the form's carrier field for the
    // optimize request's unitWeightKg (a 0 hydrates to "0" and is dropped by the
    // request-time parse guard — never-guess rule).
    if (h.batteryWeightKg != null) updates.batteryWeightKg = String(h.batteryWeightKg);
    // EBATT-635 (BATTID, D3): the snapshot's identity, so the sidebar line and the BOM name the project's battery.
    // A stored studio battery block (effect 2) overrides it, even with no identity (J6).
    if (h.batteryModel != null) {
      updates.batteryId = h.batteryId ?? undefined;
      updates.batteryModel = h.batteryModel;
      updates.batteryManufacturer = h.batteryManufacturer ?? undefined;
    }
    // EBATT-270 Sprint 3: surface the read-only battery identity (display fields +
    // dims/voltage) for the picker card. Guarded on real snapshot data — a project
    // without a snapshot leaves the 5 display fields null, so the identity stays null.
    if (
      setHydratedBattery &&
      (h.batteryModel != null || h.batteryManufacturer != null || h.batteryChemistry != null)
    ) {
      setHydratedBattery({
        model: h.batteryModel,
        manufacturer: h.batteryManufacturer,
        chemistry: h.batteryChemistry,
        capacityAh: h.batteryCapacityAh,
        weightKg: h.batteryWeightKg,
        widthMm: h.batteryWidthMm,
        depthMm: h.batteryDepthMm,
        heightMm: h.batteryHeightMm,
        nominalVoltageV: h.batteryNominalVoltageV,
      });
    }
    if (Object.keys(updates).length > 0) {
      setForm((prev) => ({ ...prev, ...updates }));
    }
    setHydratedFromPC(true);
  }, [project, hydratedFromPC, setForm, setHydratedBattery, holdRestoreRef]);

  // EBATT-541 (P09, #1131): the saved room and studio selection, in ONE form
  // update, once the cabinet catalog has settled. Applied together, the room
  // fields never show saved values while the cabinet select still lacks its
  // options. Applied after the catalog callback's first-enclosed auto-select
  // (RoomLayout3DClient), the saved cabinet wins.
  const [studioRestored, setStudioRestored] = useState(false);
  const layoutAppliedRef = useRef(false);
  useEffect(() => {
    if (layoutAppliedRef.current || !project) return;
    // EBATT-612: nothing restored over the screen. Checked before the catalog gate, so a
    // catalog still loading at attach cannot apply the project's old inputs after the release.
    if (holdRestoreRef?.current) { layoutAppliedRef.current = true; setStudioRestored(true); return; }
    if (catalog === null) return;
    layoutAppliedRef.current = true;
    const h = hydrateRoomLayout3DFromProject(project, HYDRATION_DEFAULTS);
    const { designMode, ...updates } = studioSelectionFormFields(
      project.studioSelection,
      catalog ?? { enclosed: [], rackFrames: [] },
    );
    if (h.roomLengthM != null) updates.roomLength = String(h.roomLengthM);
    if (h.roomWidthM != null) updates.roomWidth = String(h.roomWidthM);
    if (h.roomHeightM != null) updates.roomHeight = String(h.roomHeightM);
    if (Object.keys(updates).length > 0 || designMode) {
      setForm((prev) => ({
        ...prev,
        ...updates,
        // A held DC send (RoomLayout3DClient mount effect) outranks the saved mode.
        ...(designMode && prev.designMode !== "dc" ? { designMode } : {}),
      }));
    }
    // Mode switch stays gated on room dimensions only: a battery-count hint or a
    // battery snapshot alone must not flip a dimension-less project into design mode.
    if (h.roomLengthM != null || h.roomWidthM != null || h.roomHeightM != null) setMode("design");
    setStudioRestored(true);
  }, [project, catalog, setForm, setMode, holdRestoreRef]);

  // Pre-fill form from URL query params or sessionStorage (AI chat → room layout bridge)
  // Room dimensions in meters, battery dimensions in mm, voltage as integer
  useEffect(() => {
    // EBATT-206 Sprint 2: ProjectContext wins over legacy hydration sources.
    if (project) return;
    const params = new URLSearchParams(window.location.search);
    // Skip if ?room= param exists (deprecated — DO worker still alive; Sprint 4 removes)
    if (params.get("room")) return;

    // Priority 1: URL query params (existing behavior)
    const overrides: Partial<FormState> = {};
    let hasAny = false;
    const stringFields: (keyof FormState)[] = [
      "roomLength", "roomWidth", "roomHeight",
      "batteryWidth", "batteryDepth", "batteryHeight", "batteryCount",
    ];
    for (const field of stringFields) {
      const val = params.get(field);
      if (val && !isNaN(parseFloat(val))) {
        overrides[field] = val as string & number;
        hasAny = true;
      }
    }
    const voltage = params.get("systemVoltage");
    if (voltage) {
      const v = parseInt(voltage, 10);
      if (!isNaN(v) && v > 0) {
        // EBATT-634 (#1119): only the URL's own batteryCount, never the form's default.
        const derived = deriveBlockVoltage(v, overrides.batteryCount);
        if (derived) Object.assign(overrides, derived);
        hasAny = true;
      }
    }
    if (hasAny) {
      setForm((prev) => ({ ...prev, ...overrides }));
      setMode("design");
      return;
    }

    // Priority 2: sessionStorage fallback (BUG-FIX-14 — AI chat bridge, meters→mm conversion)
    try {
      const stored = sessionStorage.getItem("ebatt:layout-prefill");
      if (!stored) return;
      const data = JSON.parse(stored) as Record<string, unknown>;
      // Expire after 30 minutes
      if (typeof data.savedAt === "number" && Date.now() - data.savedAt > 30 * 60 * 1000) {
        sessionStorage.removeItem("ebatt:layout-prefill");
        return;
      }
      const ssOverrides: Partial<FormState> = {};
      let ssHasAny = false;
      const room = data.room as Record<string, unknown> | undefined;
      if (room?.length) { ssOverrides.roomLength = String(room.length); ssHasAny = true; }
      if (room?.width) { ssOverrides.roomWidth = String(room.width); ssHasAny = true; }
      if (room?.height) { ssOverrides.roomHeight = String(room.height); ssHasAny = true; }
      // Battery dimensions: optimizeLayout stores in meters, 3D client needs mm (×1000)
      if (data.batteryWidth) { ssOverrides.batteryWidth = String(Math.round((data.batteryWidth as number) * 1000)); ssHasAny = true; }
      if (data.batteryDepth) { ssOverrides.batteryDepth = String(Math.round((data.batteryDepth as number) * 1000)); ssHasAny = true; }
      if (data.batteryHeight) { ssOverrides.batteryHeight = String(Math.round((data.batteryHeight as number) * 1000)); ssHasAny = true; }
      if (data.batteryCount) { ssOverrides.batteryCount = String(data.batteryCount); ssHasAny = true; }
      if (data.systemVoltage) {
        const sv = Number(data.systemVoltage);
        if (!isNaN(sv) && sv > 0) {
          const derived = deriveBlockVoltage(sv, ssOverrides.batteryCount); // EBATT-634: the prefill's own count only
          if (derived) Object.assign(ssOverrides, derived);
          ssHasAny = true;
        }
      }
      if (ssHasAny) {
        setForm((prev) => ({ ...prev, ...ssOverrides }));
        setMode("design");
      }
      sessionStorage.removeItem("ebatt:layout-prefill");
    } catch { /* sessionStorage unavailable — no-op */ }
  }, [project]);
  useBatteryIdParam(project, setForm); // BATTID (EBATT-635): URL batteryId → catalogue voltage + identity

  return { studioRestored };
}
