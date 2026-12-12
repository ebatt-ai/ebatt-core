/**
 * Sensitivity Analysis — EBATT-108 Sprint 3
 *
 * Lightweight LCOE recalculation from ParetoSolution design variables
 * and adjusted cost parameters. Uses computeLifecycleCost/computeLCOE
 * from the cost model lifecycle module.
 */

import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { CostModelConfig } from '@/lib/hybrid-calculator/cost-model/types';
import { computeLifecycleCost, computeLCOE } from '@/lib/hybrid-calculator/cost-model/lifecycle';
import type { ScenarioCardData } from './types';

/** User-adjustable parameters for sensitivity analysis. */
export interface SensitivityAdjustments {
  /** Fuel price in $/L */
  fuelPrice: number;
  /** PV cost per kWp ($) */
  pvCostPerKWp: number;
  /** Battery cost per kWh ($) */
  battCostPerKWh: number;
  /** Discount rate (fraction, e.g. 0.08) */
  discountRate: number;
}

/**
 * Recalculate LCOE for each Pareto solution with adjusted cost parameters.
 *
 * For each solution:
 * 1. Reconstruct capex from design variables × adjusted unit costs
 * 2. Compute annual fuel cost = fuelUsed × adjusted fuel price
 * 3. Compute annual O&M from base config percentages
 * 4. Call computeLifecycleCost() and computeLCOE() with adjusted discount rate
 *
 * Returns ScenarioCardData[] sorted by LCOE ascending.
 */
export function recalculateSensitivityLCOE(
  solutions: ParetoSolution[],
  baseCostConfig: CostModelConfig,
  adjustments: SensitivityAdjustments,
  batteryUnitV: number,
  batteryUnitAh: number,
): ScenarioCardData[] {
  const adjustedConfig: CostModelConfig = {
    ...baseCostConfig,
    pvCostPerKWp: adjustments.pvCostPerKWp,
    battCostPerKWh: adjustments.battCostPerKWh,
    discountRate: adjustments.discountRate,
  };

  const cards: ScenarioCardData[] = solutions.map((sol, i) => {
    const pvKWp = (sol.design['pvPeakKw'] as number) ?? 0;
    const nBatt = (sol.design['nBatt'] as number) ?? 0;
    const pGen = (sol.design['pGen'] as number) ?? 0;

    const battCapKwh = (nBatt * batteryUnitV * batteryUnitAh) / 1000;

    // Component capex
    const pvCapex = pvKWp * adjustments.pvCostPerKWp;
    const battCapex = battCapKwh * adjustments.battCostPerKWh;
    const genCapex = pGen * baseCostConfig.genCostPerKW;
    const equipmentCost = pvCapex + battCapex + genCapex;
    const totalCapex = equipmentCost * (1 + baseCostConfig.bosMultiplier);

    // Annual fuel cost (fuel price is separate from CostModelConfig)
    const fuelUsed = sol.meanSummary.generatorOutput?.fuelUsed ?? 0;
    const annualFuelCost = fuelUsed * adjustments.fuelPrice;

    // Annual O&M (runtime-based gen O&M omitted — no runtimeHours on SimulationSummary)
    const pvOM = pvCapex * baseCostConfig.pvOMPercent;
    const battOM = battCapex * baseCostConfig.battOMPercent;
    const genOM = genCapex * baseCostConfig.genOMPercent;
    const annualOperating = annualFuelCost + pvOM + battOM + genOM;

    // Lifecycle cost and LCOE
    const lifecycleCost = computeLifecycleCost(totalCapex, annualOperating, battCapex, adjustedConfig);
    const demand = sol.meanSummary.totalEnergyDemand;
    const lcoe = computeLCOE(lifecycleCost, demand, adjustedConfig);

    // Renewable fraction
    const pvTotal = sol.meanSummary.pvOutput?.totalPV ?? 0;
    const renewableFraction = demand > 0 ? (pvTotal / demand) * 100 : 0;

    return {
      index: i,
      label: sol.scenarioLabel ?? `Solution ${i + 1}`,
      lcoe,
      unsuppliedPercent: sol.meanSummary.unsuppliedPercent,
      renewableFraction,
      totalCapex,
      annualFuelCost,
      batteryCapacityKwh: battCapKwh,
      design: {
        pvPeakKw: pvKWp || undefined,
        nBatt: nBatt || undefined,
        pGen: pGen || undefined,
        controlMode: typeof sol.design['controlMode'] === 'number' ? sol.design['controlMode'] : undefined,
      },
    };
  });

  return cards.sort((a, b) => a.lcoe - b.lcoe);
}
