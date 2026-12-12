/**
 * EBATT-628 (UNIFIED) Sprint 4, cases 1-7: the sidebar's derived-mode model (studio-sidebar.ts) and the
 * session-only batteryOnlyMode that modeInputsKey never keys. Case numbers follow spec §5 Sprint 4.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { INITIAL_FORM, type FormState } from "../DesignFormPanel";
import { INITIAL_EQUIPMENT_FORM, batteryEnclosureOf, type EquipmentFormState } from "../equipment-mode";
import { modeInputsKey, type ModeKeyExtras } from "../mode-scene-cache";
import type { DesignMode } from "../rack-mode";
import { buildStudioSelection, studioSelectionFormFields } from "../studio-selection";
import {
  type BatteryLayout, type StudioGates, chargerPlaceholderShown, clearanceWarningProps, deriveDesignMode,
  renderedMode, studioChoicesOf, withEquipment,
} from "../studio-sidebar";

const OPEN: StudioGates = { modeControls: true, equipment: true, dcHeld: true };
/** A reopen carries no DC send. */
const REOPEN: StudioGates = { ...OPEN, dcHeld: false };
const X: ModeKeyExtras = { chargerEnvelope: null, dcSendSavedAt: null };
const MODES: DesignMode[] = ["cabinet", "rack", "dc", "equipment"];
/** Copied from studio-selection-racks.test.ts (EQ, BATTERY_FIELDS, BAT_EQ, IN_CABINET_FORM, CUSTOM_600). */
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
const IN_CABINET_FORM: FormState = { ...INITIAL_FORM, ...BATTERY_FIELDS, designMode: "equipment", equipment: BAT_EQ };
const CUSTOM_600 = {
  cabinetMode: "custom", customCabinetWidth: "600", customCabinetDepth: "600", customCabinetHeight: "1200",
  customWallThickness: "3", customCompartments: "1",
} as const;

const at = (designMode: FormState["designMode"], extra: Partial<FormState> = {}): FormState =>
  ({ ...INITIAL_FORM, ...extra, designMode });
const step = (f: FormState, on: boolean): FormState => ({ ...f, ...withEquipment(f, on) });

