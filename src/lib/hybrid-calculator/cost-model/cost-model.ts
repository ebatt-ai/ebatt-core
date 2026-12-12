/**
 * Main Cost Model — EBATT-107 Sprint 1
 *
 * Computes full cost analysis for a hybrid energy system.
 * Function signature matches EBATT-106's optimizer interface:
 *   (input: SimulationInput, sim: SimulationSummary) => CostResult
 */

import type { SimulationInput, SimulationSummary } from '../engine/types';
import type { CostModelConfig, CostResult } from './types';
import { computeComponentCosts, computeAnnualOperatingCosts } from './component-costs';
import { computeLifecycleCost, computeLCOE } from './lifecycle';
import { DEFAULT_COST_CONFIG } from './defaults';

/**
 * Compute full cost analysis for a hybrid energy system.
 *
 * @param config - Cost parameters (use DEFAULT_COST_CONFIG or a regional preset)
 * @param input  - Simulation input (system design parameters)
 * @param sim    - Simulation summary (annual energy results)
 * @returns CostResult matching EBATT-106's expected interface
 */
export function computeCosts(
  config: CostModelConfig,
  input: SimulationInput,
  sim: SimulationSummary,
): CostResult {
  // 1. Capital expenditure
  const componentCosts = computeComponentCosts(input, config);

  // 2. Annual operating costs
  const annualOps = computeAnnualOperatingCosts(input, sim, config, componentCosts);

  // 3. Lifecycle NPV
  const lifecycleCost = computeLifecycleCost(
    componentCosts.totalCapex,
    annualOps.totalAnnual,
    componentCosts.batteryCapex,
    config,
  );

  // 4. LCOE
  const lcoe = computeLCOE(lifecycleCost, sim.totalEnergyDemand, config);

  return {
    lcoe,
    totalCapex: componentCosts.totalCapex,
    annualFuel: annualOps.fuel,
    annualOM: annualOps.totalOM,
    lifecycleCost,
  };
}

/**
 * Create a cost model function matching EBATT-106's optimizer signature.
 * Binds the config so the returned function takes only (input, sim).
 *
 * Usage:
 *   const costFn = createCostModelFn(myConfig);
 *   const result = costFn(simulationInput, simulationSummary);
 */
export function createCostModelFn(
  config: CostModelConfig = DEFAULT_COST_CONFIG,
): (input: SimulationInput, sim: SimulationSummary) => CostResult {
  return (input: SimulationInput, sim: SimulationSummary): CostResult =>
    computeCosts(config, input, sim);
}
