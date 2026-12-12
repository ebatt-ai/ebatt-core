/**
 * RU-slotting layout engine (EBATT-582 Sprint 3, spec §5 cases 1–12).
 * Plans come from the Sprint 2 demand engine over the shared fixture
 * (fixtures/ru-slotting/components.json), never hand-built, except case 12.
 */
import { describe, it, expect, vi, beforeAll } from "vitest";
import type { PowerComponentInput } from "@/lib/components/types";
import type {
  EquipmentRackProfile, RuSlottingDemand, RuSlottingInput, RuSlottingRules,
} from "@/lib/calculations/shared/ru-slotting-types";
import { EQUIPMENT_RACK_PROFILES, rackSlotCentreM } from "@/lib/calculations/shared/equipment-rack-profiles";
import fixture from "./fixtures/ru-slotting/components.json";

// Mock server-only (Next.js build guard — no-op in tests)
vi.mock("server-only", () => ({}));

type Demand = typeof import("@/lib/calculations/server/engine-ru-demand");
type Slotting = typeof import("@/lib/calculations/server/engine-ru-slotting");
let D: Demand;
let S: Slotting;
beforeAll(async () => {
  D = await import("@/lib/calculations/server/engine-ru-demand");
  S = await import("@/lib/calculations/server/engine-ru-slotting");
});

// JSON widens literal unions (component_type, review_status): cast once here.
const ROWS = fixture as unknown as PowerComponentInput[];
const row = (id: string): PowerComponentInput => ROWS.find((r) => r.id === id) as PowerComponentInput;
/** Fixture with `patched` replacing the row of the same id. */
const withRow = (patched: PowerComponentInput): PowerComponentInput[] => ROWS.map((r) => (r.id === patched.id ? patched : r));
const P = (id: string): EquipmentRackProfile => EQUIPMENT_RACK_PROFILES.find((p) => p.id === id) as EquipmentRackProfile;

const MCCB = "generic-mccb-panel-2u-125a";
const METER = "generic-meter-panel-1u";
const SHELF = "eltek-flatpack2-shelf-1u-4pos";
const CHANGEOVER = "test-changeover-1-5u";
const CHANGEOVER_400: PowerComponentInput = { ...row(CHANGEOVER), depth_mm: 400 };
const WALL = "wall-12u-600";
const FLOOR = "floor-24u-600";

const demand = (kw: number, explicit: string[] = [MCCB, METER], over: { moduleComponentId?: string } = {}): RuSlottingDemand => ({
  explicit: explicit.map((componentId) => ({ componentId, quantity: 1 })),
  derived: { rectificationKw: kw, voltageDc: 48, redundancy: "n+1", moduleComponentId: "eltek-flatpack2-48-2000-he", subrackComponentId: SHELF, ...over },
});
const G1 = (extra: string[] = []): RuSlottingDemand => demand(6, [MCCB, METER, ...extra]);
const G2 = (extra: string[] = []): RuSlottingDemand => demand(20, [MCCB, METER, ...extra]);

const input = (d: RuSlottingDemand, profileIds: string[], components = ROWS, rules?: RuSlottingRules): RuSlottingInput => ({
  profiles: profileIds.map(P), components, demand: d, ...(rules ? { rules } : {}),
});
const run = (...args: Parameters<typeof input>): ReturnType<Slotting["enumerateRuLayouts"]> => {
  const inp = input(...args);
  return S.enumerateRuLayouts(inp, D.planRuDemand(inp.demand, inp.components));
};
type Placed = ReturnType<Slotting["placeRuUnits"]>;
/** Compact "id@startRu[:modulesFitted]" view of a layout, top-down. */
const slotsOf = (placed: Placed): string[] =>
  (placed ?? []).map(({ slot }) => `${slot.componentId}@${slot.startRu}${slot.modulesFitted !== undefined ? `:${slot.modulesFitted}` : ""}`);
const byTemplate = (r: ReturnType<Slotting["enumerateRuLayouts"]>): Record<string, string[]> =>
  Object.fromEntries(r.feasible.map((l) => [l.templateId, slotsOf(l.placed)]));

describe("enumerateRuLayouts placements", () => {
  it("should place G1 on wall-12u-600 in every template (case 1)", () => {
    const r = run(G1(), [WALL]);
    expect(r.stats).toEqual({ evaluated: 3, feasible: 3, pruned: {} });
    expect(byTemplate(r)).toEqual({
      "telecom-standard": [`${METER}@12`, `${MCCB}@10`, `${SHELF}@9:4`],
      "substation-eye-level-meter": [`${MCCB}@11`, `${SHELF}@10:4`, `${METER}@7`],
      "compact-wall": [`${SHELF}@12:4`, `${MCCB}@10`, `${METER}@9`],
    });
  });

  it("should emit RackSlot keys in golden order, modulesFitted only on sub-racks (case 1)", () => {
    const slots = run(G1(), [WALL]).feasible[0].placed.map((p) => p.slot);
    const base = ["startRu", "ruHeight", "componentId", "componentType", "label", "quantity"];
    expect(Object.keys(slots.find((s) => s.componentId === SHELF) as object)).toEqual([...base, "modulesFitted"]);
    expect(Object.keys(slots.find((s) => s.componentId === METER) as object)).toEqual(base);
    expect(slots.find((s) => s.componentId === METER)).toMatchObject({ label: row(METER).name, quantity: 1, componentType: "meter_panel" });
  });

  it("should place G2 telecom-standard on floor-24u-600 with sub-racks top-down (case 2)", () => {
    const r = run(G2(), [FLOOR], ROWS, { templateIds: ["telecom-standard"] });
    expect(slotsOf(r.feasible[0].placed)).toEqual([
      `${METER}@24`, `${MCCB}@22`, `${SHELF}@21:4`, `${SHELF}@20:4`, `${SHELF}@19:3`,
    ]);
  });

  it("should sort slots by startRu desc and give the 1.5 U changeover 2 RU (case 3)", () => {
    const r = run(G1([CHANGEOVER]), [WALL], withRow(CHANGEOVER_400));
    expect(r.feasible.length).toBe(2);
    for (const { placed } of r.feasible) {
      const starts = placed.map((p) => p.slot.startRu);
      expect(starts).toEqual([...starts].sort((a, b) => b - a));
      expect(placed.find((p) => p.slot.componentId === CHANGEOVER)?.slot.ruHeight).toBe(2);
    }
  });

  it("should put the substation changeover in RU 8–9 above the meter pinned at 7 (case 10)", () => {
    const r = run(G1([CHANGEOVER]), [WALL], withRow(CHANGEOVER_400), { templateIds: ["substation-eye-level-meter"] });
    expect(slotsOf(r.feasible[0].placed)).toEqual([`${MCCB}@11`, `${SHELF}@10:4`, `${CHANGEOVER}@8`, `${METER}@7`]);
  });
});