describe("EBATT-628 studio-sidebar derived-mode model", () => {
  it.each<[boolean, BatteryLayout, DesignMode]>([
    [true, "cabinet", "equipment"], [true, "rack", "equipment"], [true, "dc", "equipment"],
    [false, "cabinet", "cabinet"], [false, "rack", "rack"], [false, "dc", "dc"],
  ])("1. should derive designMode from equipment=%s, layout=%s", (equipment, layout, expected) => {
    expect(deriveDesignMode({ equipment, layout })).toBe(expected);
  });

  it.each<[string, FormState, StudioGates, DesignMode]>([
    ["stale equipment, gate shut", at("equipment"), { ...OPEN, equipment: false }, "cabinet"],
    ["dc with no payload", at("dc"), { ...OPEN, dcHeld: false }, "cabinet"],
    ["rack with mode controls off", at("rack"), { ...OPEN, modeControls: false }, "cabinet"],
    ["dc does not need the mode row", at("dc"), { ...OPEN, modeControls: false }, "dc"],
  ])("2. should keep the both-conditions rule: %s", (_name, form, gates, expected) => {
    expect(renderedMode(form, gates)).toBe(expected);
  });

  it.each(MODES)("3. should round-trip the gate-consistent mode %s", (m) => {
    expect(renderedMode(at(m), OPEN)).toBe(m);
    expect(deriveDesignMode(studioChoicesOf(at(m), OPEN))).toBe(m);
  });

  it("4. should return to the battery-only mode Equipment left, touching only the mode fields", () => {
    expect(step(step(at("cabinet"), true), false).designMode).toBe("cabinet");
    expect(step(step(at("rack"), true), false).designMode).toBe("rack");
    expect(step(step(at("dc"), true), false).designMode).toBe("cabinet");
    expect(step(step(at("dc", { batteryOnlyMode: "rack" }), true), false).designMode).toBe("rack");
    expect(withEquipment(at("equipment"), true)).toEqual({});
    expect(withEquipment(at("cabinet"), false)).toEqual({});
    for (const m of MODES) for (const on of [true, false]) for (const memo of [undefined, "rack" as const]) {
      const keys = Object.keys(withEquipment(at(m, { batteryOnlyMode: memo }), on));
      expect(keys.every((k) => k === "designMode" || k === "batteryOnlyMode")).toBe(true);
    }
  });

  it.each<[string, FormState]>([
    ["cabinet", at("cabinet", { ...CUSTOM_600, includeCharger: true })],
    ["rack", at("rack", { rackFrameId: "cab-sub-cd-rack-3t1r", seismicRequirement: "UBC Zone 2" })],
    ["equipment, no batteries", { ...IN_CABINET_FORM, equipment: EQ }],
    ["equipment, in this cabinet", IN_CABINET_FORM],
    ["equipment, separate enclosed cabinets", {
      ...IN_CABINET_FORM, ...CUSTOM_600, batteryCount: "16",
      equipment: { ...BAT_EQ, batteryEnclosure: "separate", enclosureCount: "3" },
    }],
    ["equipment, separate open racks", {
      ...IN_CABINET_FORM, equipment: { ...BAT_EQ, batteryEnclosure: "racks" },
      rackFrameId: "cab-sub-cd-rack-3t1r", seismicRequirement: "UBC Zone 2",
    }],
    ["DC", at("dc")],
  ])("5. should reopen the %s save to the same sidebar choices", (_name, saved) => {
    const sel = buildStudioSelection(saved, DEFAULT_CLEARANCES);
    expect(sel).not.toBeNull();
    const restored: FormState = {
      ...INITIAL_FORM,
      ...studioSelectionFormFields(JSON.parse(JSON.stringify(sel)), { enclosed: [], rackFrames: [] }),
    };
    if (saved.designMode === "dc") {
      expect(studioChoicesOf(restored, REOPEN)).toEqual({ equipment: false, layout: "cabinet" });
      return;
    }
    expect(deriveDesignMode(studioChoicesOf(restored, REOPEN))).toBe(saved.designMode);
    if (saved.designMode !== "equipment") return;
    expect(batteryEnclosureOf(restored.equipment)).toBe(batteryEnclosureOf(saved.equipment));
    expect(restored.equipment?.batteriesInCabinet ?? false).toBe(saved.equipment?.batteriesInCabinet ?? false);
  });

  it("6. should show CHG-1 only for rendered cabinet and keep includeCharger across the Equipment toggle", () => {
    for (const m of MODES) expect(chargerPlaceholderShown(at(m), OPEN)).toBe(m === "cabinet");
    expect(chargerPlaceholderShown(at("rack"), { ...OPEN, modeControls: false })).toBe(true);
    expect(modeInputsKey(at("equipment", { includeCharger: true }), "equipment", X))
      .toBe(modeInputsKey(at("equipment", { includeCharger: false }), "equipment", X));
    const c = at("cabinet", { includeCharger: true });
    const back = step(step(c, true), false);
    expect(back.includeCharger).toBe(true);
    expect(back.designMode).toBe("cabinet");
    expect(modeInputsKey(back, "cabinet", X)).toBe(modeInputsKey(c, "cabinet", X));
    for (const m of MODES) {
      const form = m === "equipment" ? { ...IN_CABINET_FORM, includeCharger: true } : at(m, { includeCharger: true });
      const sel = buildStudioSelection(form, DEFAULT_CLEARANCES);
      expect(sel).not.toBeNull();
      expect(sel?.includeCharger).toBe(true);
    }
  });

  it.each(MODES)("7. should never key batteryOnlyMode in mode %s", (m) => {
    for (const memo of ["rack", "cabinet"] as const) {
      expect(modeInputsKey({ ...IN_CABINET_FORM, batteryOnlyMode: memo }, m, X)).toBe(modeInputsKey(IN_CABINET_FORM, m, X));
    }
  });
});

