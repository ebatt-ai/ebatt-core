// @vitest-environment jsdom
/**
 * EBATT-635 Sprint 6 (BATTID, #1120): the battery identity in the stored studio battery block.
 * A save appends batteryId/model/manufacturer last (omitted when unset, so earlier saves keep their
 * bytes); a reopen restores them, and a stored block is the identity's authority (J6). A project
 * load takes the identity from the selected battery's snapshot (effect 1); a cabinet-mode save
 * stores no block, so the snapshot identity stands (J2).
 */
import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { studioSelectionSchema, type StudioSelection } from "@/lib/project-context/schemas";
import type { BatterySnapshot, ProjectContext } from "@/lib/project-context/types";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, type EquipmentFormState } from "../equipment-mode";
import { buildStudioSelection, studioSelectionFormFields } from "../studio-selection";
import { use3DHydration } from "../use3DHydration";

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
const BAT_FORM: FormState = {
  ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment",
  // EBATT-815: the studio default preset is now "custom"; pin this fixture to the preset it was captured with.
  clearancePreset: "utility_standard",
  equipment: { ...EQ, batteriesInCabinet: true, batteryChemistry: "VRLA" },
};
const IDENTITY = { batteryId: "7", batteryModel: "M", batteryManufacturer: "Mf" };
const ID_FORM: FormState = { ...BAT_FORM, ...IDENTITY };
const PRE_BATTID_KEYS = ["chemistry", "widthMm", "depthMm", "heightMm", "count", "nominalVoltageV", "weightKg"];
/** BAT_FORM's selection captured at the Sprint 5 head (cc0e4a9e1), before the BATTID keys existed. */
const OLD_SAVE_BYTES =
  '{"designMode":"equipment","cabinetMode":"library","cabinetId":null,"clearancePreset":"utility_standard",' +
  '"clearancesMm":{"aboveTerminals":180,"rear":25,"side":25,"betweenBlocks":10,"shelfThickness":10},' +
  '"customCabinetMm":null,"includeCharger":false,"rackFrameId":null,"seismicRequirement":null,' +
  '"equipment":{"profileId":"wall-12u-600","rectificationKw":6,"voltageDc":48,"redundancy":"n+1",' +
  '"moduleComponentId":"eltek-flatpack2-48-2000-he","subrackComponentId":"eltek-flatpack2-shelf-1u-4pos",' +
  '"panelQuantities":{"generic-meter-panel-1u":1},"templatePreference":"telecom-standard",' +
  '"batteriesInCabinet":{"chemistry":"VRLA","widthMm":173,"depthMm":330,"heightMm":220,"count":4,' +
  '"nominalVoltageV":12,"weightKg":30}}}';
/** studio-selection.test.ts J5: a cabinet-mode selection (no battery block). */
const J5: StudioSelection = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  clearancesMm: { aboveTerminals: 300, rear: 50, side: 50, betweenBlocks: 15, shelfThickness: 10 },
  customCabinetMm: null, includeCharger: false, rackFrameId: null, seismicRequirement: null,
};
const IDENTITY_KEYS = ["batteryId", "batteryModel", "batteryManufacturer"] as const;

const blockOf = (form: FormState): Record<string, unknown> | undefined =>
  buildStudioSelection(form, DEFAULT_CLEARANCES)?.equipment?.batteriesInCabinet;
const stored = (form: FormState): StudioSelection =>
  JSON.parse(JSON.stringify(buildStudioSelection(form, DEFAULT_CLEARANCES))) as StudioSelection;

