import "server-only";

import {
  RapsSizingInputError,
  type RapsDailyLoadStep,
} from "@/lib/calculations/shared/raps-types";

function assertFinite(value: number, name: string): void {
  if (!Number.isFinite(value)) {
    throw new RapsSizingInputError(`${name} must be a finite number`);
  }
}

/** Validates every step; contiguous steps (start === previous end) are legal. */
function validateSteps(steps: readonly RapsDailyLoadStep[]): void {
  steps.forEach((step, index) => {
    assertFinite(step.startMinute, `dailyLoad[${index}].startMinute`);
    assertFinite(step.endMinute, `dailyLoad[${index}].endMinute`);
    assertFinite(step.watts, `dailyLoad[${index}].watts`);
    if (step.endMinute <= step.startMinute) {
      throw new RapsSizingInputError(
        `dailyLoad[${index}].endMinute must be after its startMinute`,
      );
    }
    if (step.watts <= 0) {
      throw new RapsSizingInputError(`dailyLoad[${index}].watts must be positive`);
    }
  });

  const sorted = [...steps].sort((a, b) => a.startMinute - b.startMinute);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index].startMinute < sorted[index - 1].endMinute) {
      throw new RapsSizingInputError(`dailyLoad step ${index} overlaps the previous step`);
    }
  }
}

/** Daily DC energy in Wh: sum of watts × minutes / 60 over the load profile. */
export function dailyEnergyWh(steps: readonly RapsDailyLoadStep[]): number {
  validateSteps(steps);
  return steps.reduce(
    (total, step) => total + (step.watts * (step.endMinute - step.startMinute)) / 60,
    0,
  );
}
