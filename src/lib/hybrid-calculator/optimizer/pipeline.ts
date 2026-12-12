/**
 * NSGA-II Optimization Pipeline — Stage A (Sampling) + Stage B (Evolution)
 *
 * EBATT-106 Sprint 3: Wires LHS sampling, evaluation, non-dominated sorting,
 * crowding distance, tournament selection, crossover, and mutation into a
 * complete multi-objective optimization pipeline.
 */

import type {
  Population,
  OptimizerConfig,
  SimulationInput,
  OptimizationResult,
  OptimizationOptions,
  ProgressCallback,
} from './types';
import { EvalCache } from './eval-cache';
import { latinHypercubeSample } from './lhs';
import { nonDominatedSort, assignCrowdingDistance, tournamentSelect } from './nsga2-core';
import { crossover, mutate } from './operators';
import { evaluateIndividual, countDiscreteCombos } from './evaluate';
import { mulberry32 } from '@/lib/hybrid-calculator/engine/prng';
import { stageC } from './validation';
import { classifyScenarios } from './scenarios';

// Re-export applyGenesToInput for consumers
export { applyGenesToInput } from './evaluate';

// ── Stage A: Feasibility Sampling ───────────────────────────────────────────

/**
 * Stage A: Latin Hypercube Sampling + evaluation + non-dominated sort + truncation.
 */
export function stageA(
  config: OptimizerConfig,
  baseInput: SimulationInput,
  cache: EvalCache,
  masterRng: () => number,
  onProgress?: ProgressCallback,
): Population {
  const combos = countDiscreteCombos(config);
  const nSamples = Math.min(
    combos * config.sampling.samplesPerCombo,
    1000,
  );

  const lhsSeed = Math.floor(masterRng() * 2 ** 32);
  const samples = latinHypercubeSample(config.searchSpace, nSamples, lhsSeed);

  const simSeed = Math.floor(masterRng() * 2 ** 32);
  const population: Population = [];

  for (let i = 0; i < samples.length; i++) {
    const individual = evaluateIndividual(
      samples[i], config, baseInput, simSeed, cache,
    );
    population.push(individual);

    if (onProgress && (i + 1) % 10 === 0) {
      onProgress({
        stage: 'sampling',
        evaluationsCompleted: i + 1,
        evaluationsBudgeted: nSamples,
        paretoSize: 0,
        elapsedMs: 0,
      });
    }
  }

  // Non-dominated sort
  const directions = config.objectives.map((o) => o.direction);
  const fronts = nonDominatedSort(population, directions);

  // Assign crowding distance per front
  for (const front of fronts) {
    assignCrowdingDistance(population, front, config.objectives.length);
  }

  // Truncate to populationSize: fill from front 0, break ties by crowding distance
  const selected: Population = [];
  for (const front of fronts) {
    if (selected.length >= config.nsga.populationSize) break;

    const remaining = config.nsga.populationSize - selected.length;
    if (front.length <= remaining) {
      for (const idx of front) selected.push(population[idx]);
    } else {
      const sorted = [...front].sort(
        (a, b) => population[b].crowdingDistance - population[a].crowdingDistance,
      );
      for (let i = 0; i < remaining; i++) {
        selected.push(population[sorted[i]]);
      }
    }
  }

  return selected;
}

// ── Stage B: NSGA-II Evolution ──────────────────────────────────────────────

/**
 * Stage B: NSGA-II evolution loop with tournament selection, SBX crossover,
 * polynomial mutation, and environmental selection.
 */
