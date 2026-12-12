import "server-only";

/**
 * RU-slotting layout engine (EBATT-582 Sprints 3–4; ADR-023). Pure, no I/O.
 *
 * Sprint 3 adds the layout half: places a demand plan's units into every
 * profile × elevation template with a greedy top-down fill, then attributes
 * each rejected layout to its first failing hard prune (RU_PRUNE_REASONS
 * order). Sprint 4 adds `optimizeRuSlotting`, the public entry that scores
 * (engine-ru-scoring.ts), ranks and caps the feasible layouts. `RU_TEMPLATES`,
 * the fill rule and the meter-pin tie-break are (judgement): owner review at
 * the Sprint 4 gate.
 */
import type { ComponentType } from "@/lib/components/types";
import {
  ELEVATION_TEMPLATE_IDS,
  RU_PRUNE_REASONS,
  type ElevationTemplateId,
  type EquipmentRackProfile,
  type RackElevation,
  type RackSlot,
  type RuPruneReason,
  type RuSlottingInput,
  type RuSlottingResult,
} from "@/lib/calculations/shared/ru-slotting-types";
import { rackSlotCentreM } from "@/lib/calculations/shared/equipment-rack-profiles";
import { checkRuSlottingInputs, planRuDemand, type RuDemandPlan, type SlotUnit } from "./engine-ru-demand";
import { scoreRuLayout } from "./engine-ru-scoring";

/** Defaults (judgement): meter eye level in metres, candidate cap. */
export const RU_SLOTTING = { METER_EYE_LEVEL_M_DEFAULT: 1.6, MAX_CANDIDATES_DEFAULT: 10 } as const;

const round1 = (n: number): number => Math.round(n * 10) / 10;
/** Code-unit string order, never localeCompare (determinism across runtimes). */
const byteCompare = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

type Tier = readonly ComponentType[] | "meter-pin";
/** Canonical class order top → bottom (ADR-023 table). Never permute units. */
export const RU_TEMPLATES: Record<ElevationTemplateId, readonly Tier[]> = {
  "telecom-standard": [["meter_panel"], ["dc_distribution", "mccb_panel"], ["ac_changeover"], ["subrack"],
    ["bms_panel"], ["battery_changeover"], ["inverter_space"]],
  "substation-eye-level-meter": [["mccb_panel", "dc_distribution"], ["subrack"], "meter-pin",
    ["ac_changeover"], ["bms_panel"], ["battery_changeover"], ["inverter_space"]],
  "compact-wall": [["subrack"], ["mccb_panel", "dc_distribution"], ["meter_panel"]],
};

export interface PlacedUnit { slot: RackSlot; unit: SlotUnit }
export interface RuLayout { profile: EquipmentRackProfile; templateId: ElevationTemplateId; placed: PlacedUnit[] } // startRu desc

/** RackSlot in golden key order; `modulesFitted` last and only for sub-racks. */
function toSlot(unit: SlotUnit, startRu: number): RackSlot {
  return {
    startRu,
    ruHeight: unit.ruHeight,
    componentId: unit.component.id,
    componentType: unit.component.component_type,
    label: unit.component.name,
    quantity: 1,
    ...(unit.modulesFitted !== undefined ? { modulesFitted: unit.modulesFitted } : {}),
  };
}

/** Greedy top-down fill. Units of a class the template has no tier for are left
 *  out (checkRuLayout prunes that layout as compat). null = a unit found no free
 *  contiguous run (→ ru_overflow). */
export function placeRuUnits(profile: EquipmentRackProfile, templateId: ElevationTemplateId,
  units: SlotUnit[], meterEyeLevelM: number): PlacedUnit[] | null {
  const free = new Array<boolean>(profile.usableRu + 1).fill(true); // index = RU number
  const fits = (s: number, h: number): boolean =>
    s >= 1 && s + h - 1 <= profile.usableRu && free.slice(s, s + h).every(Boolean);
  const placed: PlacedUnit[] = [];
  for (const tier of RU_TEMPLATES[templateId]) {
    const pin = tier === "meter-pin";
    for (const cls of pin ? (["meter_panel"] as const) : tier) {
      for (const unit of units) {
        if (unit.component.component_type !== cls) continue;
        const h = unit.ruHeight;
        const dev = (s: number): number => Math.abs(rackSlotCentreM(profile, s, h) - meterEyeLevelM);
        let best: number | null = null;
        for (let s = profile.usableRu - h + 1; s >= 1; s--) {   // top-down scan
          if (!fits(s, h)) continue;
          if (!pin) { best = s; break; }                         // highest free run
          if (best === null || dev(s) <= dev(best)) best = s;    // tie → lower RU (judgement)
        }
        if (best === null) return null;
        free.fill(false, best, best + h);
        placed.push({ unit, slot: toSlot(unit, best) });
      }
    }
  }
  return placed.sort((a, b) => b.slot.startRu - a.slot.startRu);
}

