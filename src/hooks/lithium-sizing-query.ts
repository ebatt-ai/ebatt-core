/**
 * lithium-sizing-query — EBATT-914 / EBATT-942 / EBATT-945.
 *
 * Pure form-state helpers: field types, the frozen blank form and
 * `buildLithiumQuery`. Validation mirrors `lithiumInputSchema`
 * (shared/lithium-schema.ts); percentages are entered as `0 < p <= 100` and
 * converted to the request's fractions. The route owns `designMarginSource`.
 * The string-design and recharge blocks are delegated to the two sibling
 * modules, `lithium-string-design-query.ts` and `lithium-recharge-query.ts`.
 */
import type {
  LithiumShortTimeTier,
  LithiumSizingQuery,
} from "@/lib/calculations/shared/lithium-sizing-types";
import { buildLithiumRechargeQuery } from "./lithium-recharge-query";
import { buildLithiumStringDesignQuery } from "./lithium-string-design-query";

export interface LithiumTierFields {
  cRating: number | "";
  durationSeconds: number | "";
}

export interface LithiumRatingRowFields {
  temperatureC: number | "";
  continuousC: number | "";
}
export type LithiumRatingRowPart = keyof LithiumRatingRowFields;

export interface LithiumSizingFieldValues {
  cellsInSeries: number | "";
  /** Percent, 0 < v <= 100; the query converts to a 0 < f <= 1 fraction. */
  usablePercent: number | "";
  endOfLifePercent: number | "";
  /** Percent; blank = no cold figure, the provisional rule at or below 20 °C. */
  coldPercent: number | "";
  continuousC: number | "";
  tiers: readonly [LithiumTierFields, LithiumTierFields, LithiumTierFields];
  recoverySeconds: number | "";
  lowChargeC: number | "";
  rackAh: number | "";
  minDischargeTemperature: number | "";
  /** LFP-2 rule 1: up to six temperature/rating rows; all blank = the single rating. */
  ratingRows: readonly LithiumRatingRowFields[];
  /** LFP-2 rule 3; blank = the 55 °C default, disclosed by the engine. */
  maxDischargeTemperature: number | "";
  /** LFP-2 rule 4; percent of rated capacity, blank = 100 %. */
  startingChargePercent: number | "";
  /** EBATT-942: bus float voltage in V; blank = the float check is not checked. */
  floatVoltage: number | "";
  /** EBATT-942: manufacturer's maximum charge voltage per cell, V/cell. */
  cellChargeMaxV: number | "";
  /** EBATT-942: manufacturer's discharge cut-off per cell, V/cell. */
  cellCutoffV: number | "";
  /** EBATT-942: bottom of the float window, V/cell; enter with cellFloatMaxV. */
  cellFloatMinV: number | "";
  /** EBATT-942: top of the float window, V/cell; enter with cellFloatMinV. */
  cellFloatMaxV: number | "";
  /** EBATT-945: recharge time in hours; blank = the recharge is not sized. */
  rechargeTimeHours: number | "";
  /** EBATT-945: charge current limit per module (rack), A; blank = not entered. */
  chargeCurrentLimitA: number | "";
  /** EBATT-945: minimum charge temperature, °C; enter with chargeTemperatureMaxC. */
  chargeTemperatureMinC: number | "";
  /** EBATT-945: maximum charge temperature, °C; enter with chargeTemperatureMinC. */
  chargeTemperatureMaxC: number | "";
  /** EBATT-945: Ah returned per Ah removed, 1-2; blank = not entered (the engine uses 1). */
  chargeEfficiencyFactor: number | "";
  manufacturer: string;
  model: string;
  datasheetRevision: string;
}

export type LithiumNumericField = Exclude<
  keyof LithiumSizingFieldValues,
  "tiers" | "ratingRows" | "manufacturer" | "model" | "datasheetRevision"