describe("EBATT-635 BATTID: the identity in the stored battery block", () => {
  it("should store the identity as the block's last three keys, and parse (case 1)", () => {
    const sel = buildStudioSelection(ID_FORM, DEFAULT_CLEARANCES);
    expect(Object.keys(sel?.equipment?.batteriesInCabinet ?? {}).slice(-3)).toEqual(["batteryId", "model", "manufacturer"]);
    expect(sel?.equipment?.batteriesInCabinet).toMatchObject({ batteryId: "7", model: "M", manufacturer: "Mf" });
    expect(studioSelectionSchema.safeParse(sel).success).toBe(true);
  });

  it("should keep the pre-BATTID keys and bytes without an identity (case 2)", () => {
    const sel = buildStudioSelection(BAT_FORM, DEFAULT_CLEARANCES);
    expect(Object.keys(sel?.equipment?.batteriesInCabinet ?? {})).toEqual(PRE_BATTID_KEYS);
    expect(JSON.stringify(sel)).toBe(OLD_SAVE_BYTES);
  });

  it.each<[string, Partial<FormState>, string[]]>([
    ["a model alone stores model only", { batteryModel: "M" }, ["model"]],
    ["an id without a model stores nothing", { batteryId: "7" }, []],
    ["a manufacturer without a model stores nothing", { batteryManufacturer: "Mf" }, []],
    ["an empty model stores nothing (S2-R3)", { ...IDENTITY, batteryModel: "" }, []],
  ])("should store only a named identity: %s (case 3)", (_label, identity, expected) => {
    const keys = Object.keys(blockOf({ ...BAT_FORM, ...identity }) ?? {});
    expect(keys.slice(0, PRE_BATTID_KEYS.length)).toEqual(PRE_BATTID_KEYS);
    expect(keys.slice(PRE_BATTID_KEYS.length)).toEqual(expected);
  });

  it("should keep a 300-character model, so the selection is not null (case 4, J9)", () => {
    const sel = buildStudioSelection({ ...ID_FORM, batteryModel: "x".repeat(300) }, DEFAULT_CLEARANCES);
    expect(sel).not.toBeNull();
    expect(studioSelectionSchema.safeParse(sel).success).toBe(true);
  });

  it("should restore the identity, and undefined identity keys from a block without one (case 5, J6)", () => {
    const withId = studioSelectionFormFields(stored(ID_FORM), NO_CATALOG);
    expect(withId).toMatchObject(IDENTITY);
    const without = studioSelectionFormFields(stored(BAT_FORM), NO_CATALOG);
    for (const key of IDENTITY_KEYS) {
      expect(key in without).toBe(true);
      expect(without).toHaveProperty(key, undefined);
    }
  });

  it("should restore no identity key from a cabinet-mode selection (case 8, J2)", () => {
    const fields = studioSelectionFormFields(J5, NO_CATALOG);
    for (const key of IDENTITY_KEYS) expect(key in fields).toBe(false);
  });
});

/** Trimmed from use3DHydration-battery-apply.test.tsx: the fields effect 1 and effect 2 read. */
function makeSnapshot(): BatterySnapshot {
  return {
    batteryId: "7", model: "M", manufacturer: "Mf", chemistry: "VRLA", blockVoltageV: 12, cellCount: 6,
    capacityAh: 100, dimensionsMm: { lengthMm: 400, widthMm: 170, heightMm: 220 }, weightKg: 32,
    capturedAt: "2026-06-01T00:00:00Z",
  };
}

function makeProject(snapshot: BatterySnapshot | null, studioSelection: StudioSelection | null = null): ProjectContext {
  return {
    id: "test-id", application: null, sectorPreset: null, ieee485Result: null, cabinetPlacements: [], layoutArtifacts: {},
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    selectedBattery: {
      batteryId: "7", userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null, snapshot,
    },
    studioSelection,
  } as unknown as ProjectContext;
}

/** Renders the hook and applies every captured setForm updater, in order, onto INITIAL_FORM. */
function hydrate(project: ProjectContext, catalog?: typeof NO_CATALOG): FormState {
  const setForm = vi.fn();
  renderHook(() => use3DHydration({
    project, form: INITIAL_FORM,
    setForm: setForm as unknown as React.Dispatch<React.SetStateAction<FormState>>,
    setMode: vi.fn() as unknown as React.Dispatch<React.SetStateAction<"fixtures" | "design">>,
    setHydratedBattery: vi.fn(),
    ...(catalog ? { catalog } : {}),
  }));
  let merged: FormState = { ...INITIAL_FORM };
  for (const [updater] of setForm.mock.calls as [React.SetStateAction<FormState>][]) {
    merged = typeof updater === "function" ? updater(merged) : updater;
  }
  return merged;
}

describe("EBATT-635 BATTID: the identity on project load", () => {
  it("should take the identity from the snapshot (case 6)", () => {
    expect(hydrate(makeProject(makeSnapshot()))).toMatchObject(IDENTITY);
  });

  it("should set no identity key without a snapshot (case 6)", () => {
    const form = hydrate(makeProject(null));
    for (const key of IDENTITY_KEYS) expect(key in form).toBe(false);
  });

  it("should clear the snapshot identity when the stored block has none (case 7, J6)", () => {
    const form = hydrate(makeProject(makeSnapshot(), stored(BAT_FORM)), NO_CATALOG);
    expect(form.batteryWidth).toBe("173");
    for (const key of IDENTITY_KEYS) expect(form[key]).toBeUndefined();
  });

  it("should let a stored identity win over the snapshot's (case 7)", () => {
    const saved = stored({ ...BAT_FORM, batteryId: "9", batteryModel: "Stored", batteryManufacturer: "SMf" });
    const form = hydrate(makeProject(makeSnapshot(), saved), NO_CATALOG);
    expect(form).toMatchObject({ batteryId: "9", batteryModel: "Stored", batteryManufacturer: "SMf" });
  });

  it("should keep the snapshot identity under a cabinet-mode selection (case 8, J2)", () => {
    expect(hydrate(makeProject(makeSnapshot(), J5), NO_CATALOG)).toMatchObject(IDENTITY);
  });
});
