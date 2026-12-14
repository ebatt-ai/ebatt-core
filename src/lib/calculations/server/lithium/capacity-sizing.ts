import "server-only";

import {
  LFP_METHOD_VERSION,
  LithiumSizingInputError,
  type LithiumAmpereHourCheck,
  type LithiumGoverningCheck,
  type LithiumLoadStep,
  type LithiumShortTimeTier,
  type LithiumSizingFactors,
  type LithiumSizingInput,
  type LithiumSizingResult,
} from "@/lib/calculations/shared/lithium-sizing-types";
import { resolveCurrentRating } from "@/lib/calculations/server/lithium/current-rating";
import { sizeLithiumCurrents } from "@/lib/calculations/server/lithium/current-check";
import { evaluateLowCharge } from "@/lib/calculations/server/lithium/low-charge";
import {
  resolveCellChemistry,
  resolveMaxDischargeTemperature,
  resolveStartingCharge,
} from "@/lib/calculations/server/lithium/operating-limits";
import {
  buildRackResult,
  buildStepResults,
  buildWorkingLines,
  resolveColdFraction,
  resolveProvisional,
  roundToOneDecimal,
} from "@/lib/calculations/server/lithium/result-assembly";
import {
  assertFinite,
  validateCurrentSteps,
  validateSteps,
} from "@/lib/calculations/server/lithium/step-validation";
import { evaluateCurrentMap } from "./current-map";
import {
  CURRENT_MAP_PARTIAL_STAMP,
  type LithiumCurrentMapCheck,
  type LithiumCurrentMapInput,
} from "@/lib/calculations/shared/ieee485-lithium-result";

export {
  COLD_PROVISIONAL_THRESHOLD_C,
  PROVISIONAL_NO_COLD,
  PROVISIONAL_NO_CURRENT_DERATE,
  roundToOneDecimal,
} from "@/lib/calculations/server/lithium/result-assembly";

const EPSILON = 1e-9;

/** designMargin allows 0; the capacity fractions must be strictly positive. */
function assertFraction(value: number, name: string, allowZero: boolean): void {
  assertFinite(value, name);
  if (value > 1 || (allowZero ? value < 0 : value <= 0)) {
    throw new LithiumSizingInputError(`${name} must be in ${allowZero ? "[0, 1]" : "(0, 1]"}`);
  }
}

function validateTier(tier: LithiumShortTimeTier, index: number, continuousC: number): void {
  assertFinite(tier.cRating, `shortTimeTiers[${index}].cRating`);
  assertFinite(tier.durationSeconds, `shortTimeTiers[${index}].durationSeconds`);
  if (tier.cRating <= continuousC) {
    throw new LithiumSizingInputError(`shortTimeTiers[${index}].cRating must be above continuousC`);
  }
  if (tier.durationSeconds <= 0) {
    throw new LithiumSizingInputError(`shortTimeTiers[${index}].durationSeconds must be positive`);
  }
}

function validateFactors(factors: LithiumSizingFactors, continuousForTiers: number): void {
  assertFraction(factors.designMargin.value, "designMargin", true);
  assertFraction(factors.usableFraction.value, "usableFraction", false);
  assertFraction(factors.endOfLifeFraction.value, "endOfLifeFraction", false);
  if (factors.coldCapacityFraction.value !== null) {
    assertFraction(factors.coldCapacityFraction.value, "coldCapacityFraction", false);
  }
  assertFinite(factors.continuousC.value, "continuousC");
  if (factors.continuousC.value <= 0) {
    throw new LithiumSizingInputError("continuousC must be positive");
  }
  if (!Array.isArray(factors.shortTimeTiers.value)) {
    throw new LithiumSizingInputError("shortTimeTiers must be an array");
  }
  const tiers = factors.shortTimeTiers.value;
  if (tiers.length > 3) {
    throw new LithiumSizingInputError("shortTimeTiers allows at most three entries");
  }
  tiers.forEach((tier, index) => validateTier(tier, index, continuousForTiers));
  if (factors.recoverySeconds.value !== null) {
    assertFinite(factors.recoverySeconds.value, "recoverySeconds");
    if (factors.recoverySeconds.value < 0) {
      throw new LithiumSizingInputError("recoverySeconds must not be negative");
    }
  }
  if (factors.lowChargeContinuousC.value !== null) {
    assertFinite(factors.lowChargeContinuousC.value, "lowChargeContinuousC");
    if (factors.lowChargeContinuousC.value <= 0) {
      throw new LithiumSizingInputError("lowChargeContinuousC must be positive");
    }
  }
  assertFinite(factors.rackAh.value, "rackAh");
  if (factors.rackAh.value <= 0) {
    throw new LithiumSizingInputError("rackAh must be positive");
  }
}