>;
export type LithiumTextField = "manufacturer" | "model" | "datasheetRevision";
export type LithiumTierPart = "cRating" | "durationSeconds";

const EMPTY_TIER: LithiumTierFields = Object.freeze({ cRating: "", durationSeconds: "" });
const EMPTY_RATING_ROW: LithiumRatingRowFields = Object.freeze({ temperatureC: "", continuousC: "" });
const EMPTY_RATING_ROWS = Object.freeze(
  Array.from({ length: 6 }, () => EMPTY_RATING_ROW),
) as readonly LithiumRatingRowFields[];

/** Frozen blank form; the hook's initial state and the test fixtures' baseline. */
export const EMPTY_LITHIUM_FIELDS: LithiumSizingFieldValues = Object.freeze({
  cellsInSeries: "",
  usablePercent: "",
  endOfLifePercent: "",
  coldPercent: "",
  continuousC: "",
  tiers: Object.freeze([
    EMPTY_TIER,
    EMPTY_TIER,
    EMPTY_TIER,
  ]) as readonly [LithiumTierFields, LithiumTierFields, LithiumTierFields],
  recoverySeconds: "",
  lowChargeC: "",
  rackAh: "",
  minDischargeTemperature: "",
  ratingRows: EMPTY_RATING_ROWS,
  maxDischargeTemperature: "",
  startingChargePercent: "",
  floatVoltage: "",
  cellChargeMaxV: "",
  cellCutoffV: "",
  cellFloatMinV: "",
  cellFloatMaxV: "",
  rechargeTimeHours: "",
  chargeCurrentLimitA: "",
  chargeTemperatureMinC: "",
  chargeTemperatureMaxC: "",
  chargeEfficiencyFactor: "",
  manufacturer: "",
  model: "",
  datasheetRevision: "",
});

const PERCENT_ERROR = "Enter a percentage above 0 and at most 100.";
const TEXT_ERROR = "Use 200 characters or fewer.";

