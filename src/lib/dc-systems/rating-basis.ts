/**
 * OD-39 rating basis for battery_capacity_amp_hours (EBATT-725 Sprint 3, spec
 * §4.2): the three columns migration 0105 created, their bounds, their
 * rounding and the "all three or none" test the custodian import applies.
 * DV-3: a basis is only comparable when it states rate, end-cell voltage and
 * reference temperature together, so a partial one is refused rather than
 * stored. Client-safe: no `server-only`, no `process.env`, type-only import
 * from ./types.
 */
import { z } from "zod";
import type { DcRatingBasis, DcRatingBasisColumns } from "./types";

export const RATING_BASIS_FIELDS = [
  "capacity_rate_hours",
  "end_cell_voltage",
  "capacity_ref_temp_c",
] as const satisfies readonly (keyof DcRatingBasisColumns)[];
export type RatingBasisField = (typeof RATING_BASIS_FIELDS)[number];

const RATE_HOURS_MIN = 0.01;
const RATE_HOURS_MAX = 240;
const END_CELL_VOLTAGE_MIN = 0.8;
const END_CELL_VOLTAGE_MAX = 2.1;
const REF_TEMP_C_MIN = -20;
const REF_TEMP_C_MAX = 50;
const RATE_DECIMALS = 3;
const VOLTAGE_DECIMALS = 3;
const TEMP_DECIMALS = 1;

/** Scale-then-round, keeping the stored precision the basis comparison uses.
 *  `Math.round` rounds a half toward +∞: −12.25 at one decimal is −12.2, not
 *  −12.3. Spec §2's "half away from zero" wording is amended by A6; this is
 *  the pinned behaviour. */
function roundTo(decimals: number): (value: number) => number {
  const factor = 10 ** decimals;
  return (value) => Math.round(value * factor) / factor;
}

const roundRate = roundTo(RATE_DECIMALS);
const roundVoltage = roundTo(VOLTAGE_DECIMALS);
const roundTemp = roundTo(TEMP_DECIMALS);

/** DV-3 (EBATT-729): a basis at the stored precision of the three columns (3, 3 and 1
 *  decimals), so a need and a row compare exactly as the import would have stored them.
 *  `ratingBasisCsvFields` uses the same three functions, so there is one rounding. */
export function roundRatingBasis(b: DcRatingBasis): DcRatingBasis {
  return {
    rateHours: roundRate(b.rateHours),
    endCellVoltage: roundVoltage(b.endCellVoltage),
    refTempC: roundTemp(b.refTempC),
  };
}

/** Spread into `dcSystemCsvRowObject` (csv-import.ts:61); publisher-rows.ts
 *  inherits them. Optional: a file that states no basis parses as before. */
export const ratingBasisCsvFields = {
  capacity_rate_hours: z.coerce
    .number()
    .min(RATE_HOURS_MIN)
    .max(
      RATE_HOURS_MAX,
      "capacity_rate_hours is the rating duration in hours (0.01 to 240)",
    )
    .transform(roundRate)
    .optional(),
  end_cell_voltage: z.coerce
    .number()
    .min(
      END_CELL_VOLTAGE_MIN,
      "end_cell_voltage is volts per cell (0.80 to 2.10), not per block",
    )
    .max(
      END_CELL_VOLTAGE_MAX,
      "end_cell_voltage is volts per cell (0.80 to 2.10), not per block",
    )
    .transform(roundVoltage)
    .optional(),
  capacity_ref_temp_c: z.coerce
    .number()
    .min(REF_TEMP_C_MIN)
    .max(REF_TEMP_C_MAX, "capacity_ref_temp_c is degrees Celsius (-20 to 50)")
    .transform(roundTemp)
    .optional(),
};

/** Basis fields that are not numbers, in RATING_BASIS_FIELDS order. A stated
 *  zero counts as stated; only null/undefined are missing. */
export function missingRatingBasisFields(
  row: Partial<Record<RatingBasisField, number | null | undefined>>,
): RatingBasisField[] {
  return RATING_BASIS_FIELDS.filter((field) => typeof row[field] !== "number");
}
