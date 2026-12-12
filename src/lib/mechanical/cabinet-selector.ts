/**
 * D1 cabinet ranking for the mechanical optimization pipeline.
 * Scores cabinets by fit (volume utilization), count (fewer cabinets),
 * and category match to produce a ranked selection.
 *
 * EBATT-055 Sprint 3.
 */
import type { CabinetCategory, CabinetRow } from "@/lib/cabinets/types";
import {
  cabinetRowToTemplate,
  computeMaxBatteries,
  type CabinetTemplate,
} from "@/lib/3d/cabinet-templates";

/** Weighted scoring result for a single cabinet candidate. */
export interface CabinetScore {
  cabinet: CabinetRow;
  template: CabinetTemplate;
  batteriesPerCabinet: number;
  cabinetsRequired: number;
  fitScore: number;
  countScore: number;
  categoryScore: number;
  composite: number;
}

/** Scoring weights per spec §5. */
const WEIGHT_FIT = 0.5;
const WEIGHT_COUNT = 0.3;
const WEIGHT_CATEGORY = 0.2;

/**
 * Ranks D1 cabinet rows by composite score for a given battery+count.
 *
 * Filters out cabinets that cannot hold even 1 battery.
 * Returns scores sorted by composite descending (best first).
 */
export function rankCabinets(
  rows: CabinetRow[],
  battery: { width: number; height: number; depth: number },
  totalBatteryCount: number,
  preferredCategory?: CabinetCategory,
): CabinetScore[] {
  if (rows.length === 0 || totalBatteryCount <= 0) return [];

  const candidates: Array<{
    row: CabinetRow;
    template: CabinetTemplate;
    capacity: number;
    cabinetsRequired: number;
  }> = [];

  for (const row of rows) {
    const template = cabinetRowToTemplate(row);
    const capacity = computeMaxBatteries(template, battery);
    if (capacity <= 0) continue;
    const cabinetsRequired = Math.ceil(totalBatteryCount / capacity);
    candidates.push({ row, template, capacity, cabinetsRequired });
  }

  if (candidates.length === 0) return [];

  // Normalisation bounds
  const maxCapacity = Math.max(...candidates.map((c) => c.capacity));
  const maxCabinetsRequired = Math.max(
    ...candidates.map((c) => c.cabinetsRequired),
  );

  return candidates
    .map(({ row, template, capacity, cabinetsRequired }) => {
      // Fit: how well the battery fills the cabinet (higher = tighter fit)
      const fitScore = maxCapacity > 0 ? capacity / maxCapacity : 0;

      // Count: fewer cabinets is better (inverse normalised)
      const countScore =
        maxCabinetsRequired > 0
          ? 1 - (cabinetsRequired - 1) / Math.max(maxCabinetsRequired - 1, 1)
          : 1;

      // Category match bonus
      const categoryScore =
        preferredCategory && row.category === preferredCategory ? 1 : 0;

      const composite =
        WEIGHT_FIT * fitScore +
        WEIGHT_COUNT * countScore +
        WEIGHT_CATEGORY * categoryScore;

      return {
        cabinet: row,
        template,
        batteriesPerCabinet: capacity,
        cabinetsRequired,
        fitScore,
        countScore,
        categoryScore,
        composite,
      };
    })
    .sort((a, b) => b.composite - a.composite);
}