/** Form strings → the `lithium` request object, plus one error string per field. */
export function buildLithiumQuery(fields: LithiumSizingFieldValues): {
  query: LithiumSizingQuery | undefined;
  errors: Record<string, string>;
} {
  const errors: Record<string, string> = {};
  const q: LithiumSizingQuery = {};

  if (fields.cellsInSeries !== "") {
    if (!Number.isInteger(fields.cellsInSeries) || fields.cellsInSeries <= 0) {
      errors.cellsInSeries = "Enter a whole number of cells above 0.";
    } else {
      q.cellsInSeries = fields.cellsInSeries;
    }
  }

  const badPercent = (v: number | ""): boolean =>
    v !== "" && (!Number.isFinite(v) || v <= 0 || v > 100);

  if (badPercent(fields.usablePercent)) {
    errors.usablePercent = PERCENT_ERROR;
  } else if (fields.usablePercent !== "") {
    q.usableFraction = fields.usablePercent / 100;
  }
  if (badPercent(fields.endOfLifePercent)) {
    errors.endOfLifePercent = PERCENT_ERROR;
  } else if (fields.endOfLifePercent !== "") {
    q.endOfLifeFraction = fields.endOfLifePercent / 100;
  }
  if (badPercent(fields.coldPercent)) {
    errors.coldPercent = PERCENT_ERROR;
  } else if (fields.coldPercent !== "") {
    q.coldCapacityFraction = fields.coldPercent / 100;
  }

  if (fields.continuousC !== "") {
    if (!(fields.continuousC > 0)) errors.continuousC = "Enter a C rating above 0.";
    else q.continuousC = fields.continuousC;
  }

  const tiers: LithiumShortTimeTier[] = [];
  fields.tiers.forEach((tier, index) => {
    const blank = tier.cRating === "" && tier.durationSeconds === "";
    if (blank) return;
    if (tier.cRating === "" || tier.durationSeconds === "") {
      errors[`tier${index + 1}`] = "Enter both the C rating and the duration, or leave both blank.";
      return;
    }
    if (!(tier.cRating > 0) || !(tier.durationSeconds > 0)) {
      errors[`tier${index + 1}`] = "Both tier values must be above 0.";
      return;
    }
    tiers.push({ cRating: tier.cRating, durationSeconds: tier.durationSeconds });
  });
  if (tiers.length > 0) q.shortTimeTiers = tiers;

  if (fields.recoverySeconds !== "") {
    if (!Number.isFinite(fields.recoverySeconds) || fields.recoverySeconds < 0) {
      errors.recoverySeconds = "Recovery time cannot be negative.";
    } else {
      q.recoverySeconds = fields.recoverySeconds;
    }
  }

  if (fields.lowChargeC !== "") {
    if (!(fields.lowChargeC > 0)) errors.lowChargeC = "Enter a C rating above 0.";
    else q.lowChargeContinuousC = fields.lowChargeC;
  }

  if (fields.rackAh !== "") {
    if (!(fields.rackAh > 0)) errors.rackAh = "Enter a rack capacity above 0.";
    else q.rackAh = fields.rackAh;
  }

  if (fields.minDischargeTemperature !== "") {
    if (!Number.isFinite(fields.minDischargeTemperature)) {
      errors.minDischargeTemperature = "Enter a temperature in °C.";
    } else {
      q.minDischargeTemperature = fields.minDischargeTemperature;
    }
  }

  if (fields.maxDischargeTemperature !== "") {
    if (!Number.isFinite(fields.maxDischargeTemperature)) {
      errors.maxDischargeTemperature = "Enter a temperature in °C.";
    } else {
      q.maxDischargeTemperature = fields.maxDischargeTemperature;
    }
  }

  if (fields.startingChargePercent !== "") {
    if (badPercent(fields.startingChargePercent)) {
      errors.startingChargePercent = PERCENT_ERROR;
    } else {
      q.startingCharge = fields.startingChargePercent / 100;
    }
  }

  const table: { temperatureC: number; continuousC: number }[] = [];
  const temperatures = new Set<number>();
  fields.ratingRows.forEach((row, index) => {
    const blank = row.temperatureC === "" && row.continuousC === "";
    if (blank) return;
    if (row.temperatureC === "" || row.continuousC === "") {
      errors[`ratingRow${index + 1}`] =
        "Enter both a temperature and a C rating, or leave both blank.";
      return;
    }
    if (!Number.isFinite(row.temperatureC) || !(row.continuousC > 0)) {
      errors[`ratingRow${index + 1}`] = "Enter a temperature in °C and a C rating above 0.";
      return;
    }
    if (temperatures.has(row.temperatureC)) {
      errors[`ratingRow${index + 1}`] = "Each temperature can appear once.";
      return;
    }
    temperatures.add(row.temperatureC);
    table.push({ temperatureC: row.temperatureC, continuousC: row.continuousC });
  });
  if (table.length > 0) {
    if (fields.continuousC !== "") {
      errors.currentRating =
        "Enter a temperature table or a single continuous rating, not both.";
    } else {
      q.currentRatingByTemperature = table;
    }
  }

  buildLithiumStringDesignQuery(fields, errors, q);
  buildLithiumRechargeQuery(fields, errors, q);

  const textFields: Array<[LithiumTextField, string]> = [
    ["manufacturer", fields.manufacturer],
    ["model", fields.model],
    ["datasheetRevision", fields.datasheetRevision],
  ];
  for (const [key, value] of textFields) {
    const trimmed = value.trim();
    if (trimmed === "") continue;
    if (trimmed.length > 200) {
      errors[key] = TEXT_ERROR;
      continue;
    }
    q[key] = trimmed;
  }

  const query =
    Object.keys(errors).length === 0 && Object.keys(q).length > 0 ? q : undefined;
  return { query, errors };
}
