import "server-only";

import type { BatteryModuleTableRow } from "@/lib/batteries/lithium-module-schemas";
import type { UpsSizingInput } from "@/lib/calculations/shared/ups-schema";
import {
  UPS_METHOD_VERSION,
  type UpsDischargeWindow,
  type UpsFactorSource,
  type UpsSizingResult,
} from "@/lib/calculations/shared/ups-sizing-types";
import {
  LITHIUM_DEFAULTS,
  LITHIUM_DESIGN_MARGIN,
} from "@/lib/calculations/shared/lithium-defaults";
import { selectUpsConstantPowerEntry } from "./module-power";

/** A domain refusal: the route maps this to 400 validation_error, never a 500. */
export class UpsSizingInputError extends Error {}

const COLD_PROVISIONAL_BELOW_C = 20;
const HOT_PROVISIONAL_ABOVE_C = 30;
const EPSILON = 1e-9;

function roundToOneDecimal(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export function sizeUpsDuty(
  input: UpsSizingInput,
  rows: readonly BatteryModuleTableRow[],
  window: UpsDischargeWindow,
): UpsSizingResult {
  // 1. The stored discharge window. A known bound refuses outside it; a missing bound is
  //    reported not-checked (FX-6), never filled from ADR-077's -20/55 °C defaults.
  if (window.maxC !== null && input.temperature > window.maxC) {
    throw new UpsSizingInputError(
      `design temperature ${input.temperature} °C is above the maximum discharge temperature ${window.maxC} °C`,
    );
  }
  if (window.minC !== null && input.temperature < window.minC) {
    throw new UpsSizingInputError(
      `design temperature ${input.temperature} °C is below the minimum discharge temperature ${window.minC} °C`,
    );
  }

  // 2. The printed 25 °C BOL CP row (throws with the exact refusal message).
  const lookup = selectUpsConstantPowerEntry(rows, input.durationMinutes, input.endVoltageV);
  if (!lookup.ok) throw new UpsSizingInputError(lookup.message);

  // 3. Factors: ADR-077's 10 % margin and 80 % end-of-life defaults, each marked default|entered.
  const designMargin = input.designMargin ?? LITHIUM_DESIGN_MARGIN;
  const endOfLifeFraction = input.endOfLifeFraction ?? LITHIUM_DEFAULTS.endOfLifeFraction;
  const designMarginSource: UpsFactorSource = input.designMargin === undefined ? "default" : "entered";
  const endOfLifeSource: UpsFactorSource = input.endOfLifeFraction === undefined ? "default" : "entered";

  // 4. modules = ceil(P x margin / (P_table x end-of-life fraction)).
  const modulePowerAtEndOfLifeW = lookup.entry.value * endOfLifeFraction;
  const modules = Math.max(
    1,
    Math.ceil((input.loadKw * 1000 * designMargin) / modulePowerAtEndOfLifeW - EPSILON),
  );

  // 5. Provisional stamps: the temperature basis (OD-U1), then the BOL/EOL basis (OD-U2).
  const fragments: string[] = [];
  if (input.temperature < COLD_PROVISIONAL_BELOW_C) {
    fragments.push(`25 °C table used at ${input.temperature} °C; no cold derate applied`);
  } else if (input.temperature > HOT_PROVISIONAL_ABOVE_C) {
    fragments.push(`25 °C table used at ${input.temperature} °C; no hot derate applied`);
  }
  fragments.push("end-of-life power estimated from the beginning-of-life table and the end-of-life fraction");

  return {
    methodVersion: UPS_METHOD_VERSION,
    duty: {
      loadKw: input.loadKw,
      durationMinutes: input.durationMinutes,
      endVoltageV: input.endVoltageV,
    },
    modules,
    tableEntry: {
      durationMinutes: lookup.entry.duration_minutes,
      endVoltageV: lookup.entry.end_voltage_v,
      valueW: lookup.entry.value,
      temperatureC: lookup.entry.temperature_c,
      lifeBasis: "BOL",
    },
    modulePowerAtEndOfLifeW: roundToOneDecimal(modulePowerAtEndOfLifeW),
    factors: {
      designMargin: { value: designMargin, source: designMarginSource },
      endOfLifeFraction: { value: endOfLifeFraction, source: endOfLifeSource },
    },
    temperatureBasis: {
      designTemperatureC: input.temperature,
      tableTemperatureC: 25,
      dischargeWindowMinC: window.minC,
      dischargeWindowMaxC: window.maxC,
      windowCheck: window.minC !== null && window.maxC !== null ? "ok" : "not-checked",
    },
    provisional: `provisional: ${fragments.join("; ")}`,
  };
}
