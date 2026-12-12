/**
 * EBATT-108 Sprint 2 — Scenario Cards, Pareto Scatter, DrillDown Tests
 */

import { describe, it, expect, vi } from 'vitest';
import type { ParetoSolution } from '@/lib/hybrid-calculator/optimizer/types';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import {
  toScenarioCard,
  extractMetric,
  AXIS_LABELS,
} from '@/app/hybrid-calculator/optimize/types';
import type { ObjectiveAxis, ScenarioCardData } from '@/app/hybrid-calculator/optimize/types';

// ── Test fixtures ───────────────────────────────────────────────────────

function makeSummary(overrides: Partial<SimulationSummary> = {}): SimulationSummary {
  return {
    totalEnergyDemand: 100000,
    totalEnergySupplied: 95000,
    unsuppliedPercent: 5,
    unsuppliedEnergy: 5000,
    generatorOutput: {
      totalGenerated: 60000,
      fuelUsed: 12000,
      runHours: 4000,
      startStops: 200,
      avgLoading: 0.7,
    },
    pvOutput: {
      totalPV: 35000,
      capacityFactor: 0.18,
    },
    batteryOutput: {
      totalCharged: 15000,
      totalDischarged: 14000,
      equivalentCycles: 300,
      avgSOC: 65,
      minSOC: 20,
    },
    ...overrides,
  } as SimulationSummary;
}

function makeSolution(overrides: Partial<ParetoSolution> = {}): ParetoSolution {
  return {
    genes: [5, 4, 10, 1],
    design: { pvPeakKw: 5, nBatt: 4, pGen: 10, controlMode: 1 },
    meanObjectives: {
      lcoe: 0.25,
      unsuppliedPercent: 5,
      renewableFraction: 0.35,
      totalCapex: 50000,
      annualFuel: 6000,
    },
    p95Objectives: { lcoe: 0.30, unsuppliedPercent: 8 },
    stdObjectives: { lcoe: 0.03, unsuppliedPercent: 1.5 },
    meanSummary: makeSummary(),
    scenarioLabel: 'Lowest Cost',
    ...overrides,
  };
}

// ── toScenarioCard tests ────────────────────────────────────────────────

describe('toScenarioCard', () => {
  it('converts ParetoSolution to ScenarioCardData with correct battery capacity', () => {
    const solution = makeSolution();
    const card = toScenarioCard(solution, 0, 48, 100);
    // nBatt=4, 48V, 100Ah => 4*48*100/1000 = 19.2 kWh
    expect(card.batteryCapacityKwh).toBeCloseTo(19.2, 1);
    expect(card.label).toBe('Lowest Cost');
    expect(card.lcoe).toBeCloseTo(0.25, 2);
    expect(card.unsuppliedPercent).toBeCloseTo(5, 0);
    expect(card.totalCapex).toBe(50000);
    expect(card.annualFuelCost).toBe(6000);
    expect(card.index).toBe(0);
  });

  it('uses fallback label for unlabeled solutions', () => {
    const solution = makeSolution({ scenarioLabel: undefined });
    const card = toScenarioCard(solution, 3, 48, 100);
    expect(card.label).toBe('Solution 4');
  });

  it('computes renewable fraction from summary when meanObjectives missing', () => {
    const solution = makeSolution({
      meanObjectives: { lcoe: 0.3, unsuppliedPercent: 2 },
    });
    const card = toScenarioCard(solution, 0, 48, 100);
    // pvOutput.totalPV=35000, totalEnergyDemand=100000 => 35%
    expect(card.renewableFraction).toBeCloseTo(35, 0);
  });

  it('handles zero battery correctly', () => {
    const solution = makeSolution({
      design: { pvPeakKw: 10, pGen: 5, controlMode: 2 },
    });
    const card = toScenarioCard(solution, 0, 48, 100);
    expect(card.batteryCapacityKwh).toBe(0);
    expect(card.design.nBatt).toBeUndefined();
  });
});

// ── extractMetric tests ─────────────────────────────────────────────────

describe('extractMetric', () => {
  const solution = makeSolution();

  it('extracts lcoe', () => {
    expect(extractMetric(solution, 'lcoe')).toBeCloseTo(0.25);
  });

  it('extracts unsuppliedPercent', () => {
    expect(extractMetric(solution, 'unsuppliedPercent')).toBeCloseTo(5);
  });

  it('extracts renewableFraction as percentage', () => {
    expect(extractMetric(solution, 'renewableFraction')).toBeCloseTo(35, 0);
  });

  it('extracts totalCapex', () => {
    expect(extractMetric(solution, 'totalCapex')).toBe(50000);
  });

  it('extracts annualFuel', () => {
    expect(extractMetric(solution, 'annualFuel')).toBe(6000);
  });

  it('falls back to summary unsuppliedPercent when meanObjectives missing', () => {
    const sol = makeSolution({
      meanObjectives: { lcoe: 0.2 },
    });
    expect(extractMetric(sol, 'unsuppliedPercent')).toBe(5); // from summary
  });
});

// ── AXIS_LABELS tests ───────────────────────────────────────────────────

describe('AXIS_LABELS', () => {
  it('has all 5 axis options', () => {
    const keys = Object.keys(AXIS_LABELS);
    expect(keys).toHaveLength(5);
    expect(keys).toContain('lcoe');
    expect(keys).toContain('unsuppliedPercent');
    expect(keys).toContain('renewableFraction');
    expect(keys).toContain('totalCapex');
    expect(keys).toContain('annualFuel');
  });
});
