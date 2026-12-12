/**
 * Scenario Classification — Auto-label Pareto-optimal solutions
 *
 * EBATT-106 Sprint 4: Identifies curated scenarios from the validated Pareto
 * front: Lowest Cost, Lowest Fuel, Highest Reliability, Balanced, Maximum Renewable.
 */

import type { ParetoSolution, OptimizerConfig, ScenarioLabel } from './types';

/**
 * Auto-classify Pareto solutions into named scenarios.
 * Each solution is assigned at most one label (no duplicates).
 *
 * Labels assigned in priority order:
 * 1. Lowest Cost — minimum mean LCOE (only if cost model provided)
 * 2. Lowest Fuel — minimum generator fuel usage
 * 3. Highest Reliability — minimum P95 unsupplied %
 * 4. Maximum Renewable — maximum PV fraction of total demand
 * 5. Balanced — minimum normalized Euclidean distance to ideal point
 */
export function classifyScenarios(
  solutions: ParetoSolution[],
  config: OptimizerConfig,
): ParetoSolution[] {
  if (solutions.length === 0) return [];

  const used = new Set<number>();
  const labeled: ParetoSolution[] = [];

  function pickBest(
    label: ScenarioLabel,
    scoreFn: (sol: ParetoSolution) => number,
    lower: boolean,
  ): void {
    let bestIdx = -1;
    let bestScore = lower ? Infinity : -Infinity;

    for (let i = 0; i < solutions.length; i++) {
      if (used.has(i)) continue;
      const score = scoreFn(solutions[i]);
      if (!isFinite(score)) continue;
      if (lower ? score < bestScore : score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0) {
      used.add(bestIdx);
      labeled.push({ ...solutions[bestIdx], scenarioLabel: label });
    }
  }

  // 1. Lowest Cost — only if cost model exists and LCOE objective is defined
  const hasCostModel = config.costModel !== undefined;
  const hasLcoeObjective = config.objectives.some((o) => o.name === 'lcoe');
  if (hasCostModel && hasLcoeObjective) {
    pickBest('Lowest Cost', (sol) => sol.meanObjectives['lcoe'] ?? Infinity, true);
  }

  // 2. Lowest Fuel — minimum generator fuel usage from mean summary
  pickBest('Lowest Fuel', (sol) => sol.meanSummary.generatorOutput?.fuelUsed ?? Infinity, true);

  // 3. Highest Reliability — minimum P95 unsupplied percent
  pickBest('Highest Reliability', (sol) => {
    return sol.p95Objectives['unsuppliedPercent'] ?? sol.meanSummary.unsuppliedPercent;
  }, true);

  // 4. Maximum Renewable — maximum PV fraction of demand
  pickBest('Maximum Renewable', (sol) => {
    const pvUseful = sol.meanSummary.pvOutput?.usefulPV ?? 0;
    const demand = sol.meanSummary.totalEnergyDemand;
    return demand > 0 ? pvUseful / demand : 0;
  }, false);

  // 5. Balanced — minimum normalized Euclidean distance to ideal point
  const ideal = computeIdealPoint(solutions, config);
  const ranges = computeObjectiveRanges(solutions, config);

  pickBest('Balanced', (sol) => {
    let sumSq = 0;
    for (const obj of config.objectives) {
      const val = sol.meanObjectives[obj.name] ?? 0;
      const idealVal = ideal[obj.name] ?? 0;
      const range = ranges[obj.name] ?? 1;
      if (range === 0) continue;
      const normalized = (val - idealVal) / range;
      sumSq += normalized ** 2;
    }
    return Math.sqrt(sumSq);
  }, true);

  return labeled;
}

/** Compute ideal point: best value per objective across all solutions. */
function computeIdealPoint(
  solutions: ParetoSolution[],
  config: OptimizerConfig,
): Record<string, number> {
  const ideal: Record<string, number> = {};
  for (const obj of config.objectives) {
    const vals = solutions
      .map((s) => s.meanObjectives[obj.name])
      .filter((v) => v !== undefined && isFinite(v));
    if (vals.length === 0) continue;
    ideal[obj.name] = obj.direction === 'minimize'
      ? Math.min(...vals)
      : Math.max(...vals);
  }
  return ideal;
}

/** Compute range (max - min) per objective for normalization. */
function computeObjectiveRanges(
  solutions: ParetoSolution[],
  config: OptimizerConfig,
): Record<string, number> {
  const ranges: Record<string, number> = {};
  for (const obj of config.objectives) {
    const vals = solutions
      .map((s) => s.meanObjectives[obj.name])
      .filter((v) => v !== undefined && isFinite(v));
    if (vals.length === 0) {
      ranges[obj.name] = 1;
      continue;
    }
    ranges[obj.name] = Math.max(...vals) - Math.min(...vals);
  }
  return ranges;
}
