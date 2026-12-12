/**
 * EBATT-541 Sprint 2 — studio-selection.ts pure helper (spec §5 Sprint 2, cases 1–7).
 * buildStudioSelection is what every studio save writes; samePlacements is the
 * Sprint 4 restore oracle. Case 6 pins CLEARANCE_PRESET_KEYS (schemas.ts) to
 * the client-only CLEARANCE_PRESETS it repeats.
 * EBATT-608: the equipment block (spec §5 Sprint 1, tests 1–9) and the reopen
 * redraw decision (spec §5 Sprint 2, tests 10–11).
 * EBATT-619 Sprint 4 case 6: the saved layout stays optimizer corners, so reopen still matches.
 */
import { describe, expect, it } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import { EMPTY_OVERRIDES, footprintOf } from "@/lib/3d/placement-overrides";
import { sceneCentreToOptimizerCorner } from "@/lib/3d/scene-frame";
import {
  candidate, GOLDEN_BATTERY_MM, GOLDEN_CABINET, ROOM, ROOM_ANALYSIS,
} from "@/lib/3d/__tests__/fixtures/scene-golden-inputs";
import { SEISMIC_CLASSES } from "@/lib/calculations/shared/rack-config-schemas";
import type { PowerComponentInput } from "@/lib/components/types";
import {
  CLEARANCE_PRESET_KEYS, STUDIO_EQUIPMENT_VOLTAGES_DC, studioSelectionSchema,
} from "@/lib/project-context/schemas";
import { CLEARANCE_PRESETS, INITIAL_FORM } from "../DesignFormPanel";
import {
  EQUIPMENT_VOLTAGES_DC, INITIAL_EQUIPMENT_FORM, validateEquipmentDesignForm, type EquipmentFormState,
} from "../equipment-mode";
import {
  EQUIPMENT_CATALOGUE_FAILED_NOTICE, EQUIPMENT_INPUTS_NOT_SAVED_NOTICE, buildSaveNowPatch, buildStudioSelection,
  equipmentRedrawDecision, missingComponentsNotice, samePlacements, studioSelectionFormFields,
  type EquipmentRedraw, type EquipmentRedrawSource,
} from "../studio-selection";
import type { EquipmentCatalogue } from "../use-equipment-catalogue";

const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
const J5_FORM = { ...INITIAL_FORM, cabinetId: "cab-telecom-xl", clearancePreset: "data_centre" as const };
const J5 = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  clearancesMm: { aboveTerminals: 300, rear: 50, side: 50, betweenBlocks: 15, shelfThickness: 10 },
  customCabinetMm: null, includeCharger: false, rackFrameId: null, seismicRequirement: null,
};

