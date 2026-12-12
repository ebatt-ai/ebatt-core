import "server-only";

import {
  LFP_LOW_CHARGE_THRESHOLD,
  LFP_LOW_CHARGE_WARNING_LEVEL_C,
  type LithiumLoadStep,
  type LithiumLowChargeResult,
  type LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

export const LOW_CHARGE_WARNING_PREFIX = "Low charge:";
const LOW_CHARGE_REMAINING_FRACTION = 0.7;

interface LowChargeTrigger {
  index: number;
  step: LithiumLoadStep;
  amperes: number;
  cumulativeAh: number;
  stateOfCharge: number;
}

/** The only prose in the module; the candidate never claims to govern the size. */
function warningFor(trigger: LowChargeTrigger, sizedSoFar: number, rating: number | null, candidateAh: number | null): string {
  const stepNumber = trigger.index + 1;
  const amperes = trigger.amperes.toFixed(1);
  const cRate = (trigger.amperes / sizedSoFar).toFixed(2);
  const stateOfCharge = (trigger.stateOfCharge * 100).toFixed(1);
  const threshold = (LFP_LOW_CHARGE_THRESHOLD * 100).toFixed(0);
  const first =
    `${LOW_CHARGE_WARNING_PREFIX} step ${stepNumber} draws ${amperes} A (${cRate} C) ` +
    `and ends at ${stateOfCharge}% charge on the end-of-life and cold basis, below ${threshold}%.`;
  if (rating === null || candidateAh === null) {
    return `${first} Enter the continuous rating below ${threshold}% charge.`;
  }
  return `${first} The ${rating} C low-charge rating gives ${candidateAh.toFixed(1)} Ah.`;
}

/** Evaluates the low-charge rule against the size so far (spec §2.1(3)). */
export function evaluateLowCharge(input: LithiumSizingInput, sizedSoFar: number, coldFraction: number): LithiumLowChargeResult {
  const factors = input.factors;
  const endOfLife = factors.endOfLifeFraction.value;
  const rating = factors.lowChargeContinuousC.value;
  const basisAh = sizedSoFar * endOfLife * coldFraction;
  const startingCharge = input.startingCharge ?? 1;
  const triggers: LowChargeTrigger[] = [];
  let cumulativeAh = 0;
  input.steps.forEach((step, index) => {
    cumulativeAh += ((step.endTime - step.startTime) * step.amperes) / 60;
    const stateOfCharge = basisAh > 0 ? startingCharge - cumulativeAh / basisAh : 0;
    const stepCurrent = input.currentSteps?.[index]?.amperes ?? step.amperes;
    if (stepCurrent > LFP_LOW_CHARGE_WARNING_LEVEL_C * sizedSoFar && stateOfCharge < LFP_LOW_CHARGE_THRESHOLD) {
      triggers.push({ index, step, amperes: stepCurrent, cumulativeAh, stateOfCharge });
    }
  });
  if (triggers.length === 0) {
    return { ratingC: rating, warning: null, candidateAh: null, governingStepIndex: null };
  }
  let candidateAh: number | null = null;
  let governingStepIndex: number | null = null;
  if (rating !== null) {
    for (const trigger of triggers) {
      const currentLimit = (trigger.amperes * (1 + factors.designMargin.value)) / rating;
      const chargeLimit = trigger.cumulativeAh / (LOW_CHARGE_REMAINING_FRACTION * endOfLife * coldFraction);
      const candidate = Math.min(currentLimit, chargeLimit);
      if (candidateAh === null || candidate > candidateAh) {
        candidateAh = candidate;
        governingStepIndex = trigger.index;
      }
    }
  }
  return { ratingC: rating, warning: warningFor(triggers[0], sizedSoFar, rating, candidateAh), candidateAh, governingStepIndex };
}
