/**
 * ENCLRACK (EBATT-626) Sprint 1, cases 1-8: the "Separate open racks" choice in a studio selection and the
 * mode key. Stored only when chosen (as the last battery key), exclusive with `separateEnclosures`, restored
 * on reopen, and every earlier save keeps its bytes. A sibling of studio-selection-enclosure.test.ts.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, type EquipmentFormState } from "../equipment-mode";
import { modeInputsKey, type ModeKeyExtras } from "../mode-scene-cache";
import { buildStudioSelection, studioSelectionFormFields } from "../studio-selection";

const NO_CATALOG = { enclosed: [], rackFrames: [] };
/** Copied from studio-selection-enclosure.test.ts (the EBATT-608 EQ fixture and the RA-606 block). */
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
/** The ENCLUI "separate" form (studio-selection-enclosure.test.ts SEP_FORM). */
const SEP_FORM: FormState = {
  ...IN_CABINET_FORM, ...VALID_ROOM, ...CUSTOM_600, batteryCount: "16",
  equipment: { ...BAT_EQ, batteryEnclosure: "separate", enclosureCount: "3" },
};
const UNTICKED_FORM: FormState = { ...IN_CABINET_FORM, equipment: EQ };
/** Captured from buildStudioSelection(SEP_FORM) on 2eff9fed before this sprint. Never re-capture. */
const SEP_LITERAL = '{"designMode":"equipment","cabinetMode":"custom","cabinetId":null,"clearancePreset":"utility_standard","clearancesMm":{"aboveTerminals":180,"rear":25,"side":25,"betweenBlocks":10,"shelfThickness":10},"customCabinetMm":{"width":600,"depth":600,"height":1200,"wallThickness":3,"compartments":1},"includeCharger":false,"rackFrameId":null,"seismicRequirement":null,"equipment":{"profileId":"wall-12u-600","rectificationKw":6,"voltageDc":48,"redundancy":"n+1","moduleComponentId":"eltek-flatpack2-48-2000-he","subrackComponentId":"eltek-flatpack2-shelf-1u-4pos","panelQuantities":{"generic-meter-panel-1u":1},"templatePreference":"telecom-standard","batteriesInCabinet":{"chemistry":"VRLA","widthMm":173,"depthMm":330,"heightMm":220,"count":16,"nominalVoltageV":12,"weightKg":30,"separateEnclosures":{"count":3}}}}';
/** Captured from buildStudioSelection(UNTICKED_FORM) on 2eff9fed before this sprint. Never re-capture. */
const UNTICKED_LITERAL = '{"designMode":"equipment","cabinetMode":"library","cabinetId":null,"clearancePreset":"utility_standard","clearancesMm":{"aboveTerminals":180,"rear":25,"side":25,"betweenBlocks":10,"shelfThickness":10},"customCabinetMm":null,"includeCharger":false,"rackFrameId":null,"seismicRequirement":null,"equipment":{"profileId":"wall-12u-600","rectificationKw":6,"voltageDc":48,"redundancy":"n+1","moduleComponentId":"eltek-flatpack2-48-2000-he","subrackComponentId":"eltek-flatpack2-shelf-1u-4pos","panelQuantities":{"generic-meter-panel-1u":1},"templatePreference":"telecom-standard"}}';

const RACKS_FORM: FormState = {
  ...IN_CABINET_FORM, equipment: { ...BAT_EQ, batteryEnclosure: "racks" },
  rackFrameId: "cab-sub-cd-rack-3t1r", seismicRequirement: "UBC Zone 2",
};
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const key = (form: FormState): string => modeInputsKey(form, "equipment", X);
const roundTrip = (sel: unknown): Partial<FormState> => studioSelectionFormFields(JSON.parse(JSON.stringify(sel)), NO_CATALOG);

