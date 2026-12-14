/**
 * EBATT-912 Sprint 3 — the IEEE 485 engine's lithium bridge (ADR-077 / LFP-1).
 *
 * The engine builds the two duty-cycle period lists (ampere-hours at
 * `cellsInSeries x 3.2 V`, current at `minOperatingVoltage - cableVoltageDrop`)
 * and hands them here; the bridge owns factor resolution, the L1 call, the
 * voltage disclosure and the neutral period array. It does NOT import the
 * engine, so there is no cycle.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { DutyCyclePeriod } from "@/lib/calculations/shared/types";
import type {
  IEEE485LithiumSizing,
  LithiumCurrentMapInput,
} from "@/lib/calculations/shared/ieee485-lithium-result";
import {
  LITHIUM_DEFAULTS,
  LITHIUM_DEFAULT_SHORT_TIME_TIERS,
} from "@/lib/calculations/shared/lithium-defaults";
import type {
  LithiumFactor,
  LithiumFactorSource,
  LithiumLoadStep,
  LithiumSizingFactors,
  LithiumSizingQuery,
} from "@/lib/calculations/shared/lithium-sizing-types";
import { sizeLithiumStandby } from "./capacity-sizing";
import { sizeLithiumRecharge } from "./recharge";
import { designLfpString } from "./string-design";

export interface LithiumLoopAnalytics {
  peakCurrent: number;
  avgCurrent: number;
  peakToAverageRatio: number;
  totalDurationHours: number;
}

export interface LithiumEngineArgs {
  ahPeriods: readonly DutyCyclePeriod[];
  currentPeriods: readonly DutyCyclePeriod[];
  analytics: LithiumLoopAnalytics;
  cellsInSeries: number;
  systemVoltage: number;
  temperatureC: number;
  designMargin: number;
  designMarginSource: LithiumFactorSource;
  agingFactorOverride?: number;
  minOperatingVoltage?: number;
  maxChargeVoltage?: number;
  cableVoltageDrop: number;
  query?: LithiumSizingQuery & { currentMap?: LithiumCurrentMapInput | null };
}

export interface LithiumEngineResult {
  lithiumSizing: IEEE485LithiumSizing;
  periods: DutyCyclePeriod[];
}

/** The factor default/entered tri-state: absent means "default", present means "entered". */
function entered<T>(value: T | null | undefined, fallback: T): LithiumFactor<T> {
  return value === null || value === undefined
    ? { value: fallback, source: "default" }
    : { value, source: "entered" };
}

/**
 * Map a period list to L1 steps. A zero-current period carries no ampere-hours
 * and no current run, so it is omitted; the two lists skip the same periods
 * because they are built from one load model at two voltages.
 */
function toSteps(periods: readonly DutyCyclePeriod[]): LithiumLoadStep[] {
  return periods
    .filter((period) => period.loadAtEnd > 0)
    .map((period) => ({
      startTime: period.startTime,
      endTime: period.endTime,
      amperes: period.loadAtEnd,
    }));
}

function resolveFactors(args: LithiumEngineArgs): LithiumSizingFactors {
  const { query, designMargin, designMarginSource, agingFactorOverride } = args;
  const endOfLife: LithiumFactor =
    query?.endOfLifeFraction !== undefined
      ? { value: query.endOfLifeFraction, source: "entered" }
      : agingFactorOverride !== undefined
        ? { value: 1 / agingFactorOverride, source: "entered" }
        : { value: LITHIUM_DEFAULTS.endOfLifeFraction, source: "default" };
  return {
    designMargin: {
      value: Number((designMargin - 1).toFixed(10)),
      source: designMarginSource,
    },
    usableFraction: entered(query?.usableFraction, LITHIUM_DEFAULTS.usableFraction),
    coldCapacityFraction:
      query?.coldCapacityFraction === null || query?.coldCapacityFraction === undefined
        ? { value: null, source: "default" }
        : { value: query.coldCapacityFraction, source: "entered" },
    endOfLifeFraction: endOfLife,
    continuousC: entered(query?.continuousC, LITHIUM_DEFAULTS.continuousC),
    shortTimeTiers:
      query?.shortTimeTiers === null || query?.shortTimeTiers === undefined
        ? { value: LITHIUM_DEFAULT_SHORT_TIME_TIERS, source: "default" }
        : { value: query.shortTimeTiers, source: "entered" },
    recoverySeconds: entered(query?.recoverySeconds, null),
    lowChargeContinuousC: entered(query?.lowChargeContinuousC, null),
    rackAh: entered(query?.rackAh, LITHIUM_DEFAULTS.rackAh),
  };
}

