/**
 * Cost Model — EBATT-107 Sprint 1
 *
 * Barrel exports for hybrid energy system cost analysis.
 */

// Main API
export { computeCosts, createCostModelFn } from './cost-model';

// Component calculators
export {
  computeComponentCosts,
  computeAnnualOperatingCosts,
  computePVCapex,
  computeBatteryCapex,
  computeGeneratorCapex,
  estimateBatteryCapacityKWh,
  estimateGeneratorRuntimeHours,
} from './component-costs';

// Lifecycle / LCOE
export {
  computeLifecycleCost,
  computeLCOE,
  computeBatteryReplacementNPV,
  getBatteryReplacementYears,
  discountFactor,
  presentValueAnnuity,
} from './lifecycle';

// Defaults
export {
  DEFAULT_COST_CONFIG,
  REGIONAL_PRESETS,
  getRegionalConfig,
} from './defaults';

// Schemas
export { costAnalysisRequestSchema } from './schemas';
export type { CostAnalysisRequest } from './schemas';

// Types
export type {
  CostResult,
  CostModelConfig,
  ComponentCosts,
  AnnualOperatingCosts,
  RegionalCostPreset,
} from './types';

// EBATT-227 Sprint 1 — country-level cost benchmarks
export type {
  CostTechnology,
  CostConfidence,
  CostLayer,
  CostBenchmarkRow,
  CostAttribution,
  ResolvedCostConfig,
  ResolveCostConfigArgs,
} from './cost-data-types';

export { listBenchmarks } from './queries';
export type { ListBenchmarksArgs } from './queries';

// EBATT-227 Sprint 2 — layered cost resolver
export {
  resolveCostConfig,
  lookupVendorPrice,
  normaliseRegionCode,
} from './cost-data-service';