describe("ENCLRACK separate open racks in the stored selection", () => {
  const sel = buildStudioSelection(RACKS_FORM, DEFAULT_CLEARANCES);
  const block = sel?.equipment?.batteriesInCabinet;

  it.each<[string, EquipmentFormState | undefined, string]>([
    ["racks", { ...EQ, batteryEnclosure: "racks" }, "racks"],
    ["separate", { ...EQ, batteryEnclosure: "separate" }, "separate"],
    ["no form", undefined, "in-cabinet"],
    ["absent", EQ, "in-cabinet"],
    ["any other string", { ...EQ, batteryEnclosure: "bogus" as never }, "in-cabinet"],
  ])("should read the enclosure choice when %s (case 1)", (_label, eq, want) => {
    expect(batteryEnclosureOf(eq)).toBe(want);
  });

  it("should store separateRacks and the top-level rack fields, never separateEnclosures (case 2)", () => {
    expect(block?.separateRacks).toBe(true);
    expect("separateEnclosures" in (block ?? { separateEnclosures: 1 })).toBe(false);
    expect(sel?.rackFrameId).toBe("cab-sub-cd-rack-3t1r");
    expect(sel?.seismicRequirement).toBe("UBC Zone 2");
  });

  it("should store separateRacks as the last battery key (case 3)", () => {
    expect(JSON.stringify(block).endsWith('"weightKg":30,"separateRacks":true}')).toBe(true);
  });

  it("should restore the choice and the rack fields on reopen (case 4)", () => {
    const fields = roundTrip(sel);
    expect(fields.equipment?.batteryEnclosure).toBe("racks");
    expect(fields.rackFrameId).toBe("cab-sub-cd-rack-3t1r");
    expect(fields.seismicRequirement).toBe("UBC Zone 2");
  });

  it("should reject both enclosure keys together, and separateRacks false (case 5)", () => {
    const both = studioSelectionSchema.safeParse({
      ...sel, equipment: { ...sel?.equipment, batteriesInCabinet: { ...block, separateEnclosures: { count: null } } },
    });
    expect(both.success).toBe(false);
    expect(both.error?.issues.some((i) => i.path.at(-1) === "separateRacks")).toBe(true);
    const falsy = studioSelectionSchema.safeParse({
      ...sel, equipment: { ...sel?.equipment, batteriesInCabinet: { ...block, separateRacks: false } },
    });
    expect(falsy.success).toBe(false);
  });

  it.each<[string, FormState, string]>([
    ["in-cabinet", IN_CABINET_FORM, IN_CABINET_LITERAL],
    ["ENCLUI separate", SEP_FORM, SEP_LITERAL],
    ["unticked", UNTICKED_FORM, UNTICKED_LITERAL],
  ])("should keep the %s save's bytes (case 6)", (_label, form, literal) => {
    expect(JSON.stringify(buildStudioSelection(form, DEFAULT_CLEARANCES))).toBe(literal);
  });
});

describe("ENCLRACK mode key", () => {
  it.each<[string, Partial<FormState>]>([
    ["rackFrameId", { rackFrameId: "cab-other-rack" }],
    ["seismicRequirement", { seismicRequirement: "UBC Zone 4" }],
  ])("should key %s while racks are chosen (case 7)", (_label, edit) => {
    expect(key({ ...RACKS_FORM, ...edit })).not.toBe(key(RACKS_FORM));
  });

  it.each<[string, Partial<FormState>]>([
    ["cabinetId", { cabinetId: "cab-x" }],
    ["includeCharger", { includeCharger: true }],
  ])("should not key %s while racks are chosen (case 7)", (_label, edit) => {
    expect(key({ ...RACKS_FORM, ...edit })).toBe(key(RACKS_FORM));
  });

  it.each<[string, FormState]>([
    ["separate", SEP_FORM],
    ["in-cabinet", IN_CABINET_FORM],
    ["unticked", { ...RACKS_FORM, equipment: { ...EQ, batteryEnclosure: "racks" } }],
  ])("should not key rackFrameId when %s (case 8)", (_label, form) => {
    expect(key({ ...form, rackFrameId: "cab-other-rack" })).toBe(key(form));
  });
});