const eqOf = (over: Partial<EquipmentFormState>): EquipmentFormState => ({ ...INITIAL_EQUIPMENT_FORM, ...over });
/** A stale equipment designMode with the equipment gate shut renders cabinet (renderedMode). */
const STALE_GATES: StudioGates = { ...OPEN, equipment: false, dcHeld: false };

describe("EBATT-826 clearanceWarningProps", () => {
  it("T1: equipment mode, in-cabinet, VRLA should warn and open the enclosure surface", () => {
    const form = at("equipment", {
      equipment: eqOf({ batteriesInCabinet: true, batteryChemistry: "VRLA" }),
    });
    expect(clearanceWarningProps(form, OPEN)).toEqual({ vrla: true, enclosure: true });
  });

  it.each(["VLA", "LiFePO4", ""] as const)(
    "T2: equipment mode with %s should keep the enclosure surface but not warn",
    (chemistry) => {
      const form = at("equipment", {
        equipment: eqOf({ batteriesInCabinet: true, batteryChemistry: chemistry }),
      });
      expect(clearanceWarningProps(form, OPEN)).toEqual({ vrla: false, enclosure: true });
    },
  );

  it("T3: equipment mode with batteriesInCabinet absent or false should close the enclosure surface", () => {
    for (const equipment of [
      eqOf({ batteryChemistry: "VRLA" }),
      eqOf({ batteriesInCabinet: false, batteryChemistry: "VRLA" }),
    ]) {
      expect(clearanceWarningProps(at("equipment", { equipment }), OPEN).enclosure).toBe(false);
    }
  });

  it.each(["separate", "racks"] as const)(
    "T4: equipment mode with batteryEnclosure %s should close the enclosure surface",
    (batteryEnclosure) => {
      const form = at("equipment", {
        equipment: eqOf({ batteriesInCabinet: true, batteryChemistry: "VRLA", batteryEnclosure }),
      });
      expect(clearanceWarningProps(form, OPEN).enclosure).toBe(false);
    },
  );

  it("T5: equipment mode reads only the equipment chemistry, never the carrier or the snapshot", () => {
    const form = at("equipment", {
      batteryChemistry: "VRLA",
      equipment: eqOf({ batteriesInCabinet: true }),
    });
    expect(clearanceWarningProps(form, OPEN, "VRLA").vrla).toBe(false);
  });

  it("T6: cabinet mode warns; rack and DC modes open no enclosure surface", () => {
    expect(clearanceWarningProps(at("cabinet", { batteryChemistry: "VRLA" }), OPEN))
      .toEqual({ vrla: true, enclosure: true });
    expect(clearanceWarningProps(at("rack", { batteryChemistry: "VRLA" }), OPEN).enclosure).toBe(false);
    expect(clearanceWarningProps(at("dc", { batteryChemistry: "VRLA" }), OPEN).enclosure).toBe(false);
  });

  it("T7: cabinet mode falls back to the hydrated chemistry", () => {
    expect(clearanceWarningProps(at("cabinet"), OPEN, "VRLA").vrla).toBe(true);
    expect(clearanceWarningProps(at("cabinet"), OPEN, null).vrla).toBe(false);
  });

  it("T8: a stale equipment designMode with the gate shut renders cabinet and reads the carrier", () => {
    const form = at("equipment", {
      batteryChemistry: "VRLA",
      equipment: eqOf({ batteriesInCabinet: true, batteryChemistry: "VLA" }),
    });
    expect(clearanceWarningProps(form, STALE_GATES)).toEqual({ vrla: true, enclosure: true });
  });
});
