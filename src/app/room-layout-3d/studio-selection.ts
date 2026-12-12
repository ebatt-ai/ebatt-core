/**
 * EBATT-541 (programme zero-reentry-2026-09, P09; #1131): the Design Studio
 * choices that produced the saved layout. Built for every studio save and
 * read back on reopen. Pure, so the §8.A probe imports it.
 * EBATT-BUGFIX-1530: the batteries-in-cabinet inputs are stored and restored too.
 */
import type { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { PlacementOverrides } from "@/lib/3d/placement-overrides";
import { SEISMIC_CLASSES } from "@/lib/calculations/shared/rack-config-schemas";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import type { StudioEquipment, StudioSelection } from "@/lib/project-context/schemas";
import type { ProjectContextPatch } from "@/lib/project-context/types";
import type { BatteryPosition, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { FormState } from "./DesignFormPanel";
import {
  INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm, type EquipmentFormSource, type EquipmentFormState,
} from "./equipment-mode";
import type { EquipmentCatalogue } from "./use-equipment-catalogue"; // type-only: the probe imports this module
import {
  batteryEquipmentFields, batteryFormFields, batteryInputsInvalid, storedBatteries, type StudioBatteryFields,
} from "./studio-selection-batteries";
import { storedDistribution, type StudioDistributionSource } from "./studio-selection-distribution";

/** The form fields a selection is built from (a Pick, so the probe needs no full FormState). */
export type StudioSelectionSource = Pick<
  FormState,
  | "designMode" | "cabinetMode" | "cabinetId" | "clearancePreset" | "includeCharger"
  | "rackFrameId" | "seismicRequirement" | "customCabinetWidth" | "customCabinetDepth"
  | "customCabinetHeight" | "customWallThickness" | "customCompartments" | "equipment"
> & StudioBatteryFields & StudioDistributionSource;

/** A positive finite number from a form string, else null. */
function positive(value: string): number | null {
  const n = parseFloat(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** EBATT-608: form.equipment as stored. Quantity text that is blank or "0" means "not in the
 *  rack" (equipment-mode.ts:35) and is dropped. Any other text is kept as a number, so a
 *  non-integer fails the schema and the selection is null, like an out-of-range clearance. */
function storedEquipment(eq: EquipmentFormState): StudioEquipment {
  const panelQuantities: Record<string, number> = {};
  for (const [id, text] of Object.entries(eq.panelQuantities)) {
    const quantity = text.trim() === "" ? 0 : Number(text);
    if (quantity !== 0) panelQuantities[id] = quantity;
  }
  return {
    // A non-member fails the studioSelectionSchema parse in buildStudioSelection.
    profileId: eq.profileId as StudioEquipment["profileId"],
    rectificationKw: Number(eq.rectificationKw),
    voltageDc: Number(eq.voltageDc),
    redundancy: eq.redundancy,
    moduleComponentId: eq.moduleComponentId || null,
    subrackComponentId: eq.subrackComponentId || null,
    panelQuantities,
    templatePreference: eq.templatePreference,
  };
}

/** EBATT-608: a stored equipment block back as form state (numbers to the form's strings). */
function equipmentFormState(e: StudioEquipment): EquipmentFormState {
  return {
    profileId: e.profileId,
    rectificationKw: String(e.rectificationKw),
    voltageDc: String(e.voltageDc),
    redundancy: e.redundancy,
    moduleComponentId: e.moduleComponentId ?? "",
    subrackComponentId: e.subrackComponentId ?? "",
    panelQuantities: Object.fromEntries(Object.entries(e.panelQuantities).map(([id, q]) => [id, String(q)])),
    templatePreference: e.templatePreference,
    ...batteryEquipmentFields(e.batteriesInCabinet),
  };
}

/**
 * The selection a studio save carries. `clearances` is the effective set the
 * generate path used (RoomLayout3DClient `currentClearances`), not the raw
 * strings. Returns null when the result fails the schema (an out-of-range
 * typed value). The save still writes its placements, and null clears the
 * selection that belonged to the previous layout.
 */
export function buildStudioSelection(
  form: StudioSelectionSource,
  clearances: typeof DEFAULT_CLEARANCES,
): StudioSelection | null {
  const width = positive(form.customCabinetWidth);
  const depth = positive(form.customCabinetDepth);
  const height = positive(form.customCabinetHeight);
  const wallThickness = positive(form.customWallThickness);
  const selection: StudioSelection = {
    designMode: form.designMode,
    cabinetMode: form.cabinetMode,
    cabinetId: form.cabinetId || null,
    clearancePreset: form.clearancePreset,
    clearancesMm: {
      aboveTerminals: clearances.above_terminals,
      rear: clearances.rear,
      side: clearances.side,
      betweenBlocks: clearances.between_blocks,
      shelfThickness: clearances.shelf_thickness,
    },
    customCabinetMm:
      form.cabinetMode === "custom" && width && depth && height && wallThickness
        ? { width, depth, height, wallThickness, compartments: parseInt(form.customCompartments, 10) || 1 }
        : null,
    includeCharger: form.includeCharger,
    rackFrameId: form.rackFrameId || null,
    // A stale non-member is dropped, as rack-mode.ts:62-64 does for the request.
    seismicRequirement: SEISMIC_CLASSES.find((c) => c === form.seismicRequirement) ?? null,
    // EBATT-608: absent ⇒ INITIAL_EQUIPMENT_FORM, the inputs validateEquipmentDesignForm used.
    ...(form.designMode === "equipment"
      ? { equipment: { ...storedEquipment(form.equipment ?? INITIAL_EQUIPMENT_FORM), ...storedBatteries(form) } }
      : {}),
    ...storedDistribution(form), // EBATT-627: last; {} without a topology, so the selection keeps its bytes
  };
  return studioSelectionSchema.safeParse(selection).success ? selection : null;
}

/** EBATT-612: the form fields a drawn layout is saved with. */
export type SaveNowSource = StudioSelectionSource
  & Pick<FormState, "roomLength" | "roomWidth" | "roomHeight" | "sectorPreset">;

/**
 * EBATT-612: the drawn layout as one project patch: the keys a Generate commit writes
 * (useLayoutGeneration.ts:724-742) plus the placement overrides. Null when no candidate is
 * drawn, so "Save to a project" only attaches. Room text that is not a number is sent as
 * null, as the candidate-switch save does.
 */
export function buildSaveNowPatch(
  drawn: { result: Pick<LayoutOptimizationResult, "candidates"> | null; selectedIndex: number },
  form: SaveNowSource,
  clearances: typeof DEFAULT_CLEARANCES,
  overrides: PlacementOverrides,
): ProjectContextPatch | null {
  const candidate = drawn.result?.candidates[drawn.selectedIndex];
  if (!candidate) return null;
  const metres = (text: string): number | null => (Number.isFinite(parseFloat(text)) ? parseFloat(text) : null);
  return {
    roomDimensions: { lengthM: metres(form.roomLength), widthM: metres(form.roomWidth), heightM: metres(form.roomHeight) },
    cabinetPlacements: candidate.positions ?? [],
    sectorPreset: form.sectorPreset,
    selectedCandidateIndex: drawn.selectedIndex,
    studioSelection: buildStudioSelection(form, clearances),
    placementOverrides: Object.keys(overrides).length > 0 ? { version: 1, entries: overrides } : null,
  };
}

/** Metres. Two coordinates closer than this are the same placement. */
const SAME_POSITION_EPS_M = 1e-6;

function isPosition(v: unknown): v is Pick<BatteryPosition, "rackId" | "x" | "y"> & { z?: number } {
  if (typeof v !== "object" || v === null) return false;
  const p = v as Record<string, unknown>;
  return typeof p.rackId === "string" && typeof p.x === "number" && typeof p.y === "number"
    && (p.z === undefined || typeof p.z === "number");
}

/**
 * True when `recomputed` puts the same racks in the same places as `saved`
 * (project.cabinetPlacements, typed unknown[]): same non-zero length, and per
 * index the same rackId with x/y/z within 1 µm. The oracle for "the redraw is
 * the saved layout" (RoomLayout3DClient restore run).
 */
export function samePlacements(saved: unknown, recomputed: unknown): boolean {
  if (!Array.isArray(saved) || !Array.isArray(recomputed)) return false;
  if (saved.length === 0 || saved.length !== recomputed.length) return false;
  return saved.every((s, i) => {
    const r: unknown = recomputed[i];
    return isPosition(s) && isPosition(r) && s.rackId === r.rackId
      && Math.abs(s.x - r.x) <= SAME_POSITION_EPS_M
      && Math.abs(s.y - r.y) <= SAME_POSITION_EPS_M
      && Math.abs((s.z ?? 0) - (r.z ?? 0)) <= SAME_POSITION_EPS_M;
  });
}

/** Catalog ids the studio loaded (RoomLayout3DClient's partitioned fetch). */
export interface StudioCatalogIds {
  enclosed: readonly string[];
  rackFrames: readonly string[];
}

/** Set, and listed when there is a list. An empty list means the catalog fetch
 *  failed, so there is nothing to check against. */
function restorable(id: string | null, ids: readonly string[]): id is string {
  return id !== null && (ids.length === 0 || ids.includes(id));
}

/**
 * Form fields that restore a stored selection. Malformed or absent gives {},
 * and the studio keeps its defaults. A cabinet id no longer in the catalog is
 * left out, so the catalog's default stands. designMode "dc" is left out: its
 * input is the one-shot DC send, which a reopen does not carry. A stored
 * equipment block is restored as is; the reopen redraw checks its component ids
 * once the equipment catalogue has loaded (EBATT-608). A stored battery block also
 * restores the six top-level battery fields (EBATT-BUGFIX-1530).
 */
export function studioSelectionFormFields(
  stored: unknown,
  catalog: StudioCatalogIds,
): Partial<FormState> {
  const parsed = studioSelectionSchema.safeParse(stored);
  if (!parsed.success) return {};
  const s = parsed.data;
  const fields: Partial<FormState> = {
    cabinetMode: s.cabinetMode,
    clearancePreset: s.clearancePreset,
    terminalClearance: String(s.clearancesMm.aboveTerminals),
    rearClearance: String(s.clearancesMm.rear),
    sideClearance: String(s.clearancesMm.side),
    betweenBlocks: String(s.clearancesMm.betweenBlocks),
    shelfThickness: String(s.clearancesMm.shelfThickness),
    includeCharger: s.includeCharger,
    seismicRequirement: s.seismicRequirement ?? "",
  };
  if (s.designMode !== "dc") fields.designMode = s.designMode;
  if (restorable(s.cabinetId, catalog.enclosed)) fields.cabinetId = s.cabinetId;
  if (s.rackFrameId === null) fields.rackFrameId = "";
  else if (restorable(s.rackFrameId, catalog.rackFrames)) fields.rackFrameId = s.rackFrameId;
  if (s.customCabinetMm) {
    fields.customCabinetWidth = String(s.customCabinetMm.width);
    fields.customCabinetDepth = String(s.customCabinetMm.depth);
    fields.customCabinetHeight = String(s.customCabinetMm.height);
    fields.customWallThickness = String(s.customCabinetMm.wallThickness);
    fields.customCompartments = String(s.customCabinetMm.compartments);
  }
  if (s.equipment) fields.equipment = equipmentFormState(s.equipment);
  if (s.equipment?.batteriesInCabinet) Object.assign(fields, batteryFormFields(s.equipment.batteriesInCabinet));
  return fields;
}

/** EBATT-608: the reopen redraw notices (asserted byte-exact, the rack-mode §4.2 convention). */
export const EQUIPMENT_INPUTS_NOT_SAVED_NOTICE =
  "This equipment layout was saved before its equipment inputs were stored, so it was not redrawn. " +
  "Click Generate Layout to draw it and save the inputs.";
/** EBATT-608: shown when the equipment catalogue fetch failed, so the redraw could not be checked. */
export const EQUIPMENT_CATALOGUE_FAILED_NOTICE =
  "The saved equipment layout was not redrawn because the component catalogue did not load.";
/** EBATT-608: names the saved component ids the loaded catalogue no longer has. */
export const missingComponentsNotice = (ids: readonly string[]): string =>
  `The saved equipment layout was not redrawn: ${ids.join(", ")} ${ids.length === 1 ? "is" : "are"} ` +
  "no longer in the component catalogue. Pick a replacement, then click Generate Layout.";

/** What the reopen redraw does with a selection saved in equipment mode. */
export type EquipmentRedraw =
  | { kind: "wait" }
  | { kind: "run" }
  | { kind: "skip" }
  | { kind: "blocked"; notice: string };

/** The fields the decision reads (a Pick, so the §8.A probe needs no full FormState). */
export type EquipmentRedrawSource = EquipmentFormSource & Pick<FormState, "designMode"> & StudioBatteryFields;

/** Ids the inputs name explicitly: a module or sub-rack override, then each panel above 0. */
function namedComponentIds(eq: EquipmentFormState): string[] {
  const ids = [eq.moduleComponentId, eq.subrackComponentId].filter((id) => id !== "");
  for (const [id, text] of Object.entries(eq.panelQuantities)) if (Number(text) > 0) ids.push(id);
  return ids;
}

/**
 * EBATT-608: the reopen redraw for a selection saved in equipment mode; null for any other
 * saved mode (the cabinet/rack path decides). The catalogue loads only after the restored mode
 * enables it, so "wait" until it settles. An id the loaded catalogue lacks blocks the run:
 * resolveEquipmentComponents would substitute the first matching row (equipment-mode.ts:129-132).
 */
export function equipmentRedrawDecision(
  stored: unknown, form: EquipmentRedrawSource, catalogue: EquipmentCatalogue,
): EquipmentRedraw | null {
  const saved = studioSelectionSchema.safeParse(stored);
  if (!saved.success || saved.data.designMode !== "equipment") return null;
  if (form.designMode !== "equipment") return { kind: "skip" }; // left the mode before the redraw ran
  if (!saved.data.equipment) return { kind: "blocked", notice: EQUIPMENT_INPUTS_NOT_SAVED_NOTICE };
  if (catalogue.status === "idle" || catalogue.status === "loading") return { kind: "wait" };
  if (catalogue.status === "error") return { kind: "blocked", notice: EQUIPMENT_CATALOGUE_FAILED_NOTICE };
  const known = new Set(catalogue.components.map((c) => c.id));
  const missing = namedComponentIds(form.equipment ?? INITIAL_EQUIPMENT_FORM).filter((id) => !known.has(id));
  if (missing.length > 0) return { kind: "blocked", notice: missingComponentsNotice(missing) };
  if (batteryInputsInvalid(form)) return { kind: "skip" }; // EBATT-BUGFIX-1530: never a redraw that drops the batteries
  return validateEquipmentDesignForm(form, catalogue.components).ok ? { kind: "run" } : { kind: "skip" };
}
