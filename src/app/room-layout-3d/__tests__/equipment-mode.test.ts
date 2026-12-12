/** EBATT-593 Sprint 2: equipment-mode.ts core (spec §5 Sprint 2, cases 1–9) on the P2 hermetic
 *  fixture. Case 2 checks the client compat rule against the engine's, so server-only is mocked.
 *  EBATT-603 Sprint 3 adds T11–T19 (shelf-count/provision tie-break, controller resolution). */
import { beforeAll, describe, expect, it, vi } from "vitest";

import fixture from "@/__tests__/calculations/fixtures/ru-slotting/components.json";
import { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import { ruSlottingBodySchema } from "@/lib/calculations/shared/ru-slotting-schemas";
import type { PowerComponentInput } from "@/lib/components/types";
import { studioSelectionSchema } from "@/lib/project-context/schemas";
import { INITIAL_FORM } from "../DesignFormPanel";
import {
  EQUIPMENT_KW_ERROR, EQUIPMENT_PANEL_QTY_ERROR, EQUIPMENT_PROFILE_ERROR, EQUIPMENT_ROOM_DIMS_ERROR,
  INITIAL_EQUIPMENT_FORM, compatibleSubracks, controllerFor, derivedModuleCount, isSubrackCompatible,
  modulesForVoltage, noModuleMessage, noSubrackMessage, resolveEquipmentComponents, validateEquipmentDesignForm,
  type EquipmentFormSource, type EquipmentFormState,
} from "../equipment-mode";
import { buildStudioSelection } from "../studio-selection";

vi.mock("server-only", () => ({}));
let resolveDerivedDemand: typeof import("@/lib/calculations/server/engine-ru-demand").resolveDerivedDemand;
beforeAll(async () => {
  ({ resolveDerivedDemand } = await import("@/lib/calculations/server/engine-ru-demand"));
});

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const row = (id: string): PowerComponentInput => ROWS.find((r) => r.id === id) as PowerComponentInput;
const ids = (rows: PowerComponentInput[]): string[] => rows.map((r) => r.id);
const FP2_48 = "eltek-flatpack2-48-2000-he";
const FLATPACK_S = "test-other-series-48-2000";
const SHELF_6 = "test-shelf-agnostic-1u-6pos";
const SHELF_4 = "eltek-flatpack2-shelf-1u-4pos";
const baseSource = (equipment: EquipmentFormState = INITIAL_EQUIPMENT_FORM): EquipmentFormSource =>
  ({ roomLength: "8", roomWidth: "6", roomHeight: "3", equipment });
const withEq = (over: Partial<EquipmentFormState>): EquipmentFormSource => baseSource({ ...INITIAL_EQUIPMENT_FORM, ...over });
const errorOf = (form: EquipmentFormSource): string | null => {
  const v = validateEquipmentDesignForm(form, ROWS);
  return v.ok ? null : v.error;
};

describe("equipment-mode core", () => {
  it("should list rectifier modules rated for exactly the DC voltage, in id byte order", () => {
    expect(ids(modulesForVoltage(ROWS, 48))).toEqual([FP2_48, FLATPACK_S]);
    expect(ids(modulesForVoltage(ROWS, 24))).toEqual(["test-flatpack2-24-1000"]);
    expect(modulesForVoltage(ROWS, 110)).toEqual([]);
  });

  it("should agree with the engine's compatible rule for every module/sub-rack pair", () => {
    const modules = ROWS.filter((r) => r.component_type === "rectifier_module");
    const subracks = ROWS.filter((r) => r.component_type === "subrack");
    const seen = new Set<boolean>();
    for (const m of modules) for (const s of subracks) {
      const v = m.voltage_dc as number;
      const derived = { rectificationKw: 1, voltageDc: v, redundancy: "n" as const, moduleComponentId: m.id, subrackComponentId: s.id };
      const client = isSubrackCompatible(s, m, v);
      expect(client, `${m.id} × ${s.id}`).toBe(resolveDerivedDemand(derived, m, s).compatible);
      seen.add(client);
    }
    expect(modules.length * subracks.length).toBe(6);
    expect(seen).toEqual(new Set([true, false])); // not vacuous
  });

  it("should rank compatible sub-racks by most slots first and exclude other series", () => {
    expect(ids(compatibleSubracks(ROWS, row(FP2_48), 48))).toEqual([SHELF_6, SHELF_4]);
    expect(compatibleSubracks(ROWS, row(FLATPACK_S), 48)).toEqual([]);
  });

  it("should fall back to the first voltage-matched module and the auto-picked sub-rack", () => {
    const pick = (over: Partial<EquipmentFormState>): [string | undefined, string | undefined] => {
      const r = resolveEquipmentComponents(ROWS, { ...INITIAL_EQUIPMENT_FORM, ...over });
      return [r.module?.id, r.subrack?.id];
    };
    expect(pick({ moduleComponentId: "" })).toEqual([FP2_48, SHELF_6]);
    expect(pick({ moduleComponentId: "test-flatpack2-24-1000" })).toEqual([FP2_48, SHELF_6]);
    expect(pick({ voltageDc: "24", subrackComponentId: SHELF_4 })).toEqual(["test-flatpack2-24-1000", SHELF_6]);
    expect(pick({ subrackComponentId: SHELF_4 })).toEqual([FP2_48, SHELF_4]);
  });

  it("should build a schema-valid P2 body from the defaults and checked panels", () => {
    const panelQuantities = { "generic-meter-panel-1u": "1", "generic-mccb-panel-2u-125a": "2", "test-dist-gaps-1u": "0" };
    const v = validateEquipmentDesignForm(withEq({ panelQuantities }), ROWS);
    if (!v.ok) throw new Error(v.error);
    const { body, components } = v.inputs;
    expect(body.profileIds).toEqual(["wall-12u-600"]);
    expect(body.demand.explicit).toEqual([
      { componentId: "generic-mccb-panel-2u-125a", quantity: 2 },
      { componentId: "generic-meter-panel-1u", quantity: 1 },
    ]);
    expect(body.demand.derived?.subrackComponentId).toBe(SHELF_6);
    expect(body).not.toHaveProperty("rules");
    expect(ruSlottingBodySchema.safeParse(body).success).toBe(true);
    expect(ids(components)).toEqual([FP2_48, SHELF_6, "generic-mccb-panel-2u-125a", "generic-meter-panel-1u"]);
  });

  it("should send a non-auto template preference as rules.templateIds", () => {
    const v = validateEquipmentDesignForm(withEq({ templatePreference: "compact-wall" }), ROWS);
    expect(v.ok && v.inputs.body.rules).toEqual({ templateIds: ["compact-wall"] });
  });

  it("should return the byte-exact error strings", () => {
    expect(errorOf({ ...baseSource(), roomLength: "0" })).toBe(EQUIPMENT_ROOM_DIMS_ERROR);
    expect(errorOf(withEq({ profileId: "x" }))).toBe(EQUIPMENT_PROFILE_ERROR);
    for (const kw of ["", "0", "201"]) expect(errorOf(withEq({ rectificationKw: kw }))).toBe(EQUIPMENT_KW_ERROR);
    for (const q of ["1.5", "11"]) {
      expect(errorOf(withEq({ panelQuantities: { "generic-meter-panel-1u": q } }))).toBe(EQUIPMENT_PANEL_QTY_ERROR);
    }
    expect(errorOf(withEq({ voltageDc: "110" }))).toBe(noModuleMessage(110));
    expect(noModuleMessage(110)).toBe("No rectifier module in the catalogue for 110 V DC");
    expect(errorOf(withEq({ moduleComponentId: FLATPACK_S }))).toBe(noSubrackMessage(row(FLATPACK_S), 48));
    expect(noSubrackMessage(row(FLATPACK_S), 48)).toBe(`No sub-rack in the catalogue accepts ${FLATPACK_S} at 48 V DC`);
  });

  it("should validate with INITIAL_EQUIPMENT_FORM when form.equipment is absent", () => {
    const absent = validateEquipmentDesignForm({ roomLength: "8", roomWidth: "6", roomHeight: "3" }, ROWS);
    expect(absent.ok).toBe(true);
    expect(absent).toEqual(validateEquipmentDesignForm(baseSource(), ROWS));
  });

  it("should accept and persist designMode equipment in the studio selection", () => {
    const sel = buildStudioSelection({ ...INITIAL_FORM, designMode: "equipment" }, DEFAULT_CLEARANCES);
    expect(sel?.designMode).toBe("equipment");
    expect(studioSelectionSchema.safeParse(sel).success).toBe(true);
  });
});

// EBATT-603 demo rows: fixture rows with overrides mirroring the 0080 seed and 0083 provisions.
// The fixture shelves accept Flatpack2 only, so they never compete with these Flatpack S shelves.
const make = (base: string, over: Partial<PowerComponentInput>): PowerComponentInput => ({ ...row(base), ...over });
const flatpackS = (id: string, power_w: number): PowerComponentInput =>
  make(FP2_48, { id, model_number: id, series: "Flatpack S", voltage_dc: 48, power_w });
const shelf = (id: string, module_slots: number, provision: "integrated" | "slot" | "external", voltage_dc: number | null): PowerComponentInput =>
  make(SHELF_6, { id, model_number: id, series: "Flatpack S", module_slots, u_height: 1, voltage_dc,
    accepts_module_series: ["Flatpack S"], controller_provision: provision });
const controller = (id: string, model_number: string): PowerComponentInput =>
  make(SHELF_6, { id, model_number, component_type: "controller", series: null, module_slots: null, u_height: null,
    accepts_module_series: null });
const MOD_1800 = flatpackS("eltek-flatpack-s-48-1800-he", 1800);
const MOD_1000 = flatpackS("eltek-flatpack-s-48-1000-he", 1000);
const C5R = shelf("eltek-flatpack-s-shelf-1u-19in-5pos-ctrl", 5, "slot", null);
const R6 = shelf("eltek-flatpack-s-shelf-1u-19in-6pos", 6, "external", null);
const CTOS0201 = shelf("eltek-flatpack-s-system-1u-19in-2pos", 2, "integrated", 48);
const CTOS0301 = shelf("eltek-flatpack-s-system-1u-19in-3pos", 3, "integrated", 48);
const SP_S = controller("eltek-smartpack-s", "242100.410");
const SP_PM = controller("eltek-smartpack-s-panelmount", "242100.415");
const DEMO_SHELVES = [C5R, R6, CTOS0201, CTOS0301];
const demoRows = [...ROWS, MOD_1800, MOD_1000, ...DEMO_SHELVES, SP_S, SP_PM];

describe("EBATT-603 controller tie-break and resolution", () => {
  it("T11: should mirror the engine's moduleCount for every fixture module, kW and redundancy", () => {
    const modules = ROWS.filter((r) => r.component_type === "rectifier_module");
    const counts = new Set<number>();
    for (const m of modules) for (const kW of [0.5, 4.03, 6, 12.5, 30]) for (const r of ["n", "n+1", "n+2"] as const) {
      const derived = { rectificationKw: kW, voltageDc: m.voltage_dc as number, redundancy: r, moduleComponentId: m.id, subrackComponentId: SHELF_6 };
      const engine = resolveDerivedDemand(derived, m, row(SHELF_6)).moduleCount;
      expect(derivedModuleCount(m, kW, r), `${m.id} ${kW} kW ${r}`).toBe(engine);
      counts.add(engine);
    }
    expect(modules.length).toBe(3);
    expect(counts.size).toBeGreaterThanOrEqual(3); // not vacuous
  });

  it("T12: should return null when kW is not positive or the module has no power_w", () => {
    for (const kW of [0, -1, NaN]) expect(derivedModuleCount(MOD_1800, kW, "n+1")).toBeNull();
    expect(derivedModuleCount({ ...MOD_1800, power_w: null }, 6, "n+1")).toBeNull();
  });

  it("T13: should rank the C+5R shelf first at 5 and 7 modules (equal shelves, provision breaks the tie)", () => {
    const rows = [MOD_1800, ...DEMO_SHELVES];
    for (const n of [5, 7]) {
      expect(ids(compatibleSubracks(rows, MOD_1800, 48, n)), `${n} modules`).toEqual([C5R.id, R6.id, CTOS0301.id, CTOS0201.id]);
    }
  });

  it("T14: should rank fewest shelves before provision at 12 modules", () => {
    expect(ids(compatibleSubracks([MOD_1800, ...DEMO_SHELVES], MOD_1800, 48, 12)))
      .toEqual([R6.id, C5R.id, CTOS0301.id, CTOS0201.id]);
  });

  it("T15: should rank an unknown provision with external, then by most slots", () => {
    const copy: PowerComponentInput = { ...C5R, id: "test-c5r-copy-no-provision" };
    delete copy.controller_provision;
    expect(ids(compatibleSubracks([MOD_1800, R6, copy], MOD_1800, 48, 5))).toEqual([R6.id, copy.id]);
  });

  it("T16: should order by provision then most slots when moduleCount is null", () => {
    expect(ids(compatibleSubracks([MOD_1800, ...DEMO_SHELVES], MOD_1800, 48)))
      .toEqual([C5R.id, CTOS0301.id, CTOS0201.id, R6.id]);
    expect(ids(compatibleSubracks(ROWS, row(FP2_48), 48, null))).toEqual([SHELF_6, SHELF_4]);
  });

  it("T17: should auto-pick the C+5R shelf for the 6 kW n+1 demo with either 48 V Flatpack S module", () => {
    for (const m of [MOD_1800, MOD_1000]) {
      const r = resolveEquipmentComponents(demoRows, { ...INITIAL_EQUIPMENT_FORM, moduleComponentId: m.id });
      expect(r.subrack?.id, m.id).toBe(C5R.id);
    }
  });

  it("T18: should resolve a shelf's controller only by provision and the controller class", () => {
    const rows = [...DEMO_SHELVES, SP_S, SP_PM];
    expect(controllerFor(rows, C5R)).toBe(SP_S);
    expect(controllerFor(rows, R6)).toBe(SP_PM);
    expect(controllerFor(rows, CTOS0301)).toBeNull();
    expect(controllerFor(rows, row(SHELF_6))).toBeNull();
    expect(controllerFor([C5R, SP_PM], C5R)).toBeNull();
    expect(controllerFor([C5R, { ...SP_S, component_type: "dc_distribution" }], C5R)).toBeNull();
  });

  it("T19: should add the controller to the lookup set but never to the POST body", () => {
    const v = validateEquipmentDesignForm(baseSource({ ...INITIAL_EQUIPMENT_FORM, moduleComponentId: MOD_1800.id }), demoRows);
    if (!v.ok) throw new Error(v.error);
    expect(ids(v.inputs.components)).toEqual([MOD_1800.id, C5R.id, SP_S.id]);
    expect(JSON.stringify(v.inputs.body).toLowerCase()).not.toContain("smartpack");
    expect(v.inputs.body.demand.derived?.subrackComponentId).toBe(C5R.id);
  });
});
