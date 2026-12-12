/**
 * lithium-recharge-query — EBATT-945 Sprint 5.
 *
 * Form strings → the `lithium` request's recharge keys, plus one error string
 * per field. Mirrors `lithiumInputSchema`'s recharge rules (shared/
 * lithium-schema.ts) and is called from `buildLithiumQuery`.
 */
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";

export interface LithiumRechargeFieldValues {
  rechargeTimeHours: number | "";
  chargeCurrentLimitA: number | "";
  chargeTemperatureMinC: number | "";
  chargeTemperatureMaxC: number | "";
  /** EBATT-945 amendment 4: Ah returned per Ah removed, 1-2; blank = not entered. */
  chargeEfficiencyFactor: number | "";
}

export function buildLithiumRechargeQuery(
  fields: LithiumRechargeFieldValues,
  errors: Record<string, string>,
  q: LithiumSizingQuery,
): void {
  if (fields.rechargeTimeHours !== "") {
    const value = fields.rechargeTimeHours;
    if (!Number.isFinite(value) || value <= 0) {
      errors.rechargeTimeHours = "Enter a recharge time above 0 hours.";
    } else {
      q.rechargeTimeHours = value;
    }
  }

  if (fields.chargeCurrentLimitA !== "") {
    const value = fields.chargeCurrentLimitA;
    if (!Number.isFinite(value) || value <= 0) {
      errors.chargeCurrentLimitA = "Enter a charge current limit above 0 A.";
    } else {
      q.chargeCurrentLimitA = value;
    }
  }

  if (fields.chargeEfficiencyFactor !== "") {
    const value = fields.chargeEfficiencyFactor;
    if (!Number.isFinite(value) || value < 1 || value > 2) {
      errors.chargeEfficiencyFactor =
        `chargeEfficiencyFactor ${value} must be between 1 and 2 ` +
        "(ampere-hours returned per ampere-hour removed).";
    } else {
      q.chargeEfficiencyFactor = value;
    }
  }

  const min = fields.chargeTemperatureMinC;
  const max = fields.chargeTemperatureMaxC;
  if (min !== "" && !Number.isFinite(min)) {
    errors.chargeTemperatureMinC = "Enter a temperature in °C.";
  }
  if (max !== "" && !Number.isFinite(max)) {
    errors.chargeTemperatureMaxC = "Enter a temperature in °C.";
  }
  if ((min !== "") !== (max !== "")) {
    errors.chargeTemperatureWindow =
      "Enter chargeTemperatureMinC and chargeTemperatureMaxC together, or neither: " +
      "a charge temperature window needs both limits.";
  } else if (
    min !== "" &&
    max !== "" &&
    !errors.chargeTemperatureMinC &&
    !errors.chargeTemperatureMaxC &&
    min >= max
  ) {
    errors.chargeTemperatureWindow = `chargeTemperatureMaxC ${max} °C must be above chargeTemperatureMinC ${min} °C.`;
  } else if (
    min !== "" &&
    max !== "" &&
    !errors.chargeTemperatureMinC &&
    !errors.chargeTemperatureMaxC
  ) {
    q.chargeTemperatureMinC = min;
    q.chargeTemperatureMaxC = max;
  }
}
