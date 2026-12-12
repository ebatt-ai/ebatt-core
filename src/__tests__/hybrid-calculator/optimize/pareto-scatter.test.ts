/**
 * EBATT-108 Sprint 3 — Pareto Scatter & extractMetric Tests
 */

import { describe, it, expect } from 'vitest';
import { extractMetric, toScenarioCard } from '@/app/hybrid-calculator/optimize/types';
import type { ObjectiveAxis } from '@/app/hybrid-calculator/optimize/types';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

function makeSolution(
  objectives: Record<string, number>,
  summary?: Partial<SimulationSummary>,
  label?: string,
): ParetoSolution {
  return {
    genes: [5, 4, 10, 1],
    design: { pvPeakKw: 5, nBatt: 4, pGen: 10, controlMode: 1 },
    meanObjectives: objectives,
    p95Objectives: {},
    stdObjectives: {},
    meanSummary: {
      totalEnergyDemand: 50000,
      unsuppliedPercent: 2.5,
      totalUnsupplied: 1250,
      energyUnsupplied: 1250,
      pvOutput: { totalPV: 30000, capacityFactor: 0.2 },
      generatorOutput: { loadSupplied: 15000, excessGen: 500, fuelUsed: 2000 },
      ...summary,
    } as SimulationSummary,
    scenarioLabel: label,
  };
}

describe('extractMetric', () => {
  it('returns correct values for all 5 axes', () => {
    const solution = makeSolution({
      lcoe: 0.15,
      unsuppliedPercent: 2.5,
      renewableFraction: 0.6,
      totalCapex: 45000,
      annualFuel: 3200,
    });

    expect(extractMetric(solution, 'lcoe')).toBe(0.15);
    expect(extractMetric(solution, 'unsuppliedPercent')).toBe(2.5);
    expect(extractMetric(solution, 'renewableFraction')).toBe(60); // 0.6 * 100
    expect(extractMetric(solution, 'totalCapex')).toBe(45000);
    expect(extractMetric(solution, 'annualFuel')).toBe(3200);
  });

  it('falls back to summary data when objectives missing', () => {
    const solution = makeSolution({});

    // unsuppliedPercent falls back to meanSummary.unsuppliedPercent
    expect(extractMetric(solution, 'unsuppliedPercent')).toBe(2.5);

    // renewableFraction falls back to pvOutput.totalPV / totalEnergyDemand
    expect(extractMetric(solution, 'renewableFraction')).toBeCloseTo(60, 0);
  });

  it('handles missing PV output for renewable fraction', () => {
    const solution = makeSolution(
      {},
      { pvOutput: undefined },
    );

    // No PV output → renewableFraction should be 0
    expect(extractMetric(solution, 'renewableFraction')).toBe(0);
  });
});

describe('toScenarioCard', () => {
  it('extracts battery capacity correctly', () => {
    const solution = makeSolution(
      { lcoe: 0.12, unsuppliedPercent: 1.5, totalCapex: 40000, annualFuel: 2500 },
      {},
      'Balanced',
    );

    const card = toScenarioCard(solution, 0, 48, 100);

    // 4 batteries * 48V * 100Ah / 1000 = 19.2 kWh
    expect(card.batteryCapacityKwh).toBeCloseTo(19.2, 1);
    expect(card.label).toBe('Balanced');
    expect(card.lcoe).toBe(0.12);
  });

  it('uses fallback label for unlabelled solutions', () => {
    const solution = makeSolution({ lcoe: 0.2 });
    const card = toScenarioCard(solution, 5, 48, 100);
    expect(card.label).toBe('Solution 6');
  });

  it('handles zero batteries', () => {
    const solution: ParetoSolution = {
      genes: [10, 15, 1],
      design: { pvPeakKw: 10, pGen: 15, controlMode: 1 },
      meanObjectives: { lcoe: 0.1 },
      p95Objectives: {},
      stdObjectives: {},
      meanSummary: {
        totalEnergyDemand: 50000,
        unsuppliedPercent: 1.0,
        totalUnsupplied: 500,
        energyUnsupplied: 500,
      } as unknown as SimulationSummary,
    };

    const card = toScenarioCard(solution, 0, 48, 100);
    expect(card.batteryCapacityKwh).toBe(0);
    expect(card.design.nBatt).toBeUndefined();
  });
});
