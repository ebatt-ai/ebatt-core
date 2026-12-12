/**
 * Optimization Presets — EBATT-108 Sprint 1
 *
 * Defines OptimizerConfig presets for the hybrid calculator optimizer.
 * Each preset specifies search space, objectives, constraints, and NSGA-II params.
 */

import type {
  OptimizerConfig,
  ObjectiveDefinition,
  ConstraintDefinition,
  SearchSpace,
  SimulationInput,
  SimulationSummary,
} from './types';
import type { CostResult } from '@/lib/hybrid-calculator/cost-model/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import { createCostModelFn } from '@/lib/hybrid-calculator/cost-model';

export type OptimizationPreset = 'economy' | 'reliability' | 'balanced';

// ── Objectives ─────────────────────────────────────────────────────────

const OBJ_LCOE: ObjectiveDefinition = {
  name: 'lcoe',
  direction: 'minimize',
  extract: (_sim: SimulationSummary, costs?: CostResult): number => costs?.lcoe ?? Infinity,
};

const OBJ_UNSUPPLIED: ObjectiveDefinition = {
  name: 'unsuppliedPercent',
  direction: 'minimize',
  extract: (sim: SimulationSummary): number => sim.unsuppliedPercent,
};

const OBJ_RENEWABLE: ObjectiveDefinition = {
  name: 'renewableFraction',
  direction: 'maximize',
  extract: (sim: SimulationSummary): number => {
    const pvTotal = sim.pvOutput?.totalPV ?? 0;
    return sim.totalEnergyDemand > 0 ? pvTotal / sim.totalEnergyDemand : 0;
  },
};

// ── Constraints ────────────────────────────────────────────────────────

export interface ConstraintInputs {
  maxUnsuppliedPercent: number;
  minRenewableFraction: number;
  maxCapexBudget: number | null;
}

export const DEFAULT_CONSTRAINTS: ConstraintInputs = {
  maxUnsuppliedPercent: 5,
  minRenewableFraction: 0,
  maxCapexBudget: null,
};

function buildConstraints(inputs: ConstraintInputs): ConstraintDefinition[] {
  const constraints: ConstraintDefinition[] = [
    {
      name: 'maxUnsupplied',
      extract: (sim: SimulationSummary): number => sim.unsuppliedPercent,
      operator: '<=',
      limit: inputs.maxUnsuppliedPercent,
    },
  ];

  if (inputs.minRenewableFraction > 0) {
    constraints.push({
      name: 'minRenewable',
      extract: (sim: SimulationSummary): number => {
        const pvTotal = sim.pvOutput?.totalPV ?? 0;
        return sim.totalEnergyDemand > 0 ? pvTotal / sim.totalEnergyDemand : 0;
      },
      operator: '>=',
      limit: inputs.minRenewableFraction,
    });
  }

  if (inputs.maxCapexBudget !== null && inputs.maxCapexBudget > 0) {
    constraints.push({
      name: 'maxCapex',
      extract: (_sim: SimulationSummary, costs?: CostResult): number =>
        costs?.totalCapex ?? Infinity,
      operator: '<=',
      limit: inputs.maxCapexBudget,
    });
  }

  return constraints;
}

// ── Search Space ───────────────────────────────────────────────────────

function buildSearchSpace(baseInput: SimulationInput): SearchSpace {
  const variables: SearchSpace['variables'] = [];

  if (baseInput.pv) {
    const basePvKw = baseInput.pv.pStc / 1000;
    variables.push({
      type: 'continuous',
      name: 'pvPeakKw',
      min: Math.max(0.5, basePvKw * 0.3),
      max: basePvKw * 3,
    });
  }

  if (baseInput.battery) {
    variables.push({
      type: 'integer',
      name: 'nBatt',
      min: 1,
      max: Math.max(4, (baseInput.battery.nBatt ?? 1) * 3),
      step: 1,
    });
  }

  if (baseInput.generator) {
    variables.push({
      type: 'continuous',
      name: 'pGen',
      min: Math.max(1, baseInput.generator.pGen * 0.3),
      max: baseInput.generator.pGen * 3,
    });
  }

  if (baseInput.generator && (baseInput.battery || baseInput.pv)) {
    variables.push({
      type: 'categorical',
      name: 'controlMode',
      values: [1, 2, 3, 4],
    });
  }

  return { variables };
}

// ── Preset Configurations ──────────────────────────────────────────────

interface PresetParams {
  objectives: ObjectiveDefinition[];
  constraintOverrides?: Partial<ConstraintInputs>;
  populationSize: number;
  generations: number;
}

const PRESET_PARAMS: Record<OptimizationPreset, PresetParams> = {
  economy: {
    objectives: [OBJ_LCOE, OBJ_UNSUPPLIED],
    populationSize: 60,
    generations: 12,
  },
  reliability: {
    objectives: [OBJ_UNSUPPLIED, OBJ_LCOE],
    constraintOverrides: { maxUnsuppliedPercent: 2 },
    populationSize: 60,
    generations: 12,
  },
  balanced: {
    objectives: [OBJ_LCOE, OBJ_UNSUPPLIED, OBJ_RENEWABLE],
    populationSize: 80,
    generations: 15,
  },
};

/**
 * Build a complete OptimizerConfig from a preset, base simulation input,
 * cost config, and optional constraint overrides.
 */
export function buildOptimizerConfig(
  preset: OptimizationPreset,
  baseInput: SimulationInput,
  costConfig: CostModelConfig,
  constraints: ConstraintInputs = DEFAULT_CONSTRAINTS,
): OptimizerConfig {
  const params = PRESET_PARAMS[preset];
  const mergedConstraints: ConstraintInputs = {
    ...constraints,
    ...params.constraintOverrides,
  };

  const numVars = buildSearchSpace(baseInput).variables.length;

  return {
    searchSpace: buildSearchSpace(baseInput),
    objectives: params.objectives,
    constraints: buildConstraints(mergedConstraints),
    nsga: {
      populationSize: params.populationSize,
      generations: params.generations,
      crossoverEta: 20,
      mutationEta: 20,
      crossoverProbability: 0.9,
      mutationProbability: numVars > 0 ? 1 / numVars : 0.25,
    },
    sampling: {
      samplesPerCombo: 8,
    },
    validation: {
      numSeeds: 10,
      maxSolutions: 15,
    },
    masterSeed: 42,
    costModel: createCostModelFn(costConfig),
  };
}