export function stageB(
  population: Population,
  config: OptimizerConfig,
  baseInput: SimulationInput,
  cache: EvalCache,
  masterRng: () => number,
  onProgress?: ProgressCallback,
): Population {
  const { generations, crossoverEta, mutationEta, crossoverProbability, mutationProbability } = config.nsga;
  const directions = config.objectives.map((o) => o.direction);
  let pop = [...population];

  for (let gen = 0; gen < generations; gen++) {
    const simSeed = Math.floor(masterRng() * 2 ** 32);
    const offspring: Population = [];

    // Generate offspring via tournament + crossover + mutation
    while (offspring.length < pop.length) {
      const p1 = tournamentSelect(pop, masterRng);
      const p2 = tournamentSelect(pop, masterRng);

      let childGenes1: (number | string)[];
      let childGenes2: (number | string)[];

      if (masterRng() < crossoverProbability) {
        [childGenes1, childGenes2] = crossover(
          p1.genes, p2.genes, config.searchSpace, crossoverEta, masterRng,
        );
      } else {
        childGenes1 = [...p1.genes];
        childGenes2 = [...p2.genes];
      }

      mutate(childGenes1, config.searchSpace, mutationEta, mutationProbability, masterRng);
      mutate(childGenes2, config.searchSpace, mutationEta, mutationProbability, masterRng);

      offspring.push(evaluateIndividual(childGenes1, config, baseInput, simSeed, cache));
      if (offspring.length < pop.length) {
        offspring.push(evaluateIndividual(childGenes2, config, baseInput, simSeed, cache));
      }
    }

    // Merge parent + offspring
    const combined = [...pop, ...offspring];

    // Non-dominated sort on combined
    const fronts = nonDominatedSort(combined, directions);
    for (const front of fronts) {
      assignCrowdingDistance(combined, front, config.objectives.length);
    }

    // Environmental selection: fill next generation from fronts
    const nextPop: Population = [];
    for (const front of fronts) {
      if (nextPop.length >= pop.length) break;

      const remaining = pop.length - nextPop.length;
      if (front.length <= remaining) {
        for (const idx of front) nextPop.push(combined[idx]);
      } else {
        const sorted = [...front].sort(
          (a, b) => combined[b].crowdingDistance - combined[a].crowdingDistance,
        );
        for (let i = 0; i < remaining; i++) {
          nextPop.push(combined[sorted[i]]);
        }
      }
    }

    pop = nextPop;

    if (onProgress) {
      const paretoFront = fronts[0] || [];
      onProgress({
        stage: 'evolving',
        generation: gen + 1,
        totalGenerations: generations,
        evaluationsCompleted: (gen + 1) * pop.length,
        evaluationsBudgeted: generations * pop.length,
        paretoSize: paretoFront.length,
        elapsedMs: 0,
      });
    }
  }

  return pop;
}

// ── Run Optimization (Top-Level Orchestrator) ──────────────────────────────

/**
 * Run the full NSGA-II optimization pipeline:
 * Stage A (LHS sampling) → Stage B (evolution) → Stage C (Monte Carlo validation)
 * → Scenario classification.
 *
 * Returns OptimizationResult with validated Pareto front and curated scenarios.
 */
export function runOptimization(
  config: OptimizerConfig,
  baseInput: SimulationInput,
  options?: OptimizationOptions,
): OptimizationResult {
  const startMs = Date.now();
  const masterRng = mulberry32(config.masterSeed);
  const cache = new EvalCache();

  // Stage A: Feasibility sampling
  const stageAStart = Date.now();
  const sampled = stageA(config, baseInput, cache, masterRng, options?.onProgress);
  const samplingMs = Date.now() - stageAStart;

  // Stage B: NSGA-II evolution
  const stageBStart = Date.now();
  const evolved = stageB(sampled, config, baseInput, cache, masterRng, options?.onProgress);
  const evolutionMs = Date.now() - stageBStart;

  // Extract front-0 individuals for validation
  const directions = config.objectives.map((o) => o.direction);
  const fronts = nonDominatedSort(evolved, directions);
  const front0Indices = fronts[0] || [];
  const paretoIndividuals = front0Indices.map((idx) => evolved[idx]);

  // Stage C: Monte Carlo validation
  const stageCStart = Date.now();
  const validated = stageC(
    paretoIndividuals, config, baseInput, cache, masterRng, options?.onProgress,
  );
  const validationMs = Date.now() - stageCStart;

  // Scenario classification
  const curated = classifyScenarios(validated, config);

  return {
    paretoFront: validated,
    curatedScenarios: curated,
    totalEvaluations: cache.size + cache.hits,
    cacheHits: cache.hits,
    runtimeMs: Date.now() - startMs,
    stageTiming: { samplingMs, evolutionMs, validationMs },
  };
}