const P = [
  { x: 0.5, y: 0.5, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
  { x: 1.6, y: 0.5, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  { x: 2.7, y: 0.5, z: 0, rackId: "rack-3", rackIndex: 2, rowIndex: 0 },
];

describe("buildStudioSelection", () => {
  it("should build the default selection from INITIAL_FORM and DEFAULT_CLEARANCES", () => {
    const sel = buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES);
    expect(sel).toEqual({
      designMode: "cabinet", cabinetMode: "library", cabinetId: null, clearancePreset: "custom",
      clearancesMm: { aboveTerminals: 180, rear: 25, side: 25, betweenBlocks: 10, shelfThickness: 10 },
      customCabinetMm: null, includeCharger: false, rackFrameId: null, seismicRequirement: null,
    });
    expect(studioSelectionSchema.safeParse(sel).success).toBe(true);
  });

  it("should carry the J5 cabinet, preset and effective clearances", () => {
    expect(buildStudioSelection(J5_FORM, J5_CLEARANCES)).toEqual(J5);
  });

  it("should store custom cabinet dimensions only when every dimension parses positive", () => {
    const custom = { ...INITIAL_FORM, cabinetMode: "custom" as const };
    expect(buildStudioSelection(custom, DEFAULT_CLEARANCES)?.customCabinetMm).toEqual({
      width: 800, depth: 600, height: 2000, wallThickness: 3, compartments: 1,
    });
    const blankWidth = buildStudioSelection({ ...custom, customCabinetWidth: "" }, DEFAULT_CLEARANCES);
    expect(blankWidth).not.toBeNull();
    expect(blankWidth?.customCabinetMm).toBeNull();
  });

  it("should return null when a clearance is outside the schema range", () => {
    expect(buildStudioSelection(INITIAL_FORM, { ...DEFAULT_CLEARANCES, above_terminals: 5000 })).toBeNull();
  });

  it("should drop a seismic requirement that is not a SEISMIC_CLASSES member and keep one that is", () => {
    expect(buildStudioSelection({ ...INITIAL_FORM, seismicRequirement: "Zone 9" }, DEFAULT_CLEARANCES)?.seismicRequirement)
      .toBeNull();
    expect(buildStudioSelection({ ...INITIAL_FORM, seismicRequirement: SEISMIC_CLASSES[6] }, DEFAULT_CLEARANCES)?.seismicRequirement)
      .toBe("IEEE 693 High");
  });

  it("should keep CLEARANCE_PRESET_KEYS in the same order as CLEARANCE_PRESETS", () => {
    expect(Object.keys(CLEARANCE_PRESETS)).toEqual([...CLEARANCE_PRESET_KEYS]);
  });
});

describe("samePlacements", () => {
  it("should match identical placements and their JSON round trip", () => {
    expect(samePlacements(P, P)).toBe(true);
    expect(samePlacements(P, JSON.parse(JSON.stringify(P)))).toBe(true);
  });

  it("should read a missing z as 0", () => {
    const noZ = P.map(({ z: _z, ...rest }) => rest);
    expect(samePlacements(noZ, P)).toBe(true);
  });

  const moved = P.map((p, i) => (i === 0 ? { ...p, x: p.x + 0.01 } : p));
  const swapped = [{ ...P[0], rackId: P[1].rackId }, { ...P[1], rackId: P[0].rackId }, P[2]];
  const noRackId = P.map((p, i) => (i === 0 ? { x: p.x, y: p.y, z: p.z } : p));
  it.each<[string, unknown, unknown]>([
    ["a 1 cm move on x", P, moved],
    ["swapped rackIds", P, swapped],
    ["a length mismatch", P, P.slice(0, 2)],
    ["two empty arrays", [], []],
    ["a non-array", "x", P],
    ["an element missing rackId", noRackId, P],
  ])("should reject %s", (_label, saved, recomputed) => {
    expect(samePlacements(saved, recomputed)).toBe(false);
  });
});

const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "0", "x-blank": " " },
  templatePreference: "telecom-standard",
};

