/**
 * ENCLUI (EBATT-624) Sprint 3, cases 18-23: the "Separate enclosed cabinets" choice and count in a
 * studio selection. Stored only when chosen (as the last battery key), restored on reopen, and every
 * earlier save keeps its bytes. A sibling of studio-selection-batteries.test.ts, which stays unchanged.
 */
import { describe, expect, it } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { PowerComponentInput } from "@/lib/components/types";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, type EquipmentFormState } from "../equipment-mode";
import { buildStudioSelection, equipmentRedrawDecision, studioSelectionFormFields } from "../studio-selection";
import type { EquipmentCatalogue } from "../use-equipment-catalogue";

const NO_CATALOG = { enclosed: [], rackFrames: [] };
/** Copied from studio-selection-batteries.test.ts (the EBATT-608 EQ fixture and the RA-606 block). */
const EQ: EquipmentFormState = {
  ...INITIAL_EQUIPMENT_FORM, rectificationKw: "6", voltageDc: "48",
  moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: "eltek-flatpack2-shelf-1u-4pos",
  panelQuantities: { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "0", "x-blank": " " },
  templatePreference: "telecom-standard",
};
const BATTERY_FIELDS = {
  batteryWidth: "173", batteryDepth: "330", batteryHeight: "220",
  batteryCount: "4", batteryNominalVoltage: "12", batteryWeightKg: "30",
};
const BAT_EQ: EquipmentFormState = { ...EQ, batteriesInCabinet: true, batteryChemistry: "VRLA" };
const VALID_ROOM = { roomLength: "6", roomWidth: "8", roomHeight: "3" };
// EBATT-815: the studio default preset is now "custom"; pin this fixture to the preset it was captured with.
const IN_CABINET_FORM: FormState = {
  ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ, clearancePreset: "utility_standard",
};
/** Captured from buildStudioSelection(IN_CABINET_FORM) on the tree before this sprint (287ef520). Never re-capture. */
const IN_CABINET_LITERAL = '{"designMode":"equipment","cabinetMode":"library","cabinetId":null,"clearancePreset":"utility_standard","clearancesMm":{"aboveTerminals":180,"rear":25,"side":25,"betweenBlocks":10,"shelfThickness":10},"customCabinetMm":null,"includeCharger":false,"rackFrameId":null,"seismicRequirement":null,"equipment":{"profileId":"wall-12u-600","rectificationKw":6,"voltageDc":48,"redundancy":"n+1","moduleComponentId":"eltek-flatpack2-48-2000-he","subrackComponentId":"eltek-flatpack2-shelf-1u-4pos","panelQuantities":{"generic-meter-panel-1u":1},"templatePreference":"telecom-standard","batteriesInCabinet":{"chemistry":"VRLA","widthMm":173,"depthMm":330,"heightMm":220,"count":4,"nominalVoltageV":12,"weightKg":30}}}';

const CUSTOM_600 = {
  cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600", customCabinetHeight: "1200",
  customWallThickness: "3", customCompartments: "1",
} as const;
const sepForm = (enclosure: Partial<EquipmentFormState>): FormState => ({
  ...IN_CABINET_FORM, ...VALID_ROOM, ...CUSTOM_600, batteryCount: "16",
  equipment: { ...BAT_EQ, batteryEnclosure: "separate", ...enclosure },
});
const SEP_FORM = sepForm({ enclosureCount: "3" });
const roundTrip = (sel: unknown): Partial<FormState> => studioSelectionFormFields(JSON.parse(JSON.stringify(sel)), NO_CATALOG);

