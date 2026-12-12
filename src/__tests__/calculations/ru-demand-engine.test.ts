/**
 * RU-slotting demand planner (EBATT-582 Sprint 2, spec §5 cases 1–10).
 * Fixture rows: PRD v2 §4.1 worked template + test variants
 * (fixtures/ru-slotting/components.json, reused by Sprints 4–5).
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import type { PowerComponentInput } from "@/lib/components/types";
import type { Redundancy, RuSlottingDemand } from "@/lib/calculations/shared/ru-slotting-types";
import fixture from "./fixtures/ru-slotting/components.json";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Engine = typeof import("@/lib/calculations/server/engine-ru-demand");
let E: Engine;
beforeAll(async () => {
  E = await import("@/lib/calculations/server/engine-ru-demand");
});

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const row = (id: string): PowerComponentInput => ROWS.find((r) => r.id === id) as PowerComponentInput;
/** Fixture with `patched` replacing the row of the same id. */
const withRow = (patched: PowerComponentInput): PowerComponentInput[] => ROWS.map((r) => (r.id === patched.id ? patched : r));

const MODULE = "eltek-flatpack2-48-2000-he";
const SHELF = "eltek-flatpack2-shelf-1u-4pos";
type Derived = NonNullable<RuSlottingDemand["derived"]>;
const derivedBlock = (rectificationKw: number, redundancy: Redundancy = "n+1", over: Partial<Derived> = {}): Derived => ({
  rectificationKw, voltageDc: 48, redundancy, moduleComponentId: MODULE, subrackComponentId: SHELF, ...over,
});
const g1 = (extra: RuSlottingDemand["explicit"] = []): RuSlottingDemand => ({
  explicit: [{ componentId: "generic-mccb-panel-2u-125a", quantity: 1 }, { componentId: "generic-meter-panel-1u", quantity: 1 }, ...extra],
  derived: derivedBlock(6),
});
const resolve = (d: Derived, mod = row(d.moduleComponentId), sub = row(d.subrackComponentId)): ReturnType<Engine["resolveDerivedDemand"]> =>
  E.resolveDerivedDemand(d, mod, sub);

describe("resolveDerivedDemand", () => {
  it("should size G1 (6 kW, n+1) to 3 + 1 modules in one 4-slot shelf", () => {
    expect(resolve(derivedBlock(6))).toMatchObject({
      modulesForLoad: 3, moduleCount: 4, subrackCount: 1, modulesFitted: [4], rectifierKwInstalled: 8,
    });
  });

  it("should size G2 (20 kW) and G3 (80 kW)", () => {
    expect(resolve(derivedBlock(20))).toMatchObject({
      modulesForLoad: 10, moduleCount: 11, subrackCount: 3, modulesFitted: [4, 4, 3], rectifierKwInstalled: 22,
    });
    expect(resolve(derivedBlock(80))).toMatchObject({ modulesForLoad: 40, moduleCount: 41, subrackCount: 11, rectifierKwInstalled: 82 });
  });

  it("should add 0 spare modules for n and 2 for n+2", () => {
    expect(resolve(derivedBlock(6, "n")).moduleCount).toBe(3);
    expect(resolve(derivedBlock(6, "n+2")).moduleCount).toBe(5);
  });

  it("should convert kW to W at 1 mW resolution before ceil (float guard)", () => {
    const at = (kw: number, powerW: number): number =>
      resolve(derivedBlock(kw, "n"), { ...row(MODULE), power_w: powerW }).modulesForLoad;
    expect(at(1.1, 1100)).toBe(1);
    // 4.03 × 1000 = 4030.0000000000005: without the guard this ceils to 2.
    expect(at(4.03, 4030)).toBe(1);
  });

  it("should report compat only for an accepted series at a matching voltage", () => {
    const vary = (over: Partial<Derived>): boolean => resolve(derivedBlock(6, "n+1", over)).compatible;
    expect(vary({})).toBe(true);
    expect(vary({ moduleComponentId: "test-other-series-48-2000" })).toBe(false);
    expect(vary({ moduleComponentId: "test-flatpack2-24-1000" })).toBe(false);
    expect(vary({ moduleComponentId: "test-flatpack2-24-1000", voltageDc: 24 })).toBe(false);
    expect(vary({ moduleComponentId: "test-flatpack2-24-1000", voltageDc: 24, subrackComponentId: "test-shelf-agnostic-1u-6pos" })).toBe(true);
  });
});

