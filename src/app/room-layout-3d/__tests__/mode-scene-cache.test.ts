/**
 * EBATT-605 Sprint 1 — mode-scene-cache.ts pure core (spec §5 Sprint 1, tests 1–9).
 * Node environment: BASE_FORM is a local FormState literal (INITIAL_FORM's values),
 * so this file never loads the "use client" DesignFormPanel (plan deviation D-2).
 * EBATT-621 (#1544): tests 10–13, the equipment key with "Batteries in this cabinet" ticked.
 */
import { describe, expect, it } from "vitest";

import { EMPTY_OVERRIDES, type PlacementOverrides } from "@/lib/3d/placement-overrides";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ChargerEnvelope } from "../charger-envelope";
import type { FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, inCabinetBatteryInputs } from "../equipment-mode";
import {
  modeInputsKey, planModeSwitch, stashModeSlot, type ModeKeyExtras, type ModeSceneCache, type ModeSceneEntry,
  type ModeSwitchPlan,
} from "../mode-scene-cache";
import type { DesignMode } from "../rack-mode";

const BASE_FORM: FormState = {
  roomLength: "5", roomWidth: "4", roomHeight: "3", cabinetId: "", batteryWidth: "137", batteryDepth: "228",
  batteryHeight: "213", batteryCount: "8", terminalClearance: "180", batteryNominalVoltage: "2", batteryWeightKg: "",
  cabinetMode: "library", customCabinetWidth: "800", customCabinetDepth: "600", customCabinetHeight: "2000",
  customWallThickness: "3", customCompartments: "1", clearancePreset: "utility_standard", sectorPreset: "balanced",
  designMode: "cabinet", rackFrameId: "", seismicRequirement: "", includeCharger: false,
  rearClearance: "25", sideClearance: "25", betweenBlocks: "10", shelfThickness: "10",
};
const EQ_FORM: FormState = { ...BASE_FORM, designMode: "equipment", equipment: INITIAL_EQUIPMENT_FORM };
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const ENVELOPE: ChargerEnvelope = {
  systemId: 7, genericSystemId: "gen-7", heightMm: 1800, widthMm: 600, depthMm: 500, description: "Enclosure",
  vendorDescription: "Vendor system", reviewStatus: "unreviewed", dataVintage: "", estimatedLandedCost: null, landedCostCurrency: null,
  pick: { slot: "cheapest", chosen: false },
};
const O_A: PlacementOverrides = { "rack-0": { x: 1, y: 1 } };
const O_B: PlacementOverrides = { "rack-1": { x: 2, y: 1 } };

const entry = (inputsKey: string): ModeSceneEntry => ({
  result: {} as unknown as LayoutOptimizationResult, sceneData: {} as unknown as SceneData, selectedIndex: 0,
  inputsKey, rebridge: { rack: null, rackConfigs: null, rackConfigIndex: 0, dc: null, equipment: null },
});
const key = (form: FormState, mode: DesignMode, extras: ModeKeyExtras = X): string => modeInputsKey(form, mode, extras);
const formFor = (mode: DesignMode): FormState => (mode === "equipment" ? EQ_FORM : { ...BASE_FORM, designMode: mode });
const EQ_EDIT = { ...INITIAL_EQUIPMENT_FORM, rectificationKw: "9" };