describe("enumerateRuLayouts hard prunes", () => {
  it("should prune G3 (80 kW) on wall-12u-600 as ru_overflow (case 4)", () => {
    expect(run(demand(80), [WALL]).stats).toEqual({ evaluated: 3, feasible: 0, pruned: { ru_overflow: 3 } });
  });

  it("should prune a 460 mm component on the 450 mm wall rack as depth but pass on floor (case 5)", () => {
    expect(run(G1([CHANGEOVER]), [WALL]).stats).toEqual({ evaluated: 3, feasible: 0, pruned: { depth: 3 } });
    const floor = run(G1([CHANGEOVER]), [FLOOR]);
    expect(floor.stats.pruned.depth).toBeUndefined();
    expect(floor.feasible.map((l) => l.templateId)).toContain("telecom-standard");
  });

  it("should count load before heat for 40 kW n+1 derived-only (case 6)", () => {
    const d: RuSlottingDemand = { ...demand(40), explicit: [] };
    const plan = D.planRuDemand(d, ROWS);
    expect(plan.totalWeightKg).toBeCloseTo(63.9, 6);
    expect(plan.totalHeatW).toBeGreaterThan(600);
    expect(run(d, [WALL]).stats.pruned).toEqual({ load: 3 });
  });

  it("should prune G2 on wall-12u-600 as heat (case 7)", () => {
    expect(run(G2(), [WALL]).stats.pruned).toEqual({ heat: 3 });
  });

  it("should prune an incompatible derived demand and a tierless class as compat (case 8)", () => {
    const incompatible = demand(6, [MCCB, METER], { moduleComponentId: "test-other-series-48-2000" });
    expect(run(incompatible, [WALL]).stats).toEqual({ evaluated: 3, feasible: 0, pruned: { compat: 3 } });
    const r = run(G1([CHANGEOVER]), [WALL], withRow(CHANGEOVER_400));
    expect(r.stats.pruned).toEqual({ compat: 1 });
    expect(r.feasible.map((l) => l.templateId)).toEqual(["telecom-standard", "substation-eye-level-meter"]);
  });

  it("should count only the first failing reason and key pruned canonically (case 9)", () => {
    expect(run(G2([CHANGEOVER]), [WALL]).stats.pruned).toEqual({ depth: 3 });
    // floor first: compat (compact-wall) is met before heat (wall), keys still canonical.
    const r = run(G2([CHANGEOVER]), [FLOOR, WALL], withRow(CHANGEOVER_400));
    expect(r.stats.pruned).toEqual({ heat: 3, compat: 1 });
    expect(Object.keys(r.stats.pruned)).toEqual(["heat", "compat"]);
  });

  it("should evaluate only the requested templates, in canonical order (case 11)", () => {
    expect(run(G1(), [WALL], ROWS, { templateIds: ["compact-wall"] }).stats.evaluated).toBe(1);
    expect(run(G1(), [WALL], ROWS, { templateIds: ["compact-wall", "compact-wall"] }).stats.evaluated).toBe(1);
    const both = run(G1(), [WALL, FLOOR]);
    expect(both.stats.evaluated).toBe(6);
    expect(both.feasible.map((l) => `${l.profile.id}/${l.templateId}`).slice(0, 3)).toEqual([
      `${WALL}/telecom-standard`, `${WALL}/substation-eye-level-meter`, `${WALL}/compact-wall`,
    ]);
  });
});

describe("placeRuUnits fragmentation", () => {
  it("should pin the meter at RU 2 and return null for a 2 U unit that no longer fits (case 12)", () => {
    const small: EquipmentRackProfile = { ...P(WALL), usableRu: 3, plinthMm: 1533 };
    const meter = { component: row(METER), ruHeight: 1, weightKg: 2 };
    const changeover = { component: CHANGEOVER_400, ruHeight: 2, weightKg: 6 };
    const alone = S.placeRuUnits(small, "substation-eye-level-meter", [meter], 1.6);
    expect(slotsOf(alone)).toEqual([`${METER}@2`]);
    expect(rackSlotCentreM(small, 2, 1)).toBeCloseTo(1.5997, 4);
    expect(S.placeRuUnits(small, "substation-eye-level-meter", [meter, changeover], 1.6)).toBeNull();
  });
});