describe("EBATT-608 equipment block", () => {
  const EQ_FORM = { ...INITIAL_FORM, designMode: "equipment" as const, equipment: EQ };
  const NO_CATALOG = { enclosed: [], rackFrames: [] };
  const sel = buildStudioSelection(EQ_FORM, DEFAULT_CLEARANCES);

  it("should store the equipment inputs as numbers and pass the schema", () => {
    expect(sel?.equipment).toEqual({
      profileId: "wall-12u-600", rectificationKw: 6, voltageDc: 48, redundancy: "n+1",
      moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
      panelQuantities: { "generic-meter-panel-1u": 1 }, templatePreference: "telecom-standard",
    });
    expect(studioSelectionSchema.safeParse(sel).success).toBe(true);
  });

  it("should restore the stored block into form.equipment after a JSON round trip", () => {
    const fields = studioSelectionFormFields(JSON.parse(JSON.stringify(sel)), NO_CATALOG);
    expect(fields.equipment).toEqual({ ...EQ, panelQuantities: { "generic-meter-panel-1u": "1" } });
    expect(fields.designMode).toBe("equipment");
  });

  it("should keep equipment as the last key so the parsed JSON is byte-equal", () => {
    expect(sel).not.toBeNull();
    expect(Object.keys(sel ?? {}).at(-1)).toBe("equipment");
    expect(JSON.stringify(studioSelectionSchema.parse(sel))).toBe(JSON.stringify(sel));
  });

  it.each(["cabinet", "rack", "dc"] as const)("should omit the equipment key in %s mode", (designMode) => {
    const built = buildStudioSelection({ ...EQ_FORM, designMode }, DEFAULT_CLEARANCES);
    expect(built).not.toBeNull();
    expect("equipment" in (built ?? {})).toBe(false);
  });

  it("should store INITIAL_EQUIPMENT_FORM when form.equipment is absent in equipment mode", () => {
    const built = buildStudioSelection({ ...INITIAL_FORM, designMode: "equipment" }, DEFAULT_CLEARANCES);
    expect(built?.equipment).toEqual({
      profileId: "wall-12u-600", rectificationKw: 6, voltageDc: 48, redundancy: "n+1",
      moduleComponentId: null, subrackComponentId: null, panelQuantities: {}, templatePreference: "auto",
    });
  });

  it("should still parse the pre-EBATT-608 J5 selection and restore no equipment", () => {
    expect(studioSelectionSchema.safeParse(J5).success).toBe(true);
    expect("equipment" in studioSelectionFormFields(J5, NO_CATALOG)).toBe(false);
  });

  const valid = sel?.equipment;
  const withEq = (equipment: unknown): unknown => ({ ...sel, equipment });
  const withPanels = (panelQuantities: unknown): unknown => withEq({ ...valid, panelQuantities });
  it.each<[string, unknown]>([
    ["equipment: null", withEq(null)],
    ["an unknown key inside equipment", withEq({ ...valid, extra: 1 })],
    ["profileId wall-6u", withEq({ ...valid, profileId: "wall-6u" })],
    ["rectificationKw 0", withEq({ ...valid, rectificationKw: 0 })],
    ["rectificationKw 201", withEq({ ...valid, rectificationKw: 201 })],
    ["voltageDc 36", withEq({ ...valid, voltageDc: 36 })],
    ["redundancy 2n", withEq({ ...valid, redundancy: "2n" })],
    ["an empty moduleComponentId", withEq({ ...valid, moduleComponentId: "" })],
    ["a 101-character moduleComponentId", withEq({ ...valid, moduleComponentId: "a".repeat(101) })],
    ["a panel quantity of 1.5", withPanels({ p: 1.5 })],
    ["a panel quantity of -1", withPanels({ p: -1 })],
    ["a panel quantity of 11", withPanels({ p: 11 })],
    ["21 panel entries", withPanels(Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`p-${i}`, 1])))],
    ["templatePreference rack-top", withEq({ ...valid, templatePreference: "rack-top" })],
  ])("should reject %s", (_label, candidate) => {
    expect(studioSelectionSchema.safeParse(candidate).success).toBe(false);
  });

  it("should return null for a non-numeric kW or a non-integer panel quantity", () => {
    const eqForm = (equipment: EquipmentFormState): typeof EQ_FORM => ({ ...EQ_FORM, equipment });
    expect(buildStudioSelection(eqForm({ ...EQ, rectificationKw: "abc" }), DEFAULT_CLEARANCES)).toBeNull();
    expect(buildStudioSelection(eqForm({ ...EQ, panelQuantities: { "generic-meter-panel-1u": "2.5" } }), DEFAULT_CLEARANCES))
      .toBeNull();
  });

  it("should keep STUDIO_EQUIPMENT_VOLTAGES_DC equal to EQUIPMENT_VOLTAGES_DC", () => {
    expect([...STUDIO_EQUIPMENT_VOLTAGES_DC]).toEqual([...EQUIPMENT_VOLTAGES_DC]);
  });
});