export function validateLithiumSizingInput(
  input: LithiumSizingInput,
  continuousForTiers: number = input.factors.continuousC.value,
): void {
  if (input.steps.length === 0) {
    throw new LithiumSizingInputError("at least one step is required");
  }
  validateSteps(input.steps);
  if (input.currentSteps !== undefined) validateCurrentSteps(input.steps, input.currentSteps);
  assertFinite(input.cellsInSeries, "cellsInSeries");
  assertFinite(input.systemVoltage, "systemVoltage");
  assertFinite(input.temperatureC, "temperatureC");
  if (input.cellsInSeries <= 0) {
    throw new LithiumSizingInputError("cellsInSeries must be positive");
  }
  if (input.systemVoltage <= 0) {
    throw new LithiumSizingInputError("systemVoltage must be positive");
  }
  validateFactors(input.factors, continuousForTiers);
}

/** Per-step `(endTime − startTime) × amperes / 60`; never a mean current. */
export function totalAhRemoved(steps: readonly LithiumLoadStep[]): number {
  return steps.reduce((total, step) => total + ((step.endTime - step.startTime) * step.amperes) / 60, 0);
}

export function headlineFromOneDecimal(value: number): number {
  return Math.ceil(roundToOneDecimal(value));
}

export function sizeLithiumAmpereHours(
  input: LithiumSizingInput,
  coldFraction: number,
  usableFraction: number = input.factors.usableFraction.value,
): LithiumAmpereHourCheck {
  const { designMargin, endOfLifeFraction } = input.factors;
  const removedAh = totalAhRemoved(input.steps);
  const ratedAh =
    (removedAh * (1 + designMargin.value)) /
    (usableFraction * coldFraction * endOfLifeFraction.value);
  return {
    removedAh,
    designMargin: designMargin.value,
    usableFraction,
    coldFraction,
    endOfLifeFraction: endOfLifeFraction.value,
    ratedAh,
  };
}

export type LithiumSizingWithCurrentMap = LithiumSizingResult & {
  currentMap?: LithiumCurrentMapCheck;
};

