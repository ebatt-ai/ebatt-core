import { marginFactorToPercent } from "@/lib/calculations/shared/constants-public";
import type { LithiumGoverningCheck } from "@/lib/calculations/shared/lithium-sizing-types";

/** The lithium rack projection the AI tool returns (`calculation-tools.ts:236-243`). */
export interface CalcResultRacks {
  required: number;
  installed: number;
  cRateOnRequiredRacks: number;
}

/** Every display field the calculation card reads, for any chemistry. */
export interface CalcResultFields {
  requiredCapacityAh: number;
  correctedCapacityAh?: number;
  selectedBatteryCount?: number;
  cellsInSeries?: number;
  energyCapacityKwh?: number;
  totalDurationHours?: number;
  designMargin?: number;
  temperatureFactor?: number;
  /** Present only when the tool projected it (`calculation-tools.ts:235`). */
  governingCheck?: LithiumGoverningCheck | null;
  racks?: CalcResultRacks | null;
  /** The engine's joined stamps, verbatim (`capacity-sizing.ts:160-167`). */
  provisional?: string | null;
}

export interface CalcResultRow {
  label: string;
  value: string | number;
  suffix?: string;
}

export function buildCalcResultRows(data: CalcResultFields): CalcResultRow[] {
  return [
    ...(data.correctedCapacityAh !== undefined
      ? [{ label: "Corrected capacity", value: data.correctedCapacityAh, suffix: "Ah" }]
      : []),
    ...(data.selectedBatteryCount !== undefined
      ? [{ label: "Batteries needed", value: data.selectedBatteryCount }]
      : []),
    ...(data.cellsInSeries !== undefined
      ? [{ label: "Cells in series", value: data.cellsInSeries }]
      : []),
    ...(data.energyCapacityKwh !== undefined
      ? [{ label: "Energy capacity", value: data.energyCapacityKwh, suffix: "kWh" }]
      : []),
    ...(data.totalDurationHours !== undefined
      ? [{ label: "Discharge time", value: data.totalDurationHours, suffix: "h" }]
      : []),
    ...(data.designMargin !== undefined
      ? [{ label: "Design margin", value: marginFactorToPercent(data.designMargin), suffix: "%" }]
      : []),
    ...(data.temperatureFactor !== undefined && data.temperatureFactor !== 1
      ? [{ label: "Temp. factor", value: data.temperatureFactor }]
      : []),
  ];
}
