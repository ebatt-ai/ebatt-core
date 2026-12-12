import "server-only";

/**
 * RU-slotting demand planner (EBATT-582 Sprint 2; ADR-023). Pure, no I/O.
 *
 * Validates the demand's component references, sizes rectifier modules and
 * sub-racks from a kW demand, and computes every layout-independent total
 * (weight, heat at demand, depths, data gaps, worst review status). The slotting
 * engine (Sprint 3) consumes the returned plan. `RU_DEMAND` and the
 * heat-at-demand rule are (judgement): owner review at the Sprint 4 gate.
 */
import type { ComponentReviewStatus, PowerComponentInput } from "@/lib/components/types";
import type { RackDataGap, RuSlottingDemand } from "@/lib/calculations/shared/ru-slotting-types";

/** Spare modules per redundancy class (judgement: the N+x convention). */
export const RU_DEMAND = { REDUNDANCY_MODULES: { n: 0, "n+1": 1, "n+2": 2 } } as const;

export type RuInputIssueCode = "unknown_component" | "wrong_component_class" | "component_incomplete";
export interface RuInputIssue { code: RuInputIssueCode; componentIds: string[] } // byte-sorted, distinct

export interface DerivedDemand {
  modulesForLoad: number; moduleCount: number; subrackCount: number;
  modulesFitted: number[];      // per sub-rack, top-down, e.g. [4, 4, 3]
  rectifierKwInstalled: number; // round3
  compatible: boolean;          // §2.4 derived compat
  heatW: number;                // loss at DEMAND load, unrounded (judgement)
}

export interface SlotUnit { component: PowerComponentInput; ruHeight: number; weightKg: number; modulesFitted?: number }
export interface RuDemandPlan {
  units: SlotUnit[];            // explicit (componentId byte order, expanded by quantity), then derived sub-racks top-down
  derived: DerivedDemand | null;
  totalWeightKg: number;        // unrounded: slotted rows + fitted modules
  totalHeatW: number;           // unrounded: passive slotted rows + derived.heatW
  depthsMm: number[];           // every non-null depth_mm in use, module included
  dataGaps: RackDataGap[];      // by componentId (byte order), then weight_kg, depth_mm, heat_load_w
  reviewStatus: ComponentReviewStatus;
}

/** Worst-of ordering for reviewStatus: flagged > unreviewed > verified. */
const REVIEW_STATUS_RANK: Record<ComponentReviewStatus, number> = { verified: 0, unreviewed: 1, flagged: 2 };

const positive = (n: number | null): n is number => n !== null && n > 0;
const round3 = (n: number): number => Math.round(n * 1000) / 1000;
/** Code-unit string order, never localeCompare (determinism across runtimes). */
const byteCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const distinctSorted = (ids: string[]): string[] => [...new Set(ids)].sort(byteCompare);

/** Module + sub-rack sizing, compat and heat at demand for a derived block. */
export function resolveDerivedDemand(
  derived: NonNullable<RuSlottingDemand["derived"]>,
  module: PowerComponentInput,
  subrack: PowerComponentInput,
): DerivedDemand {
  const powerW = module.power_w as number;           // checkRuSlottingInputs guarantees > 0
  const slots = subrack.module_slots as number;      // ≥ 1
  const efficiency = module.efficiency_pct as number; // (0, 100]
  // kW → W at 1 mW resolution first: 4.03 × 1000 = 4030.0000000000005 would
  // otherwise ceil to one module too many.
  const demandW = Math.round(derived.rectificationKw * 1e6) / 1e3;
  const modulesForLoad = Math.ceil(demandW / powerW);
  const moduleCount = modulesForLoad + RU_DEMAND.REDUNDANCY_MODULES[derived.redundancy];
  const subrackCount = Math.ceil(moduleCount / slots);
  const modulesFitted = Array.from({ length: subrackCount }, (_, k) => Math.min(slots, moduleCount - k * slots));
  const compatible =
    module.series !== null && (subrack.accepts_module_series ?? []).includes(module.series) &&
    module.voltage_dc === derived.voltageDc &&
    (subrack.voltage_dc === null || subrack.voltage_dc === derived.voltageDc);
  return {
    modulesForLoad, moduleCount, subrackCount, modulesFitted,
    rectifierKwInstalled: round3((moduleCount * powerW) / 1000),
    compatible,
    heatW: demandW * (100 / efficiency - 1), // loss at demand, not installed count (judgement)
  };
}

/**
 * Validates every component the demand references. Returns the first failing
 * issue in the order unknown → wrong class → incomplete, listing every offending
 * id for that code (distinct, byte-sorted), or null when the plan can be built.
 */
