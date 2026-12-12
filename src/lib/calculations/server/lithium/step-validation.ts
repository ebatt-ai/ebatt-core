import "server-only";

import {
  LithiumSizingInputError,
  type LithiumLoadStep,
} from "@/lib/calculations/shared/lithium-sizing-types";

export function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new LithiumSizingInputError(`${name} must be a finite number`);
  }
}

/** `listName` keeps every error message naming the list the caller passed. */
export function validateSteps(
  steps: readonly LithiumLoadStep[],
  listName = "steps",
): void {
  let previousEnd: number | null = null;
  steps.forEach((step, index) => {
    assertFinite(step.startTime, `${listName}[${index}].startTime`);
    assertFinite(step.endTime, `${listName}[${index}].endTime`);
    assertFinite(step.amperes, `${listName}[${index}].amperes`);
    if (step.endTime <= step.startTime) {
      throw new LithiumSizingInputError(
        `${listName}[${index}].endTime must be after its startTime`,
      );
    }
    if (step.amperes < 0) {
      throw new LithiumSizingInputError(`${listName}[${index}].amperes must not be negative`);
    }
    if (previousEnd !== null && step.startTime < previousEnd) {
      throw new LithiumSizingInputError(`${listName}[${index}] overlaps or is out of time order`);
    }
    previousEnd = step.endTime;
  });
}

/**
 * ADR-077 ruling 4: `currentSteps` is the same duty cycle converted at another
 * voltage, so it must have the same length and the same boundaries as `steps`.
 */
export function validateCurrentSteps(
  steps: readonly LithiumLoadStep[],
  currentSteps: readonly LithiumLoadStep[],
): void {
  validateSteps(currentSteps, "currentSteps");
  if (currentSteps.length !== steps.length) {
    throw new LithiumSizingInputError(
      `currentSteps must have the same length as steps (${steps.length}), got ${currentSteps.length}`,
    );
  }
  currentSteps.forEach((current, index) => {
    const step = steps[index];
    if (current.startTime !== step.startTime || current.endTime !== step.endTime) {
      throw new LithiumSizingInputError(
        `currentSteps[${index}].startTime and endTime must match steps[${index}]`,
      );
    }
  });
}
