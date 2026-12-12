/**
 * Individual Evaluation — Gene Decoding + Simulation + Objective Extraction
 *
 * EBATT-106 Sprint 3: Extracted from pipeline.ts per Fallback B (300-line gate).
 * Used by stageA and stageB in pipeline.ts.
 */

import type {
  Individual,
  OptimizerConfig,
  SimulationInput,
  SimulationSummary,
} from './types';
import type { CostResult } from '@/lib/hybrid-calculator/cost-model/types';
import type { EvalCache } from './eval-cache';
import { decodeGenes } from './operators';
import { runSimulation } from '@/lib/hybrid-calculator/engine';

/**
 * Count total discrete variable combinations for Stage A sample sizing.
 * Caps at 100,000 to prevent explosion.
 */
export function countDiscreteCombos(config: OptimizerConfig): number {
  let combos = 1;
  for (const v of config.searchSpace.variables) {
    if (v.type === 'integer') {
      const steps = Math.floor((v.max - v.min) / v.step) + 1;
      combos *= steps;
    } else if (v.type === 'categorical') {
      combos *= v.values.length;
    }
    if (combos > 100_000) return 100_000;
  }
  return combos;
}

/**
 * Deep-clone base SimulationInput and apply decoded gene overrides.
 */
export function applyGenesToInput(
  base: SimulationInput,
  decoded: Record<string, number | string>,
): SimulationInput {
  const input: SimulationInput = JSON.parse(JSON.stringify(base));

  for (const [key, value] of Object.entries(decoded)) {
    switch (key) {
      case 'pvPeakKw':
        if (input.pv) input.pv.pStc = (value as number) * 1000;
        break;
      case 'nBatt':
        if (input.battery) input.battery.nBatt = value as number;
        break;
      case 'nGen':
        if (input.generator) input.generator.nGen = value as number;
        break;
      case 'pGen':
        if (input.generator) input.generator.pGen = value as number;
        break;
      case 'controlMode':
        input.system.controlMode = value as 1 | 2 | 3 | 4;
        break;
      case 'pvCoupling':
        if (input.pv) input.pv.pvCoupling = value as 'AC' | 'DC';
        break;
    }
  }

  return input;
}

/**
 * Evaluate a single individual: decode genes, run simulation, extract objectives.
 */
export function evaluateIndividual(
  genes: (number | string)[],
  config: OptimizerConfig,
  baseInput: SimulationInput,
  seed: number,
  cache: EvalCache,
): Individual {
  const decoded = decodeGenes(genes, config.searchSpace);
  const input = applyGenesToInput(baseInput, decoded);
  input.seed = seed;

  let summary: SimulationSummary;
  let costResult: CostResult | undefined;

  const cached = cache.get(genes, seed);
  if (cached) {
    summary = cached.summary;
    costResult = cached.costResult;
  } else {
    try {
      const result = runSimulation(input);
      summary = result.summary;

      if (config.costModel) {
        costResult = config.costModel(input, summary);
      }

      cache.set(genes, seed, { summary, costResult });
    } catch {
      return makeInfeasibleIndividual(genes, config);
    }
  }

  const objectives = config.objectives.map((obj) => {
    const val = obj.extract(summary, costResult);
    return isFinite(val) ? val : (obj.direction === 'minimize' ? 1e18 : -1e18);
  });

  const constraintViolations = config.constraints.map((c) => {
    const val = c.extract(summary, costResult);
    switch (c.operator) {
      case '<=': return Math.max(0, val - c.limit);
      case '>=': return Math.max(0, c.limit - val);
      case '==': return Math.abs(val - c.limit);
    }
  });

  const totalViolation = constraintViolations.reduce((s, v) => s + v, 0);

  return {
    genes: [...genes],
    objectives,
    constraintViolations,
    totalViolation,
    feasible: totalViolation === 0,
    rank: 0,
    crowdingDistance: 0,
    seedsUsed: 1,
    simSummary: summary,
    costResult,
  };
}

function makeInfeasibleIndividual(
  genes: (number | string)[],
  config: OptimizerConfig,
): Individual {
  return {
    genes: [...genes],
    objectives: config.objectives.map((obj) =>
      obj.direction === 'minimize' ? 1e18 : -1e18
    ),
    constraintViolations: config.constraints.map(() => 1e18),
    totalViolation: Infinity,
    feasible: false,
    rank: 0,
    crowdingDistance: 0,
    seedsUsed: 1,
  };
}
