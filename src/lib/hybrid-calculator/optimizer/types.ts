/**
 * NSGA-II Multi-Objective Optimizer — Type Definitions
 *
 * EBATT-106 Sprint 1: All optimizer interfaces and types.
 * CostResult imported from EBATT-107 cost-model to avoid drift.
 */

import type {
  SimulationInput,
  SimulationSummary,
  ControlMode,
  PVCoupling,
} from '@/lib/hybrid-calculator/engine/types';

// Re-export CostResult from EBATT-107 cost-model (spec defines locally, we import to avoid drift)
export type { CostResult } from '@/lib/hybrid-calculator/cost-model/types';
import type { CostResult } from '@/lib/hybrid-calculator/cost-model/types';

// Re-export engine types used by consumers
export type { SimulationInput, SimulationSummary, ControlMode, PVCoupling };

// ── Decision Variables & Search Space ──────────────────────────────────

export type VariableType = 'continuous' | 'integer' | 'categorical';

export interface ContinuousVariable {
  type: 'continuous';
  name: string;
  min: number;
  max: number;
}

export interface IntegerVariable {
  type: 'integer';
  name: string;
  min: number;
  max: number;
  step: number;
}

export interface CategoricalVariable {
  type: 'categorical';
  name: string;
  values: (number | string)[];
}

export type DecisionVariable =
  | ContinuousVariable
  | IntegerVariable
  | CategoricalVariable;

export interface SearchSpace {
  variables: DecisionVariable[];
}

// ── Objectives & Constraints ───────────────────────────────────────────

export type ObjectiveDirection = 'minimize' | 'maximize';

export interface ObjectiveDefinition {
  name: string;
  direction: ObjectiveDirection;
  /** Extract objective value from simulation output + cost model */
  extract: (sim: SimulationSummary, costs?: CostResult) => number;
}

export type ConstraintOperator = '<=' | '>=' | '==';

export interface ConstraintDefinition {
  name: string;
  /** Extract constraint value from simulation output */
  extract: (sim: SimulationSummary, costs?: CostResult) => number;
  operator: ConstraintOperator;
  limit: number;
  /** Use P95 across seeds instead of mean (for reliability constraints) */
  useWorstCase?: boolean;
}

// ── Optimizer Configuration ────────────────────────────────────────────

export interface NSGAIIParams {
  /** Population size per generation (default: 100) */
  populationSize: number;
  /** Number of generations (default: 15) */
  generations: number;
  /** SBX crossover distribution index (default: 20) */
  crossoverEta: number;
  /** Polynomial mutation distribution index (default: 20) */
  mutationEta: number;
  /** Crossover probability (default: 0.9) */
  crossoverProbability: number;
  /** Mutation probability per variable (default: 1/numVariables) */
  mutationProbability: number;
}

export interface SamplingParams {
  /** Number of Latin Hypercube samples per discrete combo (default: 10) */
  samplesPerCombo: number;
}

export interface ValidationParams {
  /** Number of seeds for Monte Carlo validation (default: 15) */
  numSeeds: number;
  /** Max solutions to validate from Pareto front (default: 20) */
  maxSolutions: number;
}

export interface OptimizerConfig {
  searchSpace: SearchSpace;
  objectives: ObjectiveDefinition[];
  constraints: ConstraintDefinition[];
  nsga: NSGAIIParams;
  sampling: SamplingParams;
  validation: ValidationParams;
  /** Master RNG seed for optimizer reproducibility */
  masterSeed: number;
  /** Optional cost model function (provided by EBATT-107) */
  costModel?: (input: SimulationInput, sim: SimulationSummary) => CostResult;
}

// ── Individual & Population ────────────────────────────────────────────

/** A single candidate solution in the population */
export interface Individual {
  /** Decision variable values (matches searchSpace.variables order) */
  genes: (number | string)[];
  /** Objective function values (matches objectives order) */
  objectives: number[];
  /** Constraint violation values (0 = feasible) */
  constraintViolations: number[];
  /** Total constraint violation (sum of positive violations) */
  totalViolation: number;
  /** Whether all constraints are satisfied */
  feasible: boolean;
  /** Non-dominated sorting rank (0 = first front) */
  rank: number;
  /** Crowding distance within its front */
  crowdingDistance: number;
  /** Number of seeds used for evaluation */
  seedsUsed: number;
  /** Simulation summary (from last evaluation) */
  simSummary?: SimulationSummary;
  /** Cost result (if cost model provided) */
  costResult?: CostResult;
  /** Evaluation cache key */
  cacheKey?: string;
}

export type Population = Individual[];

// ── Results ────────────────────────────────────────────────────────────

/** Validated Pareto-optimal solution */
export interface ParetoSolution {
  /** Decision variable values */
  genes: (number | string)[];
  /** Variable names -> values for readability */
  design: Record<string, number | string>;
  /** Mean objective values across validation seeds */
  meanObjectives: Record<string, number>;
  /** P95 worst-case objective values */
  p95Objectives: Record<string, number>;
  /** Uncertainty bands (std dev) */
  stdObjectives: Record<string, number>;
  /** Full simulation summary (mean across seeds) */
  meanSummary: SimulationSummary;
  /** Scenario label if auto-classified */
  scenarioLabel?: string;
}

/** Curated scenario labels for auto-classification */
export type ScenarioLabel =
  | 'Lowest Cost'
  | 'Lowest Fuel'
  | 'Highest Reliability'
  | 'Balanced'
  | 'Budget Constrained'
  | 'Maximum Renewable';

export interface OptimizationProgress {
  stage: 'sampling' | 'evolving' | 'validating';
  /** Current generation (for evolving stage) */
  generation?: number;
  /** Total generations */
  totalGenerations?: number;
  /** Evaluations completed so far */
  evaluationsCompleted: number;
  /** Total evaluations budgeted */
  evaluationsBudgeted: number;
  /** Current Pareto front size */
  paretoSize: number;
  /** Elapsed time (ms) */
  elapsedMs: number;
}

export interface OptimizationResult {
  /** Pareto-optimal solutions, validated with Monte Carlo */
  paretoFront: ParetoSolution[];
  /** Auto-classified scenario recommendations */
  curatedScenarios: ParetoSolution[];
  /** Total simulation evaluations performed */
  totalEvaluations: number;
  /** Cache hit count */
  cacheHits: number;
  /** Total runtime (ms) */
  runtimeMs: number;
  /** Stage-level timing breakdown */
  stageTiming: {
    samplingMs: number;
    evolutionMs: number;
    validationMs: number;
  };
}

export type ProgressCallback = (progress: OptimizationProgress) => void;

export interface OptimizationOptions {
  /** Progress callback for UI updates */
  onProgress?: ProgressCallback;
}