export function checkRuSlottingInputs(demand: RuSlottingDemand, components: PowerComponentInput[]): RuInputIssue | null {
  const byId = new Map(components.map((c) => [c.id, c]));
  const { explicit, derived } = demand;
  const ids = explicit.map((e) => e.componentId);
  if (derived) ids.push(derived.moduleComponentId, derived.subrackComponentId);

  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length > 0) return { code: "unknown_component", componentIds: distinctSorted(unknown) };

  const get = (id: string): PowerComponentInput => byId.get(id) as PowerComponentInput;
  const wrong = explicit.map((e) => get(e.componentId))
    .filter((c) => c.component_type === "rectifier_module" || c.component_type === "subrack")
    .map((c) => c.id);
  if (derived && get(derived.moduleComponentId).component_type !== "rectifier_module") wrong.push(derived.moduleComponentId);
  if (derived && get(derived.subrackComponentId).component_type !== "subrack") wrong.push(derived.subrackComponentId);
  if (wrong.length > 0) return { code: "wrong_component_class", componentIds: distinctSorted(wrong) };

  const incomplete = explicit.map((e) => get(e.componentId)).filter((c) => !positive(c.u_height)).map((c) => c.id);
  if (derived) {
    const sub = get(derived.subrackComponentId);
    if (!positive(sub.u_height) || sub.module_slots === null || sub.module_slots < 1) incomplete.push(sub.id);
    const mod = get(derived.moduleComponentId);
    const eff = mod.efficiency_pct;
    if (!positive(mod.power_w) || eff === null || eff <= 0 || eff > 100) incomplete.push(mod.id);
  }
  if (incomplete.length > 0) return { code: "component_incomplete", componentIds: distinctSorted(incomplete) };
  return null;
}

interface BuiltUnits { units: SlotUnit[]; derived: DerivedDemand | null; module: PowerComponentInput | null }

/** Explicit units (componentId byte order, expanded by quantity), then derived sub-racks top-down. */
function buildUnits(demand: RuSlottingDemand, byId: Map<string, PowerComponentInput>): BuiltUnits {
  const units: SlotUnit[] = [];
  const explicit = [...demand.explicit].sort((a, b) => byteCompare(a.componentId, b.componentId));
  for (const { componentId, quantity } of explicit) {
    const component = byId.get(componentId) as PowerComponentInput;
    for (let i = 0; i < quantity; i++) {
      units.push({ component, ruHeight: Math.ceil(component.u_height as number), weightKg: component.weight_kg ?? 0 });
    }
  }
  if (!demand.derived) return { units, derived: null, module: null };
  const module = byId.get(demand.derived.moduleComponentId) as PowerComponentInput;
  const subrack = byId.get(demand.derived.subrackComponentId) as PowerComponentInput;
  const derived = resolveDerivedDemand(demand.derived, module, subrack);
  // Built even when !derived.compatible: the compat prune is checkRuLayout's (Sprint 3).
  for (const fitted of derived.modulesFitted) {
    units.push({
      component: subrack,
      ruHeight: Math.ceil(subrack.u_height as number),
      weightKg: (subrack.weight_kg ?? 0) + fitted * (module.weight_kg ?? 0),
      modulesFitted: fitted,
    });
  }
  return { units, derived, module };
}

/** One gap per (id, field), components in byte order; the module never reports heat. */
function collectGaps(used: PowerComponentInput[], moduleId: string | null): RackDataGap[] {
  const gaps: RackDataGap[] = [];
  for (const c of used) {
    if (c.weight_kg === null) gaps.push({ componentId: c.id, field: "weight_kg" });
    if (c.depth_mm === null) gaps.push({ componentId: c.id, field: "depth_mm" });
    if (c.heat_load_w === null && c.id !== moduleId) gaps.push({ componentId: c.id, field: "heat_load_w" });
  }
  return gaps;
}

/** Worst review status over the used components (flagged > unreviewed > verified). */
function worstReviewStatus(used: PowerComponentInput[]): ComponentReviewStatus {
  return used.reduce<ComponentReviewStatus>(
    (worst, c) => (REVIEW_STATUS_RANK[c.review_status] > REVIEW_STATUS_RANK[worst] ? c.review_status : worst),
    "verified",
  );
}

/**
 * Layout-independent demand plan. Precondition: `checkRuSlottingInputs(demand,
 * components)` returned null (the route checks first, Sprint 5).
 */
export function planRuDemand(demand: RuSlottingDemand, components: PowerComponentInput[]): RuDemandPlan {
  const byId = new Map(components.map((c) => [c.id, c]));
  const { units, derived, module } = buildUnits(demand, byId);
  const usedById = new Map(units.map((u) => [u.component.id, u.component]));
  if (module) usedById.set(module.id, module);
  const used = [...usedById.values()].sort((a, b) => byteCompare(a.id, b.id));

  const totalWeightKg = units.reduce((sum, u) => sum + u.weightKg, 0);
  const slottedHeatW = units.reduce((sum, u) => sum + (u.component.heat_load_w ?? 0), 0);
  return {
    units,
    derived,
    totalWeightKg,
    totalHeatW: slottedHeatW + (derived?.heatW ?? 0),
    depthsMm: used.flatMap((c) => (c.depth_mm === null ? [] : [c.depth_mm])),
    dataGaps: collectGaps(used, module?.id ?? null),
    reviewStatus: worstReviewStatus(used),
  };
}
