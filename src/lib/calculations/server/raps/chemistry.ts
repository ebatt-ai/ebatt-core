import "server-only";

import { LITHIUM_DEFAULTS } from "@/lib/calculations/shared/lithium-defaults";
import { RAPS_DEFAULTS } from "@/lib/calculations/shared/raps-defaults";
import type {
  LithiumFactor,
  LithiumSizingFactors,
  LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";
import {
  RapsSizingInputError,
  type RapsCurrentCheck,
  type RapsFactor,
  type RapsSizingInput,
  type RapsSizingResult,
} from "@/lib/calculations/shared/raps-types";
import { sizeLithiumCurrents } from "@/lib/calculations/server/lithium/current-check";
import { resolveCurrentRating } from "@/lib/calculations/server/lithium/current-rating";
import type { RapsChecks } from "./size-raps";

const EPSILON = 1e-9;

/** A disclosed factor: entered when the operator supplied it, else the default. */
function factor<T>(value: T | null | undefined, fallback: T): LithiumFactor<T> {
  const entered = value !== undefined && value !== null;
  return { value: entered ? (value as T) : fallback, source: entered ? "entered" : "default" };
}

/**
 * ADR-078 / AS/NZS 4509.2 3.4.7.3: the 100-hour capacity the block count uses.
 * Entered wins; then a 100-hour rating basis; then the unique 6000-minute row.
 * A 10-hour or 20-hour row is never scaled (§2.4).
 */
export function resolveLeadAcid100h(input: RapsSizingInput): RapsFactor {
  if (input.ratedAh100h !== undefined) return { value: input.ratedAh100h, source: "entered" };
  const product = input.leadAcidProduct;
  if (product !== null && product !== undefined) {
    if (product.capacityRateHours === 100 && product.nominalCapacityAh > 0) {
      return { value: product.nominalCapacityAh, source: "catalogue" };
    }
    const values = new Set<number>();
    for (const durations of Object.values(product.dischargeRates)) {
      const amps = durations["6000"];
      if (amps !== undefined && amps > 0) values.add(amps * 100);
    }
    if (values.size === 1) return { value: [...values][0], source: "catalogue" };
    if (values.size > 1) {
      throw new RapsSizingInputError(
        "100-hour capacity is ambiguous: the discharge table prints more than one 100-hour rate",
      );
    }
  }
  throw new RapsSizingInputError("no 100-hour capacity: cycling duty cannot be sized");
}

/** Number of parallel strings for a required capacity and a block size. */
export function parallelStrings(requiredAh: number, blockAh: number): number {
  return Math.max(1, Math.ceil(requiredAh / blockAh - EPSILON));
}

export interface LithiumAssembly {
  current: RapsCurrentCheck | null;
  factors: Pick<
    RapsSizingResult["factors"],
    "usableFraction" | "endOfLifeFraction" | "coldCapacityFraction" | "continuousC"
  >;
  provisional: string | null;
  warnings: string[];
}

type DisclosedFactors = LithiumAssembly["factors"];

/** The LFP-2 input and the disclosed RAPS factors it was built from. */
function buildBasis(
  input: RapsSizingInput,
  designMargin: RapsFactor,
  resolvedC: number | undefined,
): [LithiumSizingInput, DisclosedFactors] {
  // One factor set: the four disclosed fields are the same values, widened sources.
  const factors: LithiumSizingFactors = {
    designMargin: {
      value: designMargin.value,
      source: designMargin.source === "entered" ? "entered" : "default",
    },
    usableFraction: factor(input.lithium?.usableFraction, RAPS_DEFAULTS.lithiumUsableFraction),
    coldCapacityFraction: factor<number | null>(input.lithium?.coldCapacityFraction, null),
    endOfLifeFraction: factor(input.lithium?.endOfLifeFraction, LITHIUM_DEFAULTS.endOfLifeFraction),
    continuousC:
      resolvedC === undefined
        ? factor(input.lithium?.continuousC, LITHIUM_DEFAULTS.continuousC)
        : { value: resolvedC, source: "entered" },
    shortTimeTiers: factor(input.lithium?.shortTimeTiers, []),
    recoverySeconds: factor<number | null>(input.lithium?.recoverySeconds, null),
    lowChargeContinuousC: { value: null, source: "default" },
    rackAh: { value: LITHIUM_DEFAULTS.rackAh, source: "default" },
  };
  const lithium: LithiumSizingInput = {
    steps: input.dailyLoad.map((step) => ({
      startTime: step.startMinute,
      endTime: step.endMinute,
      amperes: step.watts / input.systemVoltage,
    })),
    cellsInSeries: Math.max(1, Math.round(input.systemVoltage / LITHIUM_DEFAULTS.nominalCellVoltage)),
    systemVoltage: input.systemVoltage,
    temperatureC: input.temperature,
    factors,
    currentRatingByTemperature: input.lithium?.currentRatingByTemperature ?? null,
  };
  return [lithium, factors];
}

/**
 * Resolve an entered temperature table once, before the checks, so the surge
 * check and its warning see the same rating as the current check (B1).
 * Refusals become `RapsSizingInputError` for the route's 400 path.
 */
export function resolveLithiumContinuousC(input: RapsSizingInput): number | undefined {
  const table = input.lithium?.currentRatingByTemperature;
  if (table === undefined || table === null || table.length === 0) return undefined;
  const designMargin: RapsFactor = {
    value: input.designMargin ?? RAPS_DEFAULTS.designMargin,
    source: input.designMargin === undefined ? "default" : "entered",
  };
  try {
    return resolveCurrentRating(buildBasis(input, designMargin, undefined)[0]).continuousC;
  } catch (error) {
    throw new RapsSizingInputError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * LFP-only guard, the disclosed factor set, and the LFP-2 current check run with
 * the RAPS design margin. `resolvedC` is the temperature-table rating resolved
 * before the checks, so surge and current agree; the checks own the provisional.
 */
export function sizeLithiumCurrent(
  input: RapsSizingInput,
  checks: RapsChecks,
  resolvedC: number | undefined,
): LithiumAssembly {
  const declared = input.lithium?.cellChemistry;
  if (declared !== undefined && !["LFP", "LIFEPO4"].includes(declared.trim().toUpperCase())) {
    throw new RapsSizingInputError(`Cell chemistry "${declared}" is not sized by CYC-1: LFP only`);
  }
  const [lithium, factors] = buildBasis(input, checks.designMargin, resolvedC);
  const current = sizeLithiumCurrents(lithium);
  const run = current.governingRun;
  const requiredAh = run === null ? 0 : run.ratedAh;
  const detail =
    run === null
      ? "current: no load"
      : `${run.amperes.toFixed(1)} A x ${(1 + checks.designMargin.value).toFixed(2)} / ${run.ratingC} C = ${run.ratedAh.toFixed(1)} Ah`;
  return {
    current: { clause: "3.4.7.4", clauses: ["3.4.7.4"], requiredAh, detail, current },
    factors,
    provisional: checks.temperature.provisional,
    warnings: [],
  };
}