/** The only entry point L2 needs: the whole LFP-1 method (spec §4.3). */
export function sizeLithiumStandby(
  input: LithiumSizingInput,
  currentMap?: LithiumCurrentMapInput | null,
): LithiumSizingWithCurrentMap {
  const rating = resolveCurrentRating(input);
  validateLithiumSizingInput(input, rating.continuousC);
  const starting = resolveStartingCharge(input);
  const ceiling = resolveMaxDischargeTemperature(input);
  const chemistry = resolveCellChemistry(input);
  const effectiveUsable = input.factors.usableFraction.value - (1 - starting.value);
  if (effectiveUsable <= 0) {
    throw new LithiumSizingInputError("startingCharge leaves no usable capacity");
  }
  const cold = resolveColdFraction(input);
  const ampereHours = sizeLithiumAmpereHours(input, cold.coldFraction, effectiveUsable);
  const factorsForCurrent: LithiumSizingFactors =
    rating.table === null
      ? input.factors
      : { ...input.factors, continuousC: { value: rating.continuousC, source: "entered" } };
  const currentInput: LithiumSizingInput = {
    ...input,
    factors: factorsForCurrent,
    ...(input.currentSteps === undefined ? {} : { steps: input.currentSteps }),
  };
  const current = sizeLithiumCurrents(currentInput);
  const sizedBeforeMap = Math.max(ampereHours.ratedAh, current.ratedAh);
  const readMap = (ratedAhSoFar: number): LithiumCurrentMapCheck | null =>
    currentMap === undefined || currentMap === null
      ? null
      : evaluateCurrentMap({
          map: currentMap.cells,
          moduleAh: currentMap.moduleAh,
          steps: input.steps,
          currentSteps: input.currentSteps ?? input.steps,
          designTemperatureC: input.temperatureC,
          startingCharge: starting.value,
          endOfLifeFraction: factorsForCurrent.endOfLifeFraction.value,
          coldFraction: cold.coldFraction,
          designMargin: factorsForCurrent.designMargin.value,
          ratedAhSoFar,
          recoverySeconds: factorsForCurrent.recoverySeconds.value,
        });
  const firstRead = readMap(sizedBeforeMap);
  const sizedBeforeLow = firstRead?.requiredAh ?? sizedBeforeMap;
  const lowCharge = evaluateLowCharge(input, sizedBeforeLow, cold.coldFraction);
  const candidate = lowCharge.candidateAh;
  const lowChargeGrows = candidate !== null && candidate > sizedBeforeLow + EPSILON;
  // Low charge grew the battery: read the map again so its evidence is the final size's.
  const mapCheck = lowChargeGrows ? readMap(candidate) : firstRead;
  const sizedWithoutMap = lowChargeGrows ? candidate : sizedBeforeMap;
  const ratedAh = mapCheck?.requiredAh ?? sizedWithoutMap;
  const governedBy: LithiumGoverningCheck = mapCheck?.governed
    ? "current"
    : lowChargeGrows
      ? "low-charge"
      : current.ratedAh > ampereHours.ratedAh + EPSILON
        ? "current"
        : "ampere-hours";
  const factors: LithiumSizingFactors = {
    ...factorsForCurrent,
    coldCapacityFraction: { value: cold.coldFraction, source: cold.coldSource },
    startingCharge: starting,
    ...(chemistry === null ? {} : { cellChemistry: chemistry }),
    ...(ceiling === null ? {} : { maxDischargeTemperature: ceiling }),
    ...(rating.table === null
      ? {}
      : {
          currentRatingByTemperature: { value: rating.table, source: "entered" as const },
          currentRatingAppliedAtC: { value: rating.appliedAtC, source: "entered" as const },
        }),
  };
  const provisional = resolveProvisional(input.temperatureC, cold.provisional, rating.source);
  const provisionalWithMap =
    mapCheck?.status === "partial"
      ? provisional === null
        ? CURRENT_MAP_PARTIAL_STAMP
        : `${provisional}; ${CURRENT_MAP_PARTIAL_STAMP}`
      : provisional;
  const base: Omit<LithiumSizingResult, "working"> = {
    methodVersion: LFP_METHOD_VERSION,
    cellsInSeries: input.cellsInSeries,
    systemVoltage: input.systemVoltage,
    totalAhRemoved: ampereHours.removedAh,
    factors,
    ampereHours,
    current,
    lowCharge,
    racks: buildRackResult(
      ratedAh,
      factors.rackAh.value,
      Math.max(...(input.currentSteps ?? input.steps).map((step) => step.amperes)),
    ),
    governedBy,
    ratedAh,
    ratedAhOneDecimal: roundToOneDecimal(ratedAh),
    headlineAh: headlineFromOneDecimal(ratedAh),
    steps: buildStepResults(
      input.steps,
      ratedAh,
      factors.endOfLifeFraction.value,
      cold.coldFraction,
      starting.value,
    ),
    warnings: lowCharge.warning === null ? [] : [lowCharge.warning],
    provisional: provisionalWithMap,
  };
  return {
    ...base,
    working: buildWorkingLines(base, input.currentSteps ?? input.steps),
    ...(mapCheck === null ? {} : { currentMap: mapCheck }),
  };
}
