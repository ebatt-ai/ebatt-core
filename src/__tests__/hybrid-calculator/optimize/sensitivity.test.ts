/**
 * EBATT-108 Sprint 3 — Sensitivity Analysis Tests
 */

import { describe, it, expect } from 'vitest';
import { recalculateSensitivityLCOE } from '@/app/hybrid-calculator/optimize/sensitivity';
import type { SensitivityAdjustments } from '@/app/hybrid-calculator/optimize/sensitivity';
import { DEFAULT_COST_CONFIG } from '@/lib/hybrid-calculator/cost-model';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

function makeSummary(overrides: Partial<SimulationSummary> = {}): SimulationSummary {
  return {
    totalEnergyDemand: 50000,
    unsuppliedPercent: 2.0,
    totalUnsupplied: 1000,
    energyUnsupplied: 1000,
    pvOutput: { totalPV: 30000, capacityFactor: 0.2 },
    generatorOutput: { loadSupplied: 15000, excessGen: 500, fuelUsed: 2000 },
    ...overrides,
  } as SimulationSummary;
}

function makeSolution(
  design: Record<string, number>,
  summary?: Partial<SimulationSummary>,
  label?: string,
): ParetoSolution {
  return {
    genes: Object.values(design),
    design,
    meanObjectives: {
      lcoe: 0.15,
      unsuppliedPercent: 2.0,
      renewableFraction: 0.6,
      totalCapex: 50000,
      annualFuel: 3000,
    },
    p95Objectives: {},
    stdObjectives: {},
    meanSummary: makeSummary(summary),
    scenarioLabel: label,
  };
}

const BATT_V = 48;
const BATT_AH = 100;

const BASE_ADJUSTMENTS: SensitivityAdjustments = {
  fuelPrice: DEFAULT_COST_CONFIG.pvCostPerKWp > 0 ? 1.2 : 1.2,
  pvCostPerKWp: DEFAULT_COST_CONFIG.pvCostPerKWp,
  battCostPerKWh: DEFAULT_COST_CONFIG.battCostPerKWh,
  discountRate: DEFAULT_COST_CONFIG.discountRate,
};

describe('recalculateSensitivityLCOE', () => {
  const pvHeavySolution = makeSolution(
    { pvPeakKw: 10, nBatt: 4, pGen: 0, controlMode: 1 },
    { generatorOutput: undefined },
    'PV Heavy',
  );

  const genHeavySolution = makeSolution(
    { pvPeakKw: 2, nBatt: 2, pGen: 15, controlMode: 1 },
    { generatorOutput: { loadSupplied: 20000, excessGen: 500, fuelUsed: 5000 } },
    'Gen Heavy',
  );

  it('returns results sorted by LCOE ascending', () => {
    const solutions = [genHeavySolution, pvHeavySolution];
    const cards = recalculateSensitivityLCOE(
      solutions,
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    expect(cards.length).toBe(2);
    for (let i = 1; i < cards.length; i++) {
      expect(cards[i].lcoe).toBeGreaterThanOrEqual(cards[i - 1].lcoe);
    }
  });

  it('higher fuel price increases LCOE for genset-heavy designs', () => {
    const baseCards = recalculateSensitivityLCOE(
      [genHeavySolution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    const highFuelCards = recalculateSensitivityLCOE(
      [genHeavySolution],
      DEFAULT_COST_CONFIG,
      { ...BASE_ADJUSTMENTS, fuelPrice: 3.0 },
      BATT_V,
      BATT_AH,
    );

    expect(highFuelCards[0].lcoe).toBeGreaterThan(baseCards[0].lcoe);
  });

  it('higher PV capex increases LCOE for PV-heavy designs', () => {
    const baseCards = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    const highPvCards = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      { ...BASE_ADJUSTMENTS, pvCostPerKWp: BASE_ADJUSTMENTS.pvCostPerKWp * 2 },
      BATT_V,
      BATT_AH,
    );

    expect(highPvCards[0].lcoe).toBeGreaterThan(baseCards[0].lcoe);
  });

  it('no-change adjustments produce consistent LCOE across calls', () => {
    const cards1 = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );
    const cards2 = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    expect(cards1[0].lcoe).toBe(cards2[0].lcoe);
  });

  it('discount rate = 0 produces undiscounted LCOE', () => {
    const cards = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      { ...BASE_ADJUSTMENTS, discountRate: 0 },
      BATT_V,
      BATT_AH,
    );

    // With 0 discount, LCOE = lifecycleCost / (demand * projectLifetimeYears)
    // Just verify it's a positive number and different from discounted
    expect(cards[0].lcoe).toBeGreaterThan(0);

    const discountedCards = recalculateSensitivityLCOE(
      [pvHeavySolution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );
    expect(cards[0].lcoe).not.toBe(discountedCards[0].lcoe);
  });

  it('handles empty Pareto front gracefully', () => {
    const cards = recalculateSensitivityLCOE(
      [],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    expect(cards).toEqual([]);
  });

  it('correctly extracts battery capacity from design variables', () => {
    const solution = makeSolution(
      { pvPeakKw: 5, nBatt: 8, pGen: 5, controlMode: 1 },
      {},
      'Test',
    );

    const cards = recalculateSensitivityLCOE(
      [solution],
      DEFAULT_COST_CONFIG,
      BASE_ADJUSTMENTS,
      BATT_V,
      BATT_AH,
    );

    // 8 batteries * 48V * 100Ah / 1000 = 38.4 kWh
    expect(cards[0].batteryCapacityKwh).toBeCloseTo(38.4, 1);
  });

  it('handles solutions without generator output (PV-only topology)', () => {
    const pvOnlySolution = makeSolution(
      { pvPeakKw: 15, nBatt: 6, pGen: 0, controlMode: 1 },
      { generatorOutput: undefined },
      'PV Only',
    );

    const cards = recalculateSensitivityLCOE(
      [pvOnlySolution],
      DEFAULT_COST_CONFIG,
      { ...BASE_ADJUSTMENTS, fuelPrice: 5.0 },
      BATT_V,
      BATT_AH,
    );

    // Fuel cost should be 0 when no generator output
    expect(cards[0].annualFuelCost).toBe(0);
    expect(cards[0].lcoe).toBeGreaterThan(0);
  });
});
