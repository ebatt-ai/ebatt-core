import "server-only";

import type {
  LithiumCurrentCheck,
  LithiumCurrentRun,
  LithiumLoadStep,
  LithiumShortTimeTier,
  LithiumSizingInput,
} from "@/lib/calculations/shared/lithium-sizing-types";

const EPSILON = 1e-9;

/** Longest joined run at or above `currentA`; gaps below `recoverySeconds` join. */
export function joinedRunSeconds(steps: readonly LithiumLoadStep[], currentA: number, recoverySeconds: number): number {
  let longest = 0;
  let current = 0;
  let lastEndSeconds: number | null = null;
  for (const step of steps) {
    if (step.amperes < currentA - EPSILON) continue;
    const startSeconds = step.startTime * 60;
    const endSeconds = step.endTime * 60;
    if (current > 0 && lastEndSeconds !== null) {
      const gap = startSeconds - lastEndSeconds;
      if (gap > EPSILON && gap >= recoverySeconds - EPSILON) {
        longest = Math.max(longest, current);
        current = 0;
      } else {
        current += Math.max(0, gap);
      }
    }
    current += endSeconds - startSeconds;
    lastEndSeconds = endSeconds;
  }
  return Math.max(longest, current);
}

function buildRun(amperes: number, runSeconds: number, ratingC: number, tier: LithiumShortTimeTier | null, designMargin: number): LithiumCurrentRun {
  return { amperes, runSeconds, tierDurationSeconds: tier === null ? null : tier.durationSeconds, ratingC, ratedAh: (amperes * (1 + designMargin)) / ratingC };
}

/** Highest-C tier whose duration covers the run; ties keep the first entered. */
function highestCoveringTier(tiers: readonly LithiumShortTimeTier[], runSeconds: number): LithiumShortTimeTier | null {
  let best: LithiumShortTimeTier | null = null;
  for (const tier of tiers) {
    if (runSeconds > tier.durationSeconds + EPSILON) continue;
    if (best === null || tier.cRating > best.cRating) best = tier;
  }
  return best;
}

function runWithExplicitRecovery(steps: readonly LithiumLoadStep[], amperes: number, input: LithiumSizingInput, recoverySeconds: number): LithiumCurrentRun {
  const runSeconds = joinedRunSeconds(steps, amperes, recoverySeconds);
  const tier = highestCoveringTier(input.factors.shortTimeTiers.value, runSeconds);
  const ratingC = tier === null ? input.factors.continuousC.value : tier.cRating;
  return buildRun(amperes, runSeconds, ratingC, tier, input.factors.designMargin.value);
}

function runWithDefaultRecovery(steps: readonly LithiumLoadStep[], amperes: number, input: LithiumSizingInput): LithiumCurrentRun {
  const tiers = input.factors.shortTimeTiers.value;
  let best: { tier: LithiumShortTimeTier; runSeconds: number } | null = null;
  for (const tier of tiers) {
    const runSeconds = joinedRunSeconds(steps, amperes, tier.durationSeconds);
    if (runSeconds > tier.durationSeconds + EPSILON) continue;
    if (best === null || tier.cRating > best.tier.cRating) best = { tier, runSeconds };
  }
  if (best !== null) {
    return buildRun(amperes, best.runSeconds, best.tier.cRating, best.tier, input.factors.designMargin.value);
  }
  const fallbackGap = tiers.reduce((longest, tier) => Math.max(longest, tier.durationSeconds), 0);
  const runSeconds = joinedRunSeconds(steps, amperes, fallbackGap);
  return buildRun(amperes, runSeconds, input.factors.continuousC.value, null, input.factors.designMargin.value);
}

/** One run per distinct step current, first-appearance order (spec §2.3). */
export function sizeLithiumCurrents(input: LithiumSizingInput): LithiumCurrentCheck {
  const recoverySeconds = input.factors.recoverySeconds.value;
  const currents: number[] = [];
  for (const step of input.steps) {
    if (!currents.includes(step.amperes)) currents.push(step.amperes);
  }
  const runs = currents.map((amperes) =>
    recoverySeconds === null
      ? runWithDefaultRecovery(input.steps, amperes, input)
      : runWithExplicitRecovery(input.steps, amperes, input, recoverySeconds),
  );
  const governingRun = runs.reduce<LithiumCurrentRun | null>(
    (best, run) => (best === null || run.ratedAh > best.ratedAh ? run : best),
    null,
  );
  return { runs, governingRun, ratedAh: governingRun === null ? 0 : governingRun.ratedAh };
}