/** First failing hard prune in RU_PRUNE_REASONS order, or null (feasible). */
export function checkRuLayout(profile: EquipmentRackProfile, _templateId: ElevationTemplateId,
  plan: RuDemandPlan, placed: PlacedUnit[] | null): RuPruneReason | null {
  if (placed === null) return "ru_overflow";
  if (plan.depthsMm.some((d) => d > profile.depthMm)) return "depth";
  if (plan.totalWeightKg > profile.maxLoadKg) return "load";
  if (profile.heatBudgetW !== null && plan.totalHeatW > profile.heatBudgetW) return "heat";
  if ((plan.derived !== null && !plan.derived.compatible) || placed.length < plan.units.length) return "compat";
  return null;
}

/** Every profile (input order) × template (canonical order, filtered by
 *  rules.templateIds): feasible layouts plus prune counts in canonical key order. */
export function enumerateRuLayouts(input: RuSlottingInput, plan: RuDemandPlan):
  { feasible: RuLayout[]; stats: RuSlottingResult["stats"] } {
  const eye = input.rules?.meterEyeLevelM ?? RU_SLOTTING.METER_EYE_LEVEL_M_DEFAULT;
  const templateIds = ELEVATION_TEMPLATE_IDS.filter((t) => input.rules?.templateIds?.includes(t) ?? true);
  const usedRu = plan.units.reduce((sum, u) => sum + u.ruHeight, 0);
  const counts: Partial<Record<RuPruneReason, number>> = {};
  const feasible: RuLayout[] = [];
  for (const profile of input.profiles) {
    for (const templateId of templateIds) {
      // Skip the scan when the units cannot fit at all (bounds work to ≤ usableRu).
      const placed = usedRu > profile.usableRu ? null : placeRuUnits(profile, templateId, plan.units, eye);
      const reason = checkRuLayout(profile, templateId, plan, placed);
      if (reason !== null) {
        counts[reason] = (counts[reason] ?? 0) + 1;
        continue;
      }
      // reason === null implies placed !== null (checkRuLayout returns ru_overflow for null).
      feasible.push({ profile, templateId, placed: placed as PlacedUnit[] });
    }
  }
  const pruned: Partial<Record<RuPruneReason, number>> = {};
  for (const r of RU_PRUNE_REASONS) {
    const n = counts[r];
    if (n !== undefined && n > 0) pruned[r] = n;
  }
  return { feasible, stats: { evaluated: input.profiles.length * templateIds.length, feasible: feasible.length, pruned } };
}

/**
 * Public entry: validate → plan → enumerate + prune → score → rank → cap. DB-free.
 * Precondition: checkRuSlottingInputs(...) === null. The route guarantees it; a
 * breach throws rather than return a wrong elevation. Total order: composite desc,
 * usedRu asc, profileId asc, templateId asc (code-unit order, never localeCompare).
 * Ids are assigned after sort + cap; stats reflect the full enumeration.
 */
export function optimizeRuSlotting(input: RuSlottingInput): RuSlottingResult {
  const issue = checkRuSlottingInputs(input.demand, input.components);
  if (issue) throw new RangeError(`optimizeRuSlotting: ${issue.code} ${issue.componentIds.join(",")}`);
  const plan = planRuDemand(input.demand, input.components);
  const eye = input.rules?.meterEyeLevelM ?? RU_SLOTTING.METER_EYE_LEVEL_M_DEFAULT;
  const { feasible, stats } = enumerateRuLayouts(input, plan);
  const d = plan.derived;
  const scored: RackElevation[] = feasible.map((layout) => {
    const usedRu = layout.placed.reduce((sum, p) => sum + p.slot.ruHeight, 0);
    return {
      id: "", // assigned after sort + cap
      profileId: layout.profile.id, templateId: layout.templateId,
      slots: layout.placed.map((p) => p.slot),
      usedRu, freeRu: layout.profile.usableRu - usedRu,
      totalWeightKg: round1(plan.totalWeightKg), totalHeatW: round1(plan.totalHeatW),
      moduleCount: d?.moduleCount ?? 0, subrackCount: d?.subrackCount ?? 0,
      rectifierKwInstalled: d?.rectifierKwInstalled ?? 0,
      scores: scoreRuLayout(layout, plan, eye),
      reviewStatus: plan.reviewStatus, dataGaps: plan.dataGaps,
    };
  });
  scored.sort((a, b) => b.scores.composite - a.scores.composite || a.usedRu - b.usedRu ||
    byteCompare(a.profileId, b.profileId) || byteCompare(a.templateId, b.templateId));
  const cap = input.maxCandidates ?? RU_SLOTTING.MAX_CANDIDATES_DEFAULT;
  const candidates = scored.slice(0, cap).map((c, i) => ({ ...c, id: `elevation-${i + 1}` }));
  return { candidates, stats, demandResolved: d
    ? { moduleCount: d.moduleCount, subrackCount: d.subrackCount, rectifierKwInstalled: d.rectifierKwInstalled } : null };
}
