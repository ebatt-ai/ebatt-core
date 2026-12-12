/**
 * NSGA-II Multi-Objective Optimizer — Module Index
 *
 * EBATT-106: Barrel exports for the hybrid energy system optimizer.
 */

// Top-level orchestrator
export { runOptimization } from './pipeline';

// Pipeline stages
export { stageA, stageB } from './pipeline';
export { stageC, standardDeviation, averageSummaries } from './validation';

// Scenario classification
export { classifyScenarios } from './scenarios';

// Evaluation + operators
export { evaluateIndividual, applyGenesToInput, countDiscreteCombos } from './evaluate';
export { crossover, mutate, decodeGenes } from './operators';

// NSGA-II core
export { nonDominatedSort, assignCrowdingDistance, tournamentSelect } from './nsga2-core';

// LHS sampling
export { latinHypercubeSample } from './lhs';

// Cache
export { EvalCache } from './eval-cache';

// Types
export type {
  Individual,
  Population,
  DecisionVariable,
  ContinuousVariable,
  IntegerVariable,
  CategoricalVariable,
  SearchSpace,
  ObjectiveDefinition,
  ObjectiveDirection,
  ConstraintDefinition,
  ConstraintOperator,
  NSGAIIParams,
  SamplingParams,
  ValidationParams,
  OptimizerConfig,
  ParetoSolution,
  ScenarioLabel,
  OptimizationProgress,
  OptimizationResult,
  ProgressCallback,
  OptimizationOptions,
  VariableType,
  SimulationInput,
  SimulationSummary,
  CostResult,
} from './types';
