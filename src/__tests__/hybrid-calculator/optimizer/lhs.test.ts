/**
 * EBATT-106 Sprint 1 — LHS + EvalCache Tests
 *
 * 9 test cases covering:
 * - Latin Hypercube Sampling: sample count, range, integer rounding,
 *   categorical values, seed determinism, stratification
 * - EvalCache: miss, hit + counter, key discretization
 */

import { describe, it, expect } from 'vitest';
import { latinHypercubeSample } from '@/lib/hybrid-calculator/optimizer/lhs';
import { EvalCache } from '@/lib/hybrid-calculator/optimizer/eval-cache';
import type {
  SearchSpace,
  ContinuousVariable,
  IntegerVariable,
  CategoricalVariable,
} from '@/lib/hybrid-calculator/optimizer/types';

// ── Test fixtures ──────────────────────────────────────────────────────

const MIXED_SPACE: SearchSpace = {
  variables: [
    { type: 'continuous', name: 'pvPower', min: 1.0, max: 50.0 } as ContinuousVariable,
    { type: 'integer', name: 'nBatt', min: 1, max: 20, step: 1 } as IntegerVariable,
    { type: 'categorical', name: 'coupling', values: ['AC', 'DC'] } as CategoricalVariable,
  ],
};

const CONTINUOUS_ONLY: SearchSpace = {
  variables: [
    { type: 'continuous', name: 'x', min: 0, max: 100 } as ContinuousVariable,
    { type: 'continuous', name: 'y', min: -10, max: 10 } as ContinuousVariable,
  ],
};

const SEED_A = 42;
const SEED_B = 99;

// ── LHS Tests ──────────────────────────────────────────────────────────

describe('latinHypercubeSample', () => {
  it('should produce exactly n samples with correct variable count', () => {
    const n = 20;
    const samples = latinHypercubeSample(MIXED_SPACE, n, SEED_A);

    expect(samples).toHaveLength(n);
    for (const sample of samples) {
      expect(sample).toHaveLength(MIXED_SPACE.variables.length);
    }
  });

  it('should span [min, max] range for continuous variables', () => {
    const n = 50;
    const samples = latinHypercubeSample(CONTINUOUS_ONLY, n, SEED_A);

    const xValues = samples.map((s) => s[0] as number);
    const yValues = samples.map((s) => s[1] as number);

    // All values within bounds
    for (const x of xValues) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(100);
    }
    for (const y of yValues) {
      expect(y).toBeGreaterThanOrEqual(-10);
      expect(y).toBeLessThanOrEqual(10);
    }

    // Span check: with 50 samples, min and max should be within 10% of bounds
    expect(Math.min(...xValues)).toBeLessThan(10);
    expect(Math.max(...xValues)).toBeGreaterThan(90);
  });

  it('should round integer variables to step boundaries', () => {
    const space: SearchSpace = {
      variables: [
        { type: 'integer', name: 'count', min: 0, max: 10, step: 2 } as IntegerVariable,
      ],
    };
    const samples = latinHypercubeSample(space, 30, SEED_A);

    for (const sample of samples) {
      const val = sample[0] as number;
      expect(val % 2).toBe(0);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThanOrEqual(10);
    }
  });

  it('should only produce allowed values for categorical variables', () => {
    const space: SearchSpace = {
      variables: [
        { type: 'categorical', name: 'mode', values: [1, 2, 3, 4] } as CategoricalVariable,
      ],
    };
    const samples = latinHypercubeSample(space, 40, SEED_A);

    for (const sample of samples) {
      expect([1, 2, 3, 4]).toContain(sample[0]);
    }
  });

  it('should produce identical samples with the same seed', () => {
    const s1 = latinHypercubeSample(MIXED_SPACE, 10, SEED_A);
    const s2 = latinHypercubeSample(MIXED_SPACE, 10, SEED_A);

    expect(s1).toEqual(s2);
  });

  it('should produce different samples with different seeds', () => {
    const s1 = latinHypercubeSample(CONTINUOUS_ONLY, 10, SEED_A);
    const s2 = latinHypercubeSample(CONTINUOUS_ONLY, 10, SEED_B);

    // Extremely unlikely to be identical with different seeds
    const match = s1.every((row, i) =>
      row.every((val, j) => val === s2[i][j]),
    );
    expect(match).toBe(false);
  });

  it('should satisfy LHS stratification — no two samples in the same stratum', () => {
    const n = 20;
    const samples = latinHypercubeSample(CONTINUOUS_ONLY, n, SEED_A);

    // For each continuous variable, assign each sample to a stratum [0..n-1]
    for (let j = 0; j < CONTINUOUS_ONLY.variables.length; j++) {
      const v = CONTINUOUS_ONLY.variables[j] as ContinuousVariable;
      const range = v.max - v.min;
      const strata = new Set<number>();

      for (const sample of samples) {
        const val = sample[j] as number;
        const stratum = Math.min(Math.floor(((val - v.min) / range) * n), n - 1);
        strata.add(stratum);
      }

      // Each stratum should be occupied exactly once
      expect(strata.size).toBe(n);
    }
  });
});

// ── EvalCache Tests ────────────────────────────────────────────────────

describe('EvalCache', () => {
  const mockSummary = {
    totalEnergyDemand: 1000,
    energyUnsupplied: 50,
    unsuppliedPercent: 5,
  };

  it('should return undefined for uncached entries', () => {
    const cache = new EvalCache();
    const result = cache.get([1.5, 3, 'AC'], 42);

    expect(result).toBeUndefined();
    expect(cache.hits).toBe(0);
    expect(cache.size).toBe(0);
  });

  it('should return cached entry and increment hit counter', () => {
    const cache = new EvalCache();
    const genes: (number | string)[] = [10.5, 3, 'DC'];
    const entry = { summary: mockSummary };

    cache.set(genes, 42, entry);
    expect(cache.size).toBe(1);

    const result = cache.get(genes, 42);
    expect(result).toEqual(entry);
    expect(cache.hits).toBe(1);

    // Second hit
    cache.get(genes, 42);
    expect(cache.hits).toBe(2);
  });

  it('should hash near-duplicate continuous values to the same key', () => {
    const cache = new EvalCache();

    // Two values that round to the same integer when multiplied by 100:
    // 10.502 * 100 = 1050.2 → rounds to 1050
    // 10.504 * 100 = 1050.4 → rounds to 1050
    const key1 = cache.key([10.502], 42);
    const key2 = cache.key([10.504], 42);

    expect(key1).toBe(key2);

    // Different discretized values should produce different keys
    const key3 = cache.key([10.506], 42); // 1050.6 → rounds to 1051
    expect(key1).not.toBe(key3);
  });
});
