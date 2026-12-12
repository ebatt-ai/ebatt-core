/**
 * EBATT-BUGFIX-1530 (#1530): the "Batteries in this cabinet" inputs in a studio selection.
 * A save stores every input inCabinetBatteryInputs reads (spec §The change 3); unticked stores
 * and restores no key at all; the reopen redraw skips ticked-but-invalid battery inputs.
 * A sibling of studio-selection.test.ts, which stays unchanged.
 */
import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { PowerComponentInput } from "@/lib/components/types";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import {
  STUDIO_BATTERY_MAX_DIMENSION_MM, STUDIO_BATTERY_MAX_NOMINAL_V, STUDIO_BATTERY_MAX_WEIGHT_KG,
} from "@/lib/project-context/studio-batteries-schema";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs, type EquipmentFormState } from "../equipment-mode";
import {
  buildStudioSelection, equipmentRedrawDecision, studioSelectionFormFields, type EquipmentRedrawSource,
} from "../studio-selection";
import type { EquipmentCatalogue } from "../use-equipment-catalogue";

const NO_CATALOG = { enclosed: [], rackFrames: [] };
/** Copied from studio-selection.test.ts (the EBATT-608 EQ fixture). */
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "0", "x-blank": " " },
  templatePreference: "telecom-standard",
};
/** The EBATT-606 probe's BATTERY_FORM (scripts/verify-ebatt-606-batteries-in-cabinet.ts). */
const BATTERY_FIELDS = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220",
  batteryCount: "4", batteryNominalVoltage: "12", batteryWeightKg: "30",
};
const BAT_EQ: EquipmentFormState = { ...EQ, batteriesInCabinet: true, batteryChemistry: "VRLA" };
const BAT_FORM: FormState = { ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ };
const BATTERY_KEYS = Object.keys(BATTERY_FIELDS);
/** studio-selection.test.ts J5: a pre-EBATT-608 selection. */
const J5 = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  clearancesMm: { aboveTerminals: 300, rear: 50, side: 50, betweenBlocks: 15, shelfThickness: 10 },
  customCabinetMm: null, includeCharger: false, rackFrameId: null, seismicRequirement: null,
};

const roundTrip = (form: FormState): Partial<FormState> =>
  studioSelectionFormFields(JSON.parse(JSON.stringify(buildStudioSelection(form, DEFAULT_CLEARANCES))), NO_CATALOG);

describe("EBATT-BUGFIX-1530 batteries in the stored selection", () => {
  const sel = buildStudioSelection(BAT_FORM, DEFAULT_CLEARANCES);

  it("should store the ticked battery inputs as numbers in the schema's key order", () => {
    expect(sel?.equipment?.batteriesInCabinet).toEqual({
      chemistry: "VRLA", widthMm: 173, depthMm: 330, heightMm: 220, count: 4, nominalVoltageV: 12, weightKg: 30,
    });
    expect(Object.keys(sel?.equipment ?? {}).at(-1)).toBe("batteriesInCabinet");
    expect(Object.keys(sel ?? {}).at(-1)).toBe("equipment");
    expect(JSON.stringify(studioSelectionSchema.parse(sel))).toBe(JSON.stringify(sel));
  });

  it("should restore the six fields, the toggle and the chemistry after a JSON round trip", () => {
    const fields = roundTrip(BAT_FORM);
    for (const [key, value] of Object.entries(BATTERY_FIELDS)) expect(fields[key as keyof FormState]).toBe(value);
    expect(fields.equipment?.batteriesInCabinet).toBe(true);
    expect(fields.equipment?.batteryChemistry).toBe("VRLA");
    expect(fields.equipment).toEqual({ ...BAT_EQ, panelQuantities: { "generic-meter-panel-1u": "1" } });
    const restored = inCabinetBatteryInputs({ ...INITIAL_FORM, ...fields });
    expect(restored).toEqual(inCabinetBatteryInputs(BAT_FORM));
    expect(restored?.ok).toBe(true);
  });

  it.each<[string, EquipmentFormState]>([
    ["chemistry \"\"", { ...BAT_EQ, batteryChemistry: "" }],
    ["chemistry absent", { ...EQ, batteriesInCabinet: true }],
  ])("should store and restore an unknown weight and %s as null and \"\"", (_label, equipment) => {
    const form: FormState = { ...BAT_FORM, batteryWeightKg: "", equipment };
    const block = buildStudioSelection(form, DEFAULT_CLEARANCES)?.equipment?.batteriesInCabinet;
    expect(block?.weightKg).toBeNull();
    expect(block?.chemistry).toBeNull();
    const fields = roundTrip(form);
    expect(fields.batteryWeightKg).toBe("");
    expect(fields.equipment?.batteryChemistry).toBe("");
    const restored = inCabinetBatteryInputs({ ...INITIAL_FORM, ...fields });
    expect(restored).toEqual(inCabinetBatteryInputs(form));
    expect(restored).toMatchObject({ ok: true, chemistry: null, battery: { weightKg: null } });
  });
});