describe("modeInputsKey", () => {
  it("should never key designMode (test 1)", () => {
    expect(key({ ...EQ_FORM, designMode: "cabinet" }, "equipment")).toBe(key(EQ_FORM, "equipment"));
  });

  it.each<[DesignMode, Partial<FormState>]>([
    ["cabinet", { batteryCount: "9" }], ["cabinet", { cabinetId: "cab-x" }], ["cabinet", { includeCharger: true }],
    ["cabinet", { rearClearance: "50" }], ["cabinet", { roomLength: "6" }],
    ["rack", { batteryWeightKg: "30" }], ["rack", { rackFrameId: "frame-1" }],
    ["rack", { seismicRequirement: "UBC Zone 1" }], ["rack", { batteryCount: "9" }],
    ["dc", { roomWidth: "5" }], ["dc", { sectorPreset: "telecom" }], ["dc", { sideClearance: "50" }],
    ["equipment", { roomHeight: "4" }], ["equipment", { sectorPreset: "telecom" }], ["equipment", { equipment: EQ_EDIT }],
    ["equipment", { equipment: { ...INITIAL_EQUIPMENT_FORM, panelQuantities: { "panel-a": "1" } } }],
  ])("should change the %s key when a field its path reads changes: %j (test 2)", (mode, edit) => {
    expect(key({ ...formFor(mode), ...edit }, mode)).not.toBe(key(formFor(mode), mode));
  });

  it.each<[DesignMode, Partial<FormState>]>([
    ["cabinet", { equipment: EQ_EDIT }], ["cabinet", { rackFrameId: "frame-1" }],
    ["rack", { cabinetId: "cab-x" }], ["rack", { includeCharger: true }], ["rack", { equipment: EQ_EDIT }],
    ["dc", { batteryCount: "9" }], ["dc", { cabinetId: "cab-x" }], ["dc", { equipment: EQ_EDIT }],
    ["equipment", { batteryCount: "9" }], ["equipment", { cabinetId: "cab-x" }],
    ["equipment", { rearClearance: "50" }], ["equipment", { rackFrameId: "frame-1" }],
  ])("should keep the %s key when an ignored field changes: %j (test 3)", (mode, edit) => {
    expect(key({ ...formFor(mode), ...edit }, mode)).toBe(key(formFor(mode), mode));
  });

  it("should key absent equipment as INITIAL_EQUIPMENT_FORM and ignore key insertion order (test 4)", () => {
    expect(key({ ...EQ_FORM, equipment: undefined }, "equipment")).toBe(key(EQ_FORM, "equipment"));
    const ab = { ...EQ_FORM, equipment: { ...INITIAL_EQUIPMENT_FORM, panelQuantities: { a: "1", b: "2" } } };
    const ba = { ...EQ_FORM, equipment: { ...INITIAL_EQUIPMENT_FORM, panelQuantities: { b: "2", a: "1" } } };
    expect(key(ab, "equipment")).toBe(key(ba, "equipment"));
  });

  it("should key chargerEnvelope for cabinet only and dcSendSavedAt for dc only (test 5)", () => {
    const withEnv: ModeKeyExtras = { chargerEnvelope: ENVELOPE, dcSendSavedAt: null };
    const withSaved: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: 1_700_000_000_000 };
    const changes = (mode: DesignMode, extras: ModeKeyExtras): boolean =>
      key(formFor(mode), mode, extras) !== key(formFor(mode), mode);
    expect([changes("cabinet", withEnv), changes("cabinet", withSaved)]).toEqual([true, false]);
    expect([changes("dc", withSaved), changes("dc", withEnv)]).toEqual([true, false]);
    for (const mode of ["rack", "equipment"] as const) {
      expect([changes(mode, withEnv), changes(mode, withSaved)]).toEqual([false, false]);
    }
  });

  it("should never key aisleWidth in any mode (Sprint 2 case 10)", () => {
    for (const mode of ["cabinet", "rack", "dc", "equipment"] as const) {
      const base = formFor(mode);
      expect(key({ ...base, aisleWidth: "300" }, mode)).toBe(key(base, mode));
      expect(key({ ...base, aisleWidth: "" }, mode)).toBe(key({ ...base, aisleWidth: "300" }, mode));
    }
  });
});

describe("planModeSwitch", () => {
  const K = key(EQ_FORM, "equipment");

  it("should restore the stashed entry when its key matches (test 6)", () => {
    const e = entry(K);
    const plan = planModeSwitch({ equipment: { scene: e } }, "equipment", K, false);
    expect(plan.kind === "restore" ? plan.entry : null).toBe(e); // fails unless kind is "restore"
  });

  it("should clear on a mismatched key, an empty cache, and a slot with overrides only (test 7)", () => {
    const caches: ModeSceneCache[] = [{ equipment: { scene: entry("other") } }, {}, { equipment: { overrides: O_A } }];
    expect(caches.map((c) => planModeSwitch(c, "equipment", K, false).kind)).toEqual(["clear", "clear", "clear"]);
  });

  it("should hand over next's own overrides only when the live set was owned (test 8)", () => {
    const restoring: ModeSceneCache = { equipment: { scene: entry(K), overrides: O_A } };
    expect(planModeSwitch(restoring, "equipment", K, true).overrides).toBe(O_A);
    expect(planModeSwitch({ equipment: { overrides: O_A } }, "equipment", K, true).overrides).toBe(O_A);
    expect(planModeSwitch({ equipment: { scene: entry(K) } }, "equipment", K, true).overrides).toBe(EMPTY_OVERRIDES);
    expect(planModeSwitch({}, "equipment", K, true).overrides).toBe(EMPTY_OVERRIDES);
    expect(planModeSwitch(restoring, "equipment", K, false)).toMatchObject({ kind: "restore", overrides: null });
    expect(planModeSwitch(restoring, "equipment", "other", false)).toMatchObject({ kind: "clear", overrides: null });
  });
});

