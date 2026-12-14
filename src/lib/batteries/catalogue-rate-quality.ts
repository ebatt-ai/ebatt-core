/**
 * Catalogue data-quality flag (EBATT-976 / #3350). A published discharge row
 * that implies more deliverable Ah than the battery is rated for cannot be a
 * true current at that duration: `docs/architecture-status/EBATT-408.md:138-141`
 * rules `nominal_capacity_ah` authoritative and the lead-acid `amps` column
 * under review. This module FLAGS such a battery; it never excludes it.
 *
 * Import form is load-bearing: `./schemas` is imported as a TYPE only, so this
 * module never enters the value-import closure as a consumer of `schemas.ts`
 * (EBATT-527 `ebatt-527-stage-engines.test.ts`).
 */
import type { BatteryRow, DischargeRateMap } from "./schemas";

export const CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY =
  "catalogue_rate_exceeds_rated_capacity" as const;

/** Rows the manufacturer published at this duration or shorter are judged. */
export const CATALOGUE_RATE_MAX_JUDGED_DURATION_MINUTES = 600;

/**
 * Strict `>`. Calibrated 2026-12-13 (EBATT-994) from the committed EverExceed data:
 * the replaced watts rows imply 1.25x-2.42x the rated capacity (the ruled ~2x defect),
 * while the corrected datasheets reach 1.14x at their lowest printed end voltage.
 * 1.2 separates the defect from the true datasheet spread; 1.1 flagged eight corrected
 * batteries. A row implying exactly 1.2x is not flagged.
 */
export const CATALOGUE_RATE_MAX_IMPLIED_RATIO = 1.2;

export interface CatalogueRateQuality {
  code: typeof CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY;
  detail: string;
}

/**
 * True when ANY published row of `CATALOGUE_RATE_MAX_JUDGED_DURATION_MINUTES`
 * or less implies more than `CATALOGUE_RATE_MAX_IMPLIED_RATIO` times the rated
 * capacity, at any end voltage and whatever duration the caller requests.
 * VRLA and VLA only: the ruling is about the lead-acid catalogue's amp column;
 * NiCd and LiFePO4 answers must not move.
 */
export function assessCatalogueRateQuality(
  battery: Pick<BatteryRow, "chemistry" | "nominal_capacity_ah">,
  rates: DischargeRateMap,
): CatalogueRateQuality | null {
  if (battery.chemistry !== "VRLA" && battery.chemistry !== "VLA") return null;
  const ratedAh = battery.nominal_capacity_ah;
  if (!(ratedAh > 0)) return null;

  let worstImpliedAh = 0;
  let worstDurationMinutes = 0;
  for (const byDuration of Object.values(rates)) {
    for (const [durationKey, amps] of Object.entries(byDuration)) {
      const minutes = Number(durationKey);
      if (!Number.isFinite(minutes) || minutes <= 0) continue;
      if (minutes > CATALOGUE_RATE_MAX_JUDGED_DURATION_MINUTES) continue;
      if (!Number.isFinite(amps) || amps <= 0) continue;
      const impliedAh = (amps * minutes) / 60;
      if (impliedAh > worstImpliedAh) {
        worstImpliedAh = impliedAh;
        worstDurationMinutes = minutes;
      }
    }
  }

  if (worstImpliedAh <= CATALOGUE_RATE_MAX_IMPLIED_RATIO * ratedAh) return null;
  return {
    code: CATALOGUE_RATE_EXCEEDS_RATED_CAPACITY,
    detail:
      `Published discharge data implies up to ${worstImpliedAh.toFixed(1)} Ah from a ` +
      `${ratedAh} Ah battery (${(worstImpliedAh / ratedAh).toFixed(2)}\u00d7 rated) at ` +
      `${worstDurationMinutes} min.`,
  };
}
