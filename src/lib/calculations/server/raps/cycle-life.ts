import "server-only";

import type {
  RapsCycleLifeCheck,
  RapsCycleLifeStatus,
  RapsSizingInput,
} from "@/lib/calculations/shared/raps-types";

const EPSILON = 1e-9;

function outcome(
  status: RapsCycleLifeStatus,
  detail: string,
  sizedDailyDepth: number,
  rating: RapsSizingInput["cycleLife"] | null,
  requiredCycles: number | null = null,
): RapsCycleLifeCheck {
  return { status, detail, requiredCycles, sizedDailyDepth, rating: rating ?? null };
}

/**
 * ADR-078 ruling 5 / AS/NZS 4509.2 cycle-life disclosure. The installed capacity
 * is settled before this call: `sizedDailyDepth = E / (installedAh × V)`. Absent
 * inputs and an under-rated depth are reported, never guessed; only a completed
 * comparison can be `ok` or `exceeded`.
 */
export function checkCycleLife(
  input: RapsSizingInput,
  installedAh: number,
  dailyEnergyWh: number,
  systemVoltage: number,
): RapsCycleLifeCheck {
  const sized = dailyEnergyWh / (installedAh * systemVoltage);
  const rating = input.cycleLife;
  if (rating === undefined) return outcome("not-checked", "cycle life: not checked", sized, null);
  if (rating.depthOfDischarge < sized - EPSILON) {
    return outcome(
      "not-covered",
      `cycle life: rating depth ${rating.depthOfDischarge.toFixed(2)} is below the sized daily depth ${sized.toFixed(2)}; not checked`,
      sized,
      rating,
    );
  }
  if (input.designLifeYears === undefined) {
    return outcome("not-checked", "cycle life: design life not entered", sized, rating);
  }
  const requiredCycles = input.designLifeYears * 365;
  const status = requiredCycles > rating.cycles ? "exceeded" : "ok";
  return outcome(
    status,
    `cycle life: design life ${input.designLifeYears} years requires ${requiredCycles} cycles; the ${rating.cycles}-cycle rating at depth ${rating.depthOfDischarge.toFixed(2)} ${status === "ok" ? "covers" : "does not cover"} it`,
    sized,
    rating,
    requiredCycles,
  );
}
