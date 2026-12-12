import "server-only";

/**
 * RU-slotting soft scores (EBATT-582 Sprint 4; ADR-023). Pure, no I/O.
 *
 * Scores one feasible layout on five axes, each round3'd; composite = round3 of
 * the mean of the five rounded axes (the scoreRackConfig precedent). Every
 * `RU_SCORING` constant is (judgement): owner review at the Sprint 4 gate.
 * `RuLayout` and `RuDemandPlan` are type-only imports, so slotting → scoring
 * (value) never forms a runtime cycle. `round3` duplicates engine-ru-demand.ts
 * on purpose, keeping that file's public surface unchanged.
 */
import type { RackElevation } from "@/lib/calculations/shared/ru-slotting-types";
import { rackSlotCentreM } from "@/lib/calculations/shared/equipment-rack-profiles";
import type { RuDemandPlan } from "./engine-ru-demand";
import type { RuLayout } from "./engine-ru-slotting";

export const RU_SCORING = {
  /** Axis score when there is nothing to measure: no meter, no heat budget, no weight (judgement). */
  NEUTRAL: 0.5,
  /** Meter deviation from eye level at which meterErgonomics reaches 0, m (judgement). */
  METER_PENALTY_RANGE_M: 1.0,
  /** Free-RU fraction that earns full headroom credit (judgement; plan: freeRu/usableRu × 2). */
  HEADROOM_FULL_FREE_FRACTION: 0.5,
  /** contiguity when another unit splits the sub-racks (judgement). */
  SPLIT_SUBRACKS: 0.5,
} as const;

const round3 = (n: number): number => Math.round(n * 1000) / 1000;
const clamp01 = (n: number): number => Math.min(1, Math.max(0, n));

/** Five soft scores plus composite for one feasible layout (key order is golden bytes). */
export function scoreRuLayout(layout: RuLayout, plan: RuDemandPlan, meterEyeLevelM: number): RackElevation["scores"] {
  const { profile, placed } = layout;
  const usedRu = placed.reduce((sum, p) => sum + p.slot.ruHeight, 0);
  const totalKg = placed.reduce((sum, p) => sum + p.unit.weightKg, 0);
  // Slot centre in RU above RU 1's bottom edge; a sub-rack's weight includes its fitted modules.
  const weightedRu = placed.reduce((sum, p) => sum + p.unit.weightKg * (p.slot.startRu - 1 + p.slot.ruHeight / 2), 0);
  const heavyLow = totalKg > 0 ? round3(1 - weightedRu / totalKg / profile.usableRu) : RU_SCORING.NEUTRAL;
  const meterDev = placed.filter((p) => p.slot.componentType === "meter_panel")
    .map((p) => Math.abs(rackSlotCentreM(profile, p.slot.startRu, p.slot.ruHeight) - meterEyeLevelM));
  const meterErgonomics = meterDev.length === 0 ? RU_SCORING.NEUTRAL
    : round3(clamp01(1 - Math.max(...meterDev) / RU_SCORING.METER_PENALTY_RANGE_M));
  const subracks = placed.filter((p) => p.slot.componentType === "subrack").map((p) => p.slot); // startRu desc
  const contiguity = subracks.every((s, i) => i === 0 || s.startRu + s.ruHeight === subracks[i - 1].startRu)
    ? 1 : RU_SCORING.SPLIT_SUBRACKS;
  const headroom = round3(Math.min(1, (profile.usableRu - usedRu) / profile.usableRu / RU_SCORING.HEADROOM_FULL_FREE_FRACTION));
  const heatMargin = profile.heatBudgetW === null ? RU_SCORING.NEUTRAL
    : round3(clamp01(1 - plan.totalHeatW / profile.heatBudgetW));
  const composite = round3((heavyLow + meterErgonomics + contiguity + headroom + heatMargin) / 5);
  return { heavyLow, meterErgonomics, contiguity, headroom, heatMargin, composite };
}