describe("ENCLUI separate enclosures in the stored selection", () => {
  const sel = buildStudioSelection(SEP_FORM, DEFAULT_CLEARANCES);

  it("should store and restore the choice, the count and the custom cabinet (case 18)", () => {
    expect(sel?.equipment?.batteriesInCabinet?.separateEnclosures).toEqual({ count: 3 });
    expect(sel?.customCabinetMm).toEqual({ width: 600, depth: 600, height: 1200, wallThickness: 3, compartments: 1 });
    expect(Object.keys(sel?.equipment?.batteriesInCabinet ?? {}).at(-1)).toBe("separateEnclosures");
    const fields = roundTrip(sel);
    expect(fields.equipment?.batteryEnclosure).toBe("separate");
    expect(fields.equipment?.enclosureCount).toBe("3");
    expect(fields.cabinetMode).toBe("custom");
    for (const [key, value] of Object.entries(CUSTOM_600)) expect(fields[key as keyof FormState]).toBe(value);
  });

  it.each<[string, Partial<EquipmentFormState>]>([
    ["\"\"", { enclosureCount: "" }],
    ["absent", {}],
  ])("should store a count of %s as null and restore it as \"\" (case 19)", (_label, enclosure) => {
    const blank = buildStudioSelection(sepForm(enclosure), DEFAULT_CLEARANCES);
    expect(blank?.equipment?.batteriesInCabinet?.separateEnclosures).toEqual({ count: null });
    const fields = roundTrip(blank);
    expect(fields.equipment?.batteryEnclosure).toBe("separate");
    expect(fields.equipment?.enclosureCount).toBe("");
  });

  it("should keep the in-cabinet bytes and store nothing when unticked (case 20)", () => {
    const json = JSON.stringify(buildStudioSelection(IN_CABINET_FORM, DEFAULT_CLEARANCES));
    expect(json).toBe(IN_CABINET_LITERAL);
    expect(json).not.toContain("separateEnclosures");
    const unticked = buildStudioSelection(
      { ...IN_CABINET_FORM, equipment: { ...EQ, batteryEnclosure: "separate", enclosureCount: "3" } }, DEFAULT_CLEARANCES,
    );
    expect("batteriesInCabinet" in (unticked?.equipment ?? { batteriesInCabinet: 1 })).toBe(false);
    expect(JSON.stringify(unticked)).not.toContain("separateEnclosures");
  });

  it("should parse and restore an EBATT-BUGFIX-1530 save as in-cabinet (case 21)", () => {
    const oldSave = {
      designMode: "equipment", cabinetMode: "library", cabinetId: null, clearancePreset: "utility_standard",
      clearancesMm: { aboveTerminals: 180, rear: 25, side: 25, betweenBlocks: 10, shelfThickness: 10 },
      customCabinetMm: null, includeCharger: false, rackFrameId: null, seismicRequirement: null,
      equipment: {
        profileId: "wall-12u-600", rectificationKw: 6, voltageDc: 48, redundancy: "n+1",
        moduleComponentId: null, subrackComponentId: null, panelQuantities: {}, templatePreference: "auto",
        batteriesInCabinet: { chemistry: "VRLA", widthMm: 173, depthMm: 330, heightMm: 220, count: 4, nominalVoltageV: 12, weightKg: 30 },
      },
    };
    expect(studioSelectionSchema.safeParse(oldSave).success).toBe(true);
    const fields = studioSelectionFormFields(oldSave, NO_CATALOG);
    expect(fields.equipment?.batteriesInCabinet).toBe(true);
    expect("batteryEnclosure" in (fields.equipment ?? {})).toBe(false);
    expect("enclosureCount" in (fields.equipment ?? {})).toBe(false);
    expect(batteryEnclosureOf(fields.equipment)).toBe("in-cabinet");
  });

  const withSeparate = (separateEnclosures: unknown): unknown => ({
    ...sel, equipment: { ...sel?.equipment, batteriesInCabinet: { ...sel?.equipment?.batteriesInCabinet, separateEnclosures } },
  });
  it.each<[string, unknown]>([
    ["count 0", { count: 0 }],
    ["count over the bound", { count: MAX_DESIGN_BATTERY_COUNT + 1 }],
    ["count 2.5", { count: 2.5 }],
    ["an extra key", { count: 3, extra: 1 }],
  ])("should reject stored separateEnclosures with %s (case 22)", (_label, block) => {
    expect(studioSelectionSchema.safeParse(withSeparate({ count: 3 })).success).toBe(true);
    expect(studioSelectionSchema.safeParse(withSeparate(block)).success).toBe(false);
  });

  it("should build a null selection for a typed count of \"abc\" (case 22)", () => {
    expect(buildStudioSelection(sepForm({ enclosureCount: "abc" }), DEFAULT_CLEARANCES)).toBeNull();
  });

  it("should redraw a separate save over a ready catalogue, as an in-cabinet save (case 23)", () => {
    // JSON widens literal unions (component_type, review_status): cast once, as studio-selection.test.ts.
    const ready: EquipmentCatalogue = { status: "ready", components: fixture as unknown as PowerComponentInput[] };
    const restored: FormState = { ...SEP_FORM, ...roundTrip(sel) };
    expect(equipmentRedrawDecision(sel, restored, ready)).toEqual({ kind: "run" });
    const inCabinet = { ...IN_CABINET_FORM, ...VALID_ROOM };
    expect(equipmentRedrawDecision(buildStudioSelection(inCabinet, DEFAULT_CLEARANCES), inCabinet, ready))
      .toEqual({ kind: "run" });
  });
});