/** Neutral presentation fields: a lithium result takes no IEEE 485 section walk. */
function neutralPeriods(periods: readonly DutyCyclePeriod[]): DutyCyclePeriod[] {
  return periods.map((period) => ({
    ...period,
    Kt: 1,
    timeToEnd: 0,
    cellSizeContribution: 0,
    cumulativeCellSize: 0,
    ktFloorApplied: false,
    ktLongEndClampApplied: false,
  }));
}

/** Compose the LFP-1 result block and the neutral periods (SPEC §4.4/§4.5). */
export function buildLithiumEngineResult(args: LithiumEngineArgs): LithiumEngineResult {
  const { cellsInSeries, systemVoltage, temperatureC, cableVoltageDrop } = args;
  const ampereHourVoltage = cellsInSeries * LITHIUM_DEFAULTS.nominalCellVoltage;
  const currentCheckVoltage =
    args.minOperatingVoltage === undefined
      ? ampereHourVoltage
      : args.minOperatingVoltage - cableVoltageDrop;
  const ahSteps = toSteps(args.ahPeriods);
  const currentSteps = toSteps(args.currentPeriods);
  const factors = resolveFactors(args);

  const sized = sizeLithiumStandby({
    steps: ahSteps,
    currentSteps,
    cellsInSeries,
    systemVoltage,
    temperatureC,
    factors,
    currentRatingByTemperature: args.query?.currentRatingByTemperature,
    startingCharge: args.query?.startingCharge,
    maxDischargeTemperature: args.query?.maxDischargeTemperature,
    cellChemistry: args.query?.cellChemistry,
  }, args.query?.currentMap);

  const lastCurrentStep = currentSteps.length === 0 ? null : currentSteps[currentSteps.length - 1];
  const recharge = sizeLithiumRecharge({
    ahToRestore: sized.totalAhRemoved,
    modulesInstalled: sized.racks.racksInstalled,
    temperatureC,
    continuousLoadA: lastCurrentStep === null ? 0 : lastCurrentStep.amperes,
    rechargeTimeHours: args.query?.rechargeTimeHours,
    chargeCurrentLimitPerModuleA: args.query?.chargeCurrentLimitA,
    chargeTemperatureMinC: args.query?.chargeTemperatureMinC,
    chargeTemperatureMaxC: args.query?.chargeTemperatureMaxC,
    chargeEfficiencyFactor: args.query?.chargeEfficiencyFactor,
  });

  const voltageNote =
    args.minOperatingVoltage === undefined
      ? "Bus voltage under the last load: not checked."
      : `Current check at ${currentCheckVoltage.toFixed(2)} V bus ` +
        `(${args.minOperatingVoltage.toFixed(2)} V minimum operating voltage less ` +
        `${cableVoltageDrop.toFixed(2)} V cable drop); ` +
        `${(args.minOperatingVoltage / cellsInSeries).toFixed(2)} V per cell.`;

  const warnings = [...sized.warnings];
  if (
    args.minOperatingVoltage !== undefined &&
    args.minOperatingVoltage / cellsInSeries > LITHIUM_DEFAULTS.minCellVoltageForUsable
  ) {
    const usableFraction = sized.factors.usableFraction.value;
    warnings.push(
      `Minimum operating voltage ${args.minOperatingVoltage.toFixed(2)} V is ` +
        `${(args.minOperatingVoltage / cellsInSeries).toFixed(2)} V per cell, above ` +
        `${LITHIUM_DEFAULTS.minCellVoltageForUsable.toFixed(2)} V per cell: the ` +
        `${(usableFraction * 100).toFixed(0)}% usable figure may not be reachable.`,
    );
  }

  const stringDesign = designLfpString({
    cellsInSeries,
    floatVoltage: args.query?.floatVoltage ?? null,
    cellFloatMinV: args.query?.cellFloatMinV ?? null,
    cellFloatMaxV: args.query?.cellFloatMaxV ?? null,
    cellChargeMaxV: args.query?.cellChargeMaxV ?? null,
    cellCutoffV: args.query?.cellCutoffV ?? null,
    maxChargeVoltage: args.maxChargeVoltage ?? null,
    minOperatingVoltage: args.minOperatingVoltage ?? null,
  });

  const lithiumSizing: IEEE485LithiumSizing = {
    ...sized,
    recharge,
    stringDesign,
    warnings,
    ampereHourVoltage,
    currentCheckVoltage,
    voltageNote,
    currentSteps,
    minDischargeTemperature:
      args.query?.minDischargeTemperature ?? LITHIUM_DEFAULTS.minDischargeTemperature,
    manufacturer: args.query?.manufacturer ?? null,
    model: args.query?.model ?? null,
    datasheetRevision: args.query?.datasheetRevision ?? null,
  };

  return { lithiumSizing, periods: neutralPeriods(args.ahPeriods) };
}
