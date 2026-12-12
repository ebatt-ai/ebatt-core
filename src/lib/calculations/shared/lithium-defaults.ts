/**
 * ADR-077 LFP-1 defaults, client-safe (EBATT-912).
 *
 * `schema/config.json` `$defs.lithiumSizing` is the documented source of truth;
 * the frozen constants below mirror it so the Worker never imports the 159 KB
 * config document (the `src/lib/dc-systems/match-types.ts` pattern).
 * `lithium-defaults-parity.test.ts` fails if the two disagree, so an edit to
 * either side lands in the same commit.
 */

import type { IEEE485BatteryType } from "./types";
import {
  LFP_LOW_CHARGE_THRESHOLD,
  LFP_LOW_CHARGE_WARNING_LEVEL_C,
  type LithiumShortTimeTier,
} from "./lithium-sizing-types";

/** Mirrors schema/config.json $defs.lithiumSizing; parity test fails on drift. */
export const LITHIUM_DEFAULTS = Object.freeze({
  designMargin: 0.1,
  leadAcidDesignMargin: 0.15,
  usableFraction: 0.95,
  endOfLifeFraction: 0.8,
  continuousC: 1,
  startingCharge: 1,
  maxDischargeTemperature: 55,
  cellChemistry: "LFP",
  rackAh: 100,
  minDischargeTemperature: -20,
  nominalCellVoltage: 3.2,
  minCellVoltageForUsable: 3.0,
  lowChargeThreshold: LFP_LOW_CHARGE_THRESHOLD,
  lowChargeWarningC: LFP_LOW_CHARGE_WARNING_LEVEL_C,
} as const);

export const LITHIUM_DESIGN_MARGIN = 1 + LITHIUM_DEFAULTS.designMargin; // 1.10
export const LEAD_ACID_DESIGN_MARGIN = 1 + LITHIUM_DEFAULTS.leadAcidDesignMargin; // 1.15
export const LITHIUM_DEFAULT_SHORT_TIME_TIERS: readonly LithiumShortTimeTier[] =
  Object.freeze([]);

/** The requested margin wins; otherwise 10 % for lithium and 15 % otherwise. */
export function resolveDesignMargin(
  batteryType: IEEE485BatteryType,
  requested: number | undefined,
): number {
  if (requested !== undefined) return requested;
  return batteryType === "lithium" ? LITHIUM_DESIGN_MARGIN : LEAD_ACID_DESIGN_MARGIN;
}

/** The requested cell count wins; otherwise the system voltage at 3.2 V per cell. */
export function resolveCellsInSeries(
  systemVoltage: number,
  requested: number | undefined,
): number {
  if (requested !== undefined) return requested;
  return Math.round(systemVoltage / LITHIUM_DEFAULTS.nominalCellVoltage);
}
