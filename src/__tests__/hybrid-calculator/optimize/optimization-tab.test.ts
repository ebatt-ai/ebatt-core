/**
 * EBATT-108 Sprint 1 — OptimizationTab types + extractMetric tests
 */

import { describe, it, expect } from 'vitest';
import {
  extractMetric,
  AXIS_LABELS,
  STAGE_LABELS,
} from '@/app/hybrid-calculator/optimize/types';
import type { ObjectiveAxis } from '@/app/hybrid-calculator/optimize/types';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';

const MOCK_SUMMARY: SimulationSummary = {
  totalEnergyDemand: 40000,
  energyUnsupplied: 2000,
  unsuppliedPercent: 5.0,
  pvOutput: {
    totalGHI: 50000,
    totalIncident: 45000,
    totalPV: 20000,
    usefulPV: 18000,
    excessPV: 2000,
  },
  batterySupplied: 3000,
  generatorOutput: {
    loadSupplied: 15000,
    excessGen: 500,
    fuelUsed: 4500,
  },
};

function makeSolution(
  overrides?: Partial<Pick<ParetoSolution, 'meanObjectives' | 'meanSummary'>>,
): ParetoSolution {
  return {
    genes: [5, 4, 10, 1],
    design: { pvPeakKw: 5, nBatt: 4, pGen: 10, controlMode: 1 },
    meanObjectives: {
      lcoe: 0.25,
      unsuppliedPercent: 5.0,
      renewableFraction: 0.5,
      totalCapex: 25000,
      annualFuel: 6750,
      ...overrides?.meanObjectives,
    },
    p95Objectives: { lcoe: 0.30, unsuppliedPercent: 7.0 },
    stdObjectives: { lcoe: 0.02, unsuppliedPercent: 0.8 },
    meanSummary: overrides?.meanSummary ?? MOCK_SUMMARY,
    scenarioLabel: 'Balanced',
  };
}

describe('extractMetric', () => {
  const solution = makeSolution();

  it('extracts lcoe from meanObjectives', () => {
    expect(extractMetric(solution, 'lcoe')).toBe(0.25);
  });

  it('extracts unsuppliedPercent from meanObjectives', () => {
    expect(extractMetric(solution, 'unsuppliedPercent')).toBe(5.0);
  });

  it('extracts renewableFraction as percentage', () => {
    expect(extractMetric(solution, 'renewableFraction')).toBe(50);
  });

  it('extracts totalCapex from meanObjectives', () => {
    expect(extractMetric(solution, 'totalCapex')).toBe(25000);
  });

  it('extracts annualFuel from meanObjectives', () => {
    expect(extractMetric(solution, 'annualFuel')).toBe(6750);
  });

  it('falls back to meanSummary for unsuppliedPercent when not in objectives', () => {
    const sol: ParetoSolution = {
      ...makeSolution(),
      meanObjectives: { lcoe: 0.3 },
    };
    expect(extractMetric(sol, 'unsuppliedPercent')).toBe(5.0);
  });

  it('returns 0 for missing renewableFraction and no PV output', () => {
    const sol: ParetoSolution = {
      ...makeSolution(),
      meanObjectives: { lcoe: 0.3 },
      meanSummary: { ...MOCK_SUMMARY, pvOutput: undefined },
    };
    expect(extractMetric(sol, 'renewableFraction')).toBe(0);
  });
});

describe('AXIS_LABELS', () => {
  it('has labels for all ObjectiveAxis values', () => {
    const axes: ObjectiveAxis[] = [
      'lcoe',
      'unsuppliedPercent',
      'renewableFraction',
      'totalCapex',
      'annualFuel',
    ];
    for (const axis of axes) {
      expect(AXIS_LABELS[axis]).toBeDefined();
      expect(typeof AXIS_LABELS[axis]).toBe('string');
    }
  });
});

describe('STAGE_LABELS', () => {
  it('has labels for all optimization stages', () => {
    expect(STAGE_LABELS['sampling']).toBe('Sampling design space');
    expect(STAGE_LABELS['evolving']).toBe('Evolving solutions');
    expect(STAGE_LABELS['validating']).toBe('Validating Pareto front');
  });
});
