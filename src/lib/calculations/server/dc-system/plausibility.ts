import "server-only";
import { estimateTypicalHeatLoadW } from "./engine";

/** 08 §3.2 item 4: vendor heat above 3× the engine estimate warns. */
export const HEAT_OUTPUT_ESTIMATE_RATIO_MAX = 3;
/** Design-aid bounds on battery Wh per litre of battery enclosure (spec §2). */
export const BATTERY_WH_PER_LITRE_MIN = 2;
export const BATTERY_WH_PER_LITRE_MAX = 400;
const MM3_PER_LITRE = 1_000_000;

export type DcPlausibilityCode =
  | "heat_output_above_estimate"
  | "battery_energy_density_low"
  | "battery_energy_density_high";

export interface DcPlausibilityInput {
  systemCode: string;
  batteryVoltage: number;
  chargerAmps: number;
  batteryCapacityAmpHours: number;
  batteryEnclosureHeightMm: number;
  batteryEnclosureWidthMm: number;
  batteryEnclosureDepthMm: number;
  heatOutputW: number | null;
}

export interface DcPlausibilityWarning {
  systemCode: string;
  code: DcPlausibilityCode;
  message: string;
}

/** Warnings only — never a reason to refuse a row (08 §3.2 item 4). */
export function checkDcSystemPlausibility(input: DcPlausibilityInput): DcPlausibilityWarning[] {
  const warnings: DcPlausibilityWarning[] = [];
  const estimateW = estimateTypicalHeatLoadW(input.chargerAmps, input.batteryVoltage);
  if (input.heatOutputW !== null && input.heatOutputW > HEAT_OUTPUT_ESTIMATE_RATIO_MAX * estimateW) {
    warnings.push({
      systemCode: input.systemCode,
      code: "heat_output_above_estimate",
      message: `heat_output_w ${input.heatOutputW} W is more than ${HEAT_OUTPUT_ESTIMATE_RATIO_MAX}× the estimated ${Math.round(estimateW)} W`,
    });
  }
  const litres =
    (input.batteryEnclosureHeightMm * input.batteryEnclosureWidthMm * input.batteryEnclosureDepthMm) /
    MM3_PER_LITRE;
  if (litres === 0) return warnings; // a zero dimension means "not stated" (207 seed rows)
  const whPerLitre = (input.batteryVoltage * input.batteryCapacityAmpHours) / litres;
  if (whPerLitre < BATTERY_WH_PER_LITRE_MIN || whPerLitre > BATTERY_WH_PER_LITRE_MAX) {
    const low = whPerLitre < BATTERY_WH_PER_LITRE_MIN;
    warnings.push({
      systemCode: input.systemCode,
      code: low ? "battery_energy_density_low" : "battery_energy_density_high",
      message: `battery energy density ${whPerLitre.toFixed(1)} Wh/L is ${low ? "below" : "above"} the plausible ${low ? BATTERY_WH_PER_LITRE_MIN : BATTERY_WH_PER_LITRE_MAX} Wh/L`,
    });
  }
  return warnings;
}