describe("EBATT-BUGFIX-1530 unticked and pre-fix selections", () => {
  it.each<[string, EquipmentFormState]>([
    ["absent", EQ],
    ["false", { ...EQ, batteriesInCabinet: false }],
  ])("should store and restore no battery keys when the toggle is %s", (_label, equipment) => {
    const form: FormState = { ...BAT_FORM, equipment };
    const sel = buildStudioSelection(form, DEFAULT_CLEARANCES);
    expect("batteriesInCabinet" in (sel?.equipment ?? { batteriesInCabinet: 1 })).toBe(false);
    const fields = roundTrip(form);
    expect(isDeepStrictEqual(fields.equipment, { ...EQ, panelQuantities: { "generic-meter-panel-1u": "1" } }))
      .toBe(true);
    expect(Object.keys(fields.equipment ?? {})).not.toContain("batteriesInCabinet");
    expect(Object.keys(fields.equipment ?? {})).not.toContain("batteryChemistry");
    for (const key of BATTERY_KEYS) expect(key in fields).toBe(false);
  });

  it("should parse and restore unticked a selection saved before this fix", () => {
    const preFix = {
      ...J5, designMode: "equipment",
      equipment: {
        profileId: "wall-12u-600", rectificationKw: 6, voltageDc: 48, redundancy: "n+1",
        moduleComponentId: null, subrackComponentId: null, panelQuantities: {}, templatePreference: "auto",
      },
    };
    expect(studioSelectionSchema.safeParse(preFix).success).toBe(true);
    const fields = studioSelectionFormFields(preFix, NO_CATALOG);
    expect(isDeepStrictEqual(fields.equipment, INITIAL_EQUIPMENT_FORM)).toBe(true);
    for (const key of BATTERY_KEYS) expect(key in fields).toBe(false);
  });

  it("should restore no battery field from the legacy J5 selection", () => {
    expect("batteryWidth" in studioSelectionFormFields(J5, NO_CATALOG)).toBe(false);
  });
});

describe("EBATT-BUGFIX-1530 invalid battery blocks", () => {
  it.each<[string, Partial<FormState>]>([
    ["count 0", { batteryCount: "0" }],
    ["width -1", { batteryWidth: "-1" }],
    ["width blank", { batteryWidth: "" }],
    ["nominal V abc", { batteryNominalVoltage: "abc" }],
    ["weight 0", { batteryWeightKg: "0" }],
    ["width over the bound", { batteryWidth: String(STUDIO_BATTERY_MAX_DIMENSION_MM + 1) }],
    ["chemistry AGM", { equipment: { ...BAT_EQ, batteryChemistry: "AGM" as EquipmentFormState["batteryChemistry"] } }],
  ])("should build a null selection for %s", (_label, patch) => {
    expect(buildStudioSelection({ ...BAT_FORM, ...patch }, DEFAULT_CLEARANCES)).toBeNull();
  });

  const sel = buildStudioSelection(BAT_FORM, DEFAULT_CLEARANCES);
  const block = sel?.equipment?.batteriesInCabinet;
  const withBlock = (batteriesInCabinet: unknown): unknown =>
    ({ ...sel, equipment: { ...sel?.equipment, batteriesInCabinet } });
  it.each<[string, unknown]>([
    ["count 0", withBlock({ ...block, count: 0 })],
    ["widthMm -1", withBlock({ ...block, widthMm: -1 })],
    ["chemistry AGM", withBlock({ ...block, chemistry: "AGM" })],
    ["an extra key", withBlock({ ...block, extra: 1 })],
    ["batteriesInCabinet false", withBlock(false)],
  ])("should reject a stored block with %s", (_label, candidate) => {
    expect(studioSelectionSchema.safeParse(candidate).success).toBe(false);
  });

  it.each<[string, Partial<FormState>]>([
    ["width at the bound", { batteryWidth: String(STUDIO_BATTERY_MAX_DIMENSION_MM) }],
    ["weight at the bound", { batteryWeightKg: String(STUDIO_BATTERY_MAX_WEIGHT_KG) }],
    ["nominal V at the bound", { batteryNominalVoltage: String(STUDIO_BATTERY_MAX_NOMINAL_V) }],
    ["count at the bound", { batteryCount: String(MAX_DESIGN_BATTERY_COUNT) }],
  ])("should accept %s", (_label, patch) => {
    expect(buildStudioSelection({ ...BAT_FORM, ...patch }, DEFAULT_CLEARANCES)).not.toBeNull();
  });
});

describe("EBATT-BUGFIX-1530 equipmentRedrawDecision with batteries", () => {
  // JSON widens literal unions (component_type, review_status): cast once, as studio-selection.test.ts.
  const ROWS = fixture as unknown as PowerComponentInput[];
  const READY: EquipmentCatalogue = { status: "ready", components: ROWS };
  const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };
  const STORED = buildStudioSelection(BAT_FORM, DEFAULT_CLEARANCES);
  const FORM: EquipmentRedrawSource = { ...VALID_ROOM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ };
  const { batteryWidth: _omitted, ...NO_WIDTH } = FORM;

  it("should start from a stored selection with the battery block", () => {
    expect(STORED?.equipment?.batteriesInCabinet).toBeDefined();
  });

  it.each<[string, EquipmentRedrawSource, string]>([
    ["valid battery inputs", FORM, "run"],
    ["battery count 0", { ...FORM, batteryCount: "0" }, "skip"],
    ["an absent battery width", NO_WIDTH, "skip"],
    ["invalid battery fields with the box unticked", { ...FORM, batteryCount: "0", equipment: EQ }, "run"],
  ])("should decide for %s", (_label, form, kind) => {
    expect(equipmentRedrawDecision(STORED, form, READY)).toEqual({ kind });
  });
});
