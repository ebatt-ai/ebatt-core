/**
 * lithium-string-design-query — EBATT-942, relocated by EBATT-945 Sprint 5.
 *
 * The EBATT-942 string-design limits (the five cell/bus voltages and the two
 * pair/order refusals) moved here verbatim from `lithium-sizing-query.ts` so
 * that file stays under its 300-line cap. Messages and refusals are unchanged.
 */
import type { LithiumSizingQuery } from "@/lib/calculations/shared/lithium-sizing-types";
import type { LithiumSizingFieldValues } from "./lithium-sizing-query";

type LfpLimitField =
  | "floatVoltage"
  | "cellChargeMaxV"
  | "cellCutoffV"
  | "cellFloatMinV"
  | "cellFloatMaxV";

const LFP_LIMIT_ERRORS: ReadonlyArray<[LfpLimitField, string]> = [
  ["floatVoltage", "Enter the bus float voltage in volts."],
  ["cellChargeMaxV", "Enter the charge maximum per cell in V/cell."],
  ["cellCutoffV", "Enter the cut-off per cell in V/cell."],
  ["cellFloatMinV", "Enter the bottom of the float window in V/cell."],
  ["cellFloatMaxV", "Enter the top of the float window in V/cell."],
];

export function buildLithiumStringDesignQuery(
  fields: LithiumSizingFieldValues,
  errors: Record<string, string>,
  q: LithiumSizingQuery,
): void {
  // EBATT-942 string-design limits: each is an independent positive number.
  for (const [key, message] of LFP_LIMIT_ERRORS) {
    const value = fields[key];
    if (value === "") continue;
    if (!(Number.isFinite(value) && value > 0)) errors[key] = message;
    else q[key] = value;
  }

  // The three §4.2 pair/order refusals, mirrored after the per-field rules.
  const min = fields.cellFloatMinV;
  const max = fields.cellFloatMaxV;
  if ((min !== "") !== (max !== "")) {
    errors.floatWindow =
      "Enter cellFloatMinV and cellFloatMaxV together, or neither: a float window needs both limits.";
  } else if (
    min !== "" &&
    max !== "" &&
    !errors.cellFloatMinV &&
    !errors.cellFloatMaxV &&
    min >= max
  ) {
    errors.floatWindow = `cellFloatMaxV ${max} V/cell must be above cellFloatMinV ${min} V/cell.`;
  }
  const chargeMax = fields.cellChargeMaxV;
  const cutoff = fields.cellCutoffV;
  if (
    chargeMax !== "" &&
    cutoff !== "" &&
    !errors.cellChargeMaxV &&
    !errors.cellCutoffV &&
    chargeMax <= cutoff
  ) {
    errors.cellChargeMaxV = `cellChargeMaxV ${chargeMax} V/cell must be above cellCutoffV ${cutoff} V/cell.`;
  }
}