describe("stashModeSlot (test 9)", () => {
  it("should change only the named slot, keep null parts and return the same cache when both are null", () => {
    const cab = entry("cab");
    const cache: ModeSceneCache = { equipment: { scene: entry("eq"), overrides: O_A }, cabinet: { scene: cab } };
    const next = stashModeSlot(cache, "cabinet", { scene: null, overrides: O_B });
    expect(next.equipment).toBe(cache.equipment);
    expect(next.cabinet?.scene).toBe(cab);
    expect(next.cabinet?.overrides).toBe(O_B);
    const replaced = stashModeSlot(next, "equipment", { scene: entry("eq2"), overrides: null });
    expect(replaced.equipment?.overrides).toBe(O_A);
    expect(replaced.equipment?.scene?.inputsKey).toBe("eq2");
    expect(replaced.cabinet).toBe(next.cabinet);
    expect(stashModeSlot(cache, "rack", { scene: null, overrides: null })).toBe(cache);
  });
});

/** EBATT-621 (#1544): EQ_FORM with "Batteries in this cabinet" ticked; BASE_FORM's battery inputs are valid. */
const TICKED: FormState = { ...EQ_FORM, equipment: { ...INITIAL_EQUIPMENT_FORM, batteriesInCabinet: true } };
/** One edit per BATTERY and CLEARANCES field of mode-scene-cache.ts, each away from BASE_FORM's value. */
const IN_CABINET_EDITS: [keyof FormState, string][] = [
  ["batteryWidth", "173"], ["batteryDepth", "330"], ["batteryHeight", "220"], ["batteryCount", "4"],
  ["batteryNominalVoltage", "12"], ["batteryWeightKg", "30"], ["clearancePreset", "data_centre"],
  ["terminalClearance", "300"], ["rearClearance", "50"], ["sideClearance", "50"], ["betweenBlocks", "15"],
  ["shelfThickness", "12"],
];
/** `from`'s design cached, `edit` made in cabinet mode, then the switch back into equipment (never fetches). */
const backAfter = (from: FormState, edit: Partial<FormState>): ModeSwitchPlan["kind"] => {
  const cache = stashModeSlot({}, "equipment", { scene: entry(key(from, "equipment")), overrides: null });
  const edited: FormState = { ...from, designMode: "cabinet", ...edit };
  return planModeSwitch(cache, "equipment", key({ ...edited, designMode: "equipment" }, "equipment"), false).kind;
};

describe("EBATT-621 equipment key with batteries in the cabinet (#1544)", () => {
  it.each(IN_CABINET_EDITS)("should clear a ticked equipment design after a %s edit in cabinet mode (test 10)", (field, value) => {
    expect(backAfter(TICKED, { [field]: value } as Partial<FormState>)).toBe("clear");
  });

  it.each(IN_CABINET_EDITS)("should restore an unticked equipment design after a %s edit in cabinet mode (test 11)", (field, value) => {
    expect(backAfter(EQ_FORM, { [field]: value } as Partial<FormState>)).toBe("restore");
  });

  it.each<Partial<FormState>>([
    {}, { cabinetId: "cab-x" }, { customCompartments: "4" }, { includeCharger: true }, { rackFrameId: "frame-1" },
    { seismicRequirement: "UBC Zone 1" },
  ])("should restore a ticked equipment design after an edit the equipment path never reads: %j (test 12)", (edit) => {
    expect(backAfter(TICKED, edit)).toBe("restore");
  });

  it("should key the battery and clearance fields exactly when inCabinetBatteryInputs is non-null (test 13)", () => {
    const forms: FormState[] = [
      TICKED, EQ_FORM, { ...EQ_FORM, equipment: undefined },
      { ...EQ_FORM, equipment: { ...INITIAL_EQUIPMENT_FORM, batteriesInCabinet: false } }, { ...TICKED, batteryWidth: "0" },
    ];
    const keyed = (f: FormState): boolean =>
      key({ ...f, batteryCount: "5", rearClearance: "60" }, "equipment") !== key(f, "equipment");
    expect(forms.map(keyed)).toEqual(forms.map((f) => inCabinetBatteryInputs(f) !== null));
    expect(forms.map(keyed)).toEqual([true, false, false, false, true]);
    expect(key(TICKED, "equipment")).not.toBe(key(EQ_FORM, "equipment"));
  });
});
