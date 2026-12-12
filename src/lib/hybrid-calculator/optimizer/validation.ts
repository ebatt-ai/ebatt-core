/**
 * Stage C — Monte Carlo Validation of Pareto-Front Solutions
 *
 * EBATT-106 Sprint 4: Re-evaluates Pareto-optimal individuals with multiple
 * RNG seeds to compute mean/P95/stddev per objective, producing validated
 * ParetoSolution[] with uncertainty bands.
 */

import type {
  Individual,
  OptimizerConfig,
  SimulationInput,
  SimulationSummary,
  ParetoSolution,
  ProgressCallback,
} from './types';
import type { EvalCache } from './eval-cache';
import { evaluateIndividual } from './evaluate';
import { decodeGenes } from './operators';

// ── Helpers ────────────────────────────────────────────────────────────────

/** Sample standard deviation (Bessel-corrected). Returns 0 for n <= 1. */
export function standardDeviation(values: number[]): number {
  const n = values.length;
  if (n <= 1) return 0;
  const mean = values.reduce((s, v) => s + v, 0) / n;
  const sumSqDiff = values.reduce((s, v) => s + (v - mean) ** 2, 0);
  return Math.sqrt(sumSqDiff / (n - 1));
}

/**
 * Arithmetic mean of SimulationSummary fields across multiple seed evaluations.
 * Optional fields (pvOutput, batterySupplied, generatorOutput) are averaged
 * only across summaries where they are present; absent in all → undefined.
 */
export function averageSummaries(summaries: SimulationSummary[]): SimulationSummary {
  const n = summaries.length;
  if (n === 0) {
    return { totalEnergyDemand: 0, energyUnsupplied: 0, unsuppliedPercent: 0 };
  }

  const totalEnergyDemand = summaries.reduce((s, v) => s + v.totalEnergyDemand, 0) / n;
  const energyUnsupplied = summaries.reduce((s, v) => s + v.energyUnsupplied, 0) / n;
  const unsuppliedPercent = summaries.reduce((s, v) => s + v.unsuppliedPercent, 0) / n;

  const result: SimulationSummary = { totalEnergyDemand, energyUnsupplied, unsuppliedPercent };

  // Average pvOutput across summaries that have it
  const pvSummaries = summaries.filter((s) => s.pvOutput !== undefined);
  if (pvSummaries.length > 0) {
    const pn = pvSummaries.length;
    result.pvOutput = {
      totalGHI: pvSummaries.reduce((s, v) => s + v.pvOutput!.totalGHI, 0) / pn,
      totalIncident: pvSummaries.reduce((s, v) => s + v.pvOutput!.totalIncident, 0) / pn,
      totalPV: pvSummaries.reduce((s, v) => s + v.pvOutput!.totalPV, 0) / pn,
      usefulPV: pvSummaries.reduce((s, v) => s + v.pvOutput!.usefulPV, 0) / pn,
      excessPV: pvSummaries.reduce((s, v) => s + v.pvOutput!.excessPV, 0) / pn,
    };
  }

  // Average batterySupplied
  const battSummaries = summaries.filter((s) => s.batterySupplied !== undefined);
  if (battSummaries.length > 0) {
    result.batterySupplied = battSummaries.reduce((s, v) => s + v.batterySupplied!, 0) / battSummaries.length;
  }

  // Average generatorOutput
  const genSummaries = summaries.filter((s) => s.generatorOutput !== undefined);
  if (genSummaries.length > 0) {
    const gn = genSummaries.length;
    result.generatorOutput = {
      loadSupplied: genSummaries.reduce((s, v) => s + v.generatorOutput!.loadSupplied, 0) / gn,
      excessGen: genSummaries.reduce((s, v) => s + v.generatorOutput!.excessGen, 0) / gn,
      fuelUsed: genSummaries.reduce((s, v) => s + v.generatorOutput!.fuelUsed, 0) / gn,
    };
  }

  return result;
}

/** Compute P95 value from a sorted-ascending array (index = floor(n * 0.95)). */
function p95(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(Math.floor(sorted.length * 0.95), sorted.length - 1);
  return sorted[idx];
}

// ── Stage C: Monte Carlo Validation ────────────────────────────────────────

/**
 * Stage C: Validate Pareto-front individuals by re-evaluating each with
 * multiple RNG seeds. Computes mean/P95/stddev per objective.
 *
 * @param paretoIndividuals - Front-0 individuals from stageB
 * @param config - Optimizer config (validation.numSeeds, validation.maxSolutions)
 * @param baseInput - Base simulation input
 * @param cache - Evaluation cache (shared with stages A/B)
 * @param masterRng - Master RNG for seed generation
 * @param onProgress - Optional progress callback
 * @returns Validated ParetoSolution array
 */
export function stageC(
  paretoIndividuals: Individual[],
  config: OptimizerConfig,
  baseInput: SimulationInput,
  cache: EvalCache,
  masterRng: () => number,
  onProgress?: ProgressCallback,
): ParetoSolution[] {
  const { numSeeds, maxSolutions } = config.validation;
  const toValidate = paretoIndividuals.slice(0, maxSolutions);
  const results: ParetoSolution[] = [];

  // Pre-generate seeds for reproducibility
  const seeds: number[] = [];
  for (let s = 0; s < numSeeds; s++) {
    seeds.push(Math.floor(masterRng() * 2 ** 32));
  }

  for (let i = 0; i < toValidate.length; i++) {
    const individual = toValidate[i];
    const perSeedObjectives: number[][] = config.objectives.map(() => []);
    const perSeedSummaries: SimulationSummary[] = [];

    for (let s = 0; s < numSeeds; s++) {
      const evaluated = evaluateIndividual(
        individual.genes, config, baseInput, seeds[s], cache,
      );

      for (let o = 0; o < config.objectives.length; o++) {
        perSeedObjectives[o].push(evaluated.objectives[o]);
      }

      if (evaluated.simSummary) {
        perSeedSummaries.push(evaluated.simSummary);
      }
    }

    const meanObjectives: Record<string, number> = {};
    const p95Objectives: Record<string, number> = {};
    const stdObjectives: Record<string, number> = {};

    for (let o = 0; o < config.objectives.length; o++) {
      const name = config.objectives[o].name;
      const vals = perSeedObjectives[o];
      meanObjectives[name] = vals.reduce((s, v) => s + v, 0) / vals.length;
      p95Objectives[name] = p95(vals);
      stdObjectives[name] = standardDeviation(vals);
    }

    const decoded = decodeGenes(individual.genes, config.searchSpace);
    const meanSummary = averageSummaries(perSeedSummaries);

    results.push({
      genes: [...individual.genes],
      design: decoded,
      meanObjectives,
      p95Objectives,
      stdObjectives,
      meanSummary,
    });

    if (onProgress) {
      onProgress({
        stage: 'validating',
        evaluationsCompleted: (i + 1) * numSeeds,
        evaluationsBudgeted: toValidate.length * numSeeds,
        paretoSize: results.length,
        elapsedMs: 0,
      });
    }
  }

  return results;
}