describe("EBATT-608 equipmentRedrawDecision", () => {
  // JSON widens literal unions (component_type, review_status): cast once, as equipment-mode.test.ts.
  const ROWS = fixture as unknown as PowerComponentInput[];
  const MODULE = "eltek-flatpack2-48-2000-he";
  const METER = "generic-meter-panel-1u";
  const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };
  const SEL_EQ = buildStudioSelection({ ...INITIAL_FORM, designMode: "equipment", equipment: EQ }, DEFAULT_CLEARANCES);
  const SEL_PRE_608 = { ...SEL_EQ, equipment: undefined };
  const SEL_CABINET = buildStudioSelection(INITIAL_FORM, DEFAULT_CLEARANCES);
  const FORM: EquipmentRedrawSource = { ...VALID_ROOM, designMode: "equipment", equipment: EQ };
  const READY: EquipmentCatalogue = { status: "ready", components: ROWS };
  const without = (...ids: string[]): EquipmentCatalogue =>
    ({ status: "ready", components: ROWS.filter((r) => !ids.includes(r.id)) });
  const AUTO_EQ = { ...EQ, moduleComponentId: "", subrackComponentId: "", panelQuantities: {} };

  it("should start from a form that validates against the fixture rows (the run row's premise)", () => {
    expect(validateEquipmentDesignForm(FORM, ROWS).ok).toBe(true);
  });

  it.each<[string, unknown, EquipmentRedrawSource, EquipmentCatalogue, EquipmentRedraw | null]>([
    ["a cabinet selection", SEL_CABINET, FORM, READY, null],
    ["no stored selection", null, FORM, READY, null],
    ["a form that left equipment mode", SEL_EQ, { ...FORM, designMode: "cabinet" }, READY, { kind: "skip" }],
    ["a pre-EBATT-608 save, catalogue idle", SEL_PRE_608, FORM, { status: "idle", components: [] },
      { kind: "blocked", notice: EQUIPMENT_INPUTS_NOT_SAVED_NOTICE }],
    ["an idle catalogue", SEL_EQ, FORM, { status: "idle", components: [] }, { kind: "wait" }],
    ["a loading catalogue", SEL_EQ, FORM, { status: "loading", components: [] }, { kind: "wait" }],
    ["a failed catalogue", SEL_EQ, FORM, { status: "error", components: [] },
      { kind: "blocked", notice: EQUIPMENT_CATALOGUE_FAILED_NOTICE }],
    ["a ready catalogue", SEL_EQ, FORM, READY, { kind: "run" }],
    ["a missing module", SEL_EQ, FORM, without(MODULE),
      { kind: "blocked", notice: missingComponentsNotice([MODULE]) }],
    ["a missing module and meter panel", SEL_EQ, FORM, without(METER, MODULE),
      { kind: "blocked", notice: missingComponentsNotice([MODULE, METER]) }],
    ["a missing module, shelf and meter panel", SEL_EQ, FORM, without(METER, EQ.subrackComponentId, MODULE),
      { kind: "blocked", notice: missingComponentsNotice([MODULE, EQ.subrackComponentId, METER]) }],
    ["a missing panel whose quantity is 0", SEL_EQ, FORM, without("generic-mccb-panel-2u-125a"), { kind: "run" }],
    ["inputs Generate would reject", SEL_EQ, { ...FORM, equipment: { ...EQ, rectificationKw: "0" } }, READY,
      { kind: "skip" }],
    ["auto picks over an empty ready catalogue", SEL_EQ, { ...FORM, equipment: AUTO_EQ },
      { status: "ready", components: [] }, { kind: "skip" }],
  ])("should decide for %s", (_label, stored, form, catalogue, expected) => {
    expect(equipmentRedrawDecision(stored, form, catalogue)).toEqual(expected);
  });

  it("should name one missing id with is and several with are", () => {
    expect(missingComponentsNotice(["a"])).toBe(
      "The saved equipment layout was not redrawn: a is no longer in the component catalogue. "
      + "Pick a replacement, then click Generate Layout.",
    );
    expect(missingComponentsNotice(["a", "b"])).toBe(
      "The saved equipment layout was not redrawn: a, b are no longer in the component catalogue. "
      + "Pick a replacement, then click Generate Layout.",
    );
  });
});

describe("EBATT-619 reopen oracle across the frame change", () => {
  it("should save optimizer corners verbatim and recover them from the new-frame scene within 1 µm (case 6)", () => {
    const c = candidate("golden-cabinet", 4, 1.0, 0.6);
    const patch = buildSaveNowPatch(
      { result: { candidates: [c] }, selectedIndex: 0 }, INITIAL_FORM, DEFAULT_CLEARANCES, EMPTY_OVERRIDES,
    );
    // Optimizer corners, not scene positions: a project saved before EBATT-619 reopens without a "differs" notice.
    expect(patch?.cabinetPlacements).toEqual(c.positions);
    expect(samePlacements(patch?.cabinetPlacements, c.positions)).toBe(true);
    const scene = bridgeCandidateToScene(c, ROOM, GOLDEN_BATTERY_MM, 40, ROOM_ANALYSIS, GOLDEN_CABINET);
    const recovered = scene.cabinets.map((u) => ({
      rackId: u.rackId, ...sceneCentreToOptimizerCorner(u.position, footprintOf(u), scene.room), z: 0,
    }));
    expect(samePlacements(patch?.cabinetPlacements, recovered)).toBe(true);
    // A real 1 cm move is still a different layout.
    const moved = recovered.map((r) => (r.rackId === "rack-1" ? { ...r, x: r.x + 0.01 } : r));
    expect(samePlacements(patch?.cabinetPlacements, moved)).toBe(false);
  });
});
