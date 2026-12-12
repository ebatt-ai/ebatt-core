import "server-only";

import type {
  LithiumFactorSource,
  LithiumGoverningCheck,
  LithiumLoadStep,
  LithiumRackResult,
  LithiumSizingInput,
  LithiumSizingResult,
  LithiumStepResult,
  LithiumWorkingLines,
} from "@/lib/calculations/shared/lithium-sizing-types";

/** Sprint 3's cold tri-state: the stamp when no cold figure is entered below 20 °C. */
export const PROVISIONAL_NO_COLD = "no cold derate applied";
/** OD-52 a: the stamp when the continuous rating is the default below 20 °C. */
export const PROVISIONAL_NO_CURRENT_DERATE = "current rating not derated for temperature";
/** Rule 2: the default rating's disclosure at every temperature. */
export const PROVISIONAL_DEFAULT_CURRENT = "continuous current rating not entered; 1 C assumed";
export const COLD_PROVISIONAL_THRESHOLD_C = 20;

const EPSILON = 1e-9;

export function roundToOneDecimal(value: number): number {
  return Math.round((value + Number.EPSILON) * 10) / 10;
}

export interface ResolvedCold {
  coldFraction: number;
  coldSource: LithiumFactorSource;
  provisional: string | null;
}

/** Cold tri-state (spec §2.1(8)): entered is used as given; absent is applied as 1.00. */
export function resolveColdFraction(input: LithiumSizingInput): ResolvedCold {
  const factor = input.factors.coldCapacityFraction;
  if (factor.value !== null) {
    return { coldFraction: factor.value, coldSource: "entered", provisional: null };
  }
  return {
    coldFraction: 1,
    coldSource: "default",
    provisional: input.temperatureC < COLD_PROVISIONAL_THRESHOLD_C ? PROVISIONAL_NO_COLD : null,
  };
}

/** Cold, then the below-20 °C derate, then the default-rating stamp; joined by "; ". */
export function resolveProvisional(
  temperatureC: number,
  cold: string | null,
  continuousSource: LithiumFactorSource,
): string | null {
  const parts: string[] = [];
  if (cold !== null) parts.push(cold);
  if (temperatureC < COLD_PROVISIONAL_THRESHOLD_C && continuousSource === "default") {
    parts.push(PROVISIONAL_NO_CURRENT_DERATE);
  }
  if (continuousSource === "default") parts.push(PROVISIONAL_DEFAULT_CURRENT);
  return parts.length === 0 ? null : parts.join("; ");
}

/** `N = ceil(ratedAh / rackAh)`; the epsilon keeps an exact 100 Ah at one rack. */
export function buildRackResult(ratedAh: number, rackAh: number, largestLoad: number): LithiumRackResult {
  const racksRequired = Math.max(1, Math.ceil(ratedAh / rackAh - EPSILON));
  return {
    rackAh,
    racksRequired,
    racksInstalled: racksRequired + 1,
    cRateOnRequiredRacks: largestLoad / (racksRequired * rackAh),
  };
}

export function buildStepResults(
  steps: readonly LithiumLoadStep[],
  ratedAh: number,
  endOfLifeFraction: number,
  coldFraction: number,
  startingCharge = 1,
): LithiumStepResult[] {
  const basisAh = ratedAh * endOfLifeFraction * coldFraction;
  let cumulativeAhRemoved = 0;
  return steps.map((step) => {
    const durationMinutes = step.endTime - step.startTime;
    const ahRemoved = (durationMinutes * step.amperes) / 60;
    cumulativeAhRemoved += ahRemoved;
    return {
      startTime: step.startTime,
      endTime: step.endTime,
      amperes: step.amperes,
      durationMinutes,
      ahRemoved,
      cumulativeAhRemoved,
      stateOfCharge: basisAh > 0 ? startingCharge - cumulativeAhRemoved / basisAh : 0,
    };
  });
}

type LithiumSizingBase = Omit<LithiumSizingResult, "working">;

const SIZED_BY: Record<LithiumGoverningCheck, string> = {
  "ampere-hours": "the ampere-hour check",
  current: "the current limit",
  "low-charge": "the low-charge limit",
};

/** The three working lines (spec §5); ASCII `x`, `toFixed` only, no locale formatting. */
export function buildWorkingLines(
  base: LithiumSizingBase,
  currentSteps: readonly LithiumLoadStep[],
): LithiumWorkingLines {
  const { factors, ampereHours, current, lowCharge, governedBy, steps } = base;
  const margin = (1 + factors.designMargin.value).toFixed(2);
  const cold = ampereHours.coldFraction;
  const ampereHoursLine =
    `${ampereHours.removedAh.toFixed(1)} x ${margin} / ` +
    `(${ampereHours.usableFraction.toFixed(2)} x ${cold.toFixed(2)} x ${factors.endOfLifeFraction.value.toFixed(2)}) = ` +
    `${roundToOneDecimal(ampereHours.ratedAh).toFixed(1)} Ah`;
  const governingRun = current.governingRun;
  if (governingRun === null) {
    throw new Error("lithium sizing: a validated input has no governing current run");
  }
  const currentLine =
    `${governingRun.amperes.toFixed(1)} A x ${margin} / ${governingRun.ratingC} C = ` +
    `${roundToOneDecimal(governingRun.ratedAh).toFixed(1)} Ah`;
  const rating = factors.lowChargeContinuousC.value;
  const triggerIndex = lowCharge.governingStepIndex;
  let lowChargeLine: string | null = null;
  if (rating !== null && triggerIndex !== null) {
    const step = steps[triggerIndex];
    const stepCurrent = currentSteps[triggerIndex].amperes;
    const chargeLimit = step.cumulativeAhRemoved / (0.7 * factors.endOfLifeFraction.value * cold);
    const currentLimit = (stepCurrent * (1 + factors.designMargin.value)) / rating;
    const candidate = Math.min(chargeLimit, currentLimit);
    lowChargeLine =
      `${step.cumulativeAhRemoved.toFixed(1)} Ah / (0.70 x ${factors.endOfLifeFraction.value.toFixed(2)} x ${cold.toFixed(2)}) = ${chargeLimit.toFixed(1)} Ah and ` +
      `${stepCurrent.toFixed(1)} A x ${margin} / ${rating} C = ${currentLimit.toFixed(1)} Ah; the smaller ${candidate.toFixed(1)} Ah applies`;
  }
  return { ampereHours: ampereHoursLine, current: currentLine, lowCharge: lowChargeLine, sizedBy: SIZED_BY[governedBy] };
}