describe("planRuDemand", () => {
  it("should compute heat at demand and ignore the module's own heat_load_w", () => {
    expect(resolve(derivedBlock(6)).heatW).toBeCloseTo(237.006, 3);
    const plan = E.planRuDemand(g1(), ROWS);
    expect(plan.totalHeatW).toBeCloseTo(242.006, 3);
    expect(plan.totalWeightKg).toBeCloseTo(21.6, 3);
  });

  it("should list each missing input once per (id, field) and skip null depths", () => {
    expect(E.planRuDemand(g1(), ROWS).dataGaps).toEqual([]);
    const plan = E.planRuDemand(g1([{ componentId: "test-dist-gaps-1u", quantity: 2 }]), ROWS);
    expect(plan.totalWeightKg).toBeCloseTo(21.6, 3);
    expect(plan.dataGaps).toEqual(["weight_kg", "depth_mm", "heat_load_w"].map((field) => ({ componentId: "test-dist-gaps-1u", field })));
    expect(plan.depthsMm).toEqual([327, 350, 300, 250]);
    expect(E.planRuDemand(g1(), withRow({ ...row(MODULE), heat_load_w: null })).dataGaps).toEqual([]);
  });

  it("should report the worst review status over every used component", () => {
    expect(E.planRuDemand(g1(), ROWS).reviewStatus).toBe("unreviewed");
    expect(E.planRuDemand(g1([{ componentId: "test-dist-gaps-1u", quantity: 1 }]), ROWS).reviewStatus).toBe("unreviewed");
    expect(E.planRuDemand(g1([{ componentId: "test-changeover-1-5u", quantity: 1 }]), ROWS).reviewStatus).toBe("flagged");
  });

  it("should be byte-identical regardless of explicit order, with whole-RU heights", () => {
    const changeover = { componentId: "test-changeover-1-5u", quantity: 1 };
    const forward = g1([changeover]);
    const reversed: RuSlottingDemand = { ...forward, explicit: [...forward.explicit].reverse() };
    expect(JSON.stringify(E.planRuDemand(reversed, ROWS))).toBe(JSON.stringify(E.planRuDemand(forward, ROWS)));
    const unit = E.planRuDemand(forward, ROWS).units.find((u) => u.component.id === changeover.componentId);
    expect(unit?.ruHeight).toBe(2);
  });
});

describe("checkRuSlottingInputs", () => {
  const check = (demand: RuSlottingDemand, rows = ROWS): ReturnType<Engine["checkRuSlottingInputs"]> => E.checkRuSlottingInputs(demand, rows);

  it("should accept the G1 inputs and list unknown ids sorted", () => {
    expect(check(g1())).toBeNull();
    expect(check(g1([{ componentId: "zz-missing", quantity: 1 }, { componentId: "aa-missing", quantity: 1 }])))
      .toEqual({ code: "unknown_component", componentIds: ["aa-missing", "zz-missing"] });
  });

  it("should reject modules and sub-racks outside their derived roles", () => {
    expect(check(g1([{ componentId: SHELF, quantity: 1 }]))).toEqual({ code: "wrong_component_class", componentIds: [SHELF] });
    expect(check({ explicit: [], derived: derivedBlock(6, "n+1", { moduleComponentId: SHELF }) }))
      .toEqual({ code: "wrong_component_class", componentIds: [SHELF] });
  });

  it("should reject rows missing a value the formulas need", () => {
    const incomplete = (ids: string[]): object => ({ code: "component_incomplete", componentIds: ids });
    expect(check(g1([{ componentId: "test-bms-no-uheight", quantity: 1 }]))).toEqual(incomplete(["test-bms-no-uheight"]));
    expect(check(g1(), withRow({ ...row(MODULE), power_w: null }))).toEqual(incomplete([MODULE]));
    expect(check(g1(), withRow({ ...row(MODULE), efficiency_pct: 0 }))).toEqual(incomplete([MODULE]));
    expect(check(g1(), withRow({ ...row(SHELF), module_slots: null }))).toEqual(incomplete([SHELF]));
  });
});
