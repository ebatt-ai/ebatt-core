import { describe, it, expect } from 'vitest';
import { mulberry32, gaussianRandom, gaussianArray } from '../../lib/hybrid-calculator/engine/prng';

describe('mulberry32', () => {
  it('should produce deterministic output from the same seed', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    const values1 = Array.from({ length: 10 }, () => rng1());
    const values2 = Array.from({ length: 10 }, () => rng2());
    expect(values1).toEqual(values2);
  });

  it('should produce different output from different seeds', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(99);
    const val1 = rng1();
    const val2 = rng2();
    expect(val1).not.toEqual(val2);
  });

  it('should produce values in [0, 1)', () => {
    const rng = mulberry32(123);
    for (let i = 0; i < 1000; i++) {
      const v = rng();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});

describe('gaussianRandom', () => {
  it('should produce deterministic output from the same seed', () => {
    const rng1 = mulberry32(42);
    const rng2 = mulberry32(42);
    const g1 = gaussianRandom(rng1);
    const g2 = gaussianRandom(rng2);
    expect(g1).toEqual(g2);
  });

  it('should produce approximately N(0,1) for large samples', () => {
    const rng = mulberry32(7);
    const n = 10000;
    let sum = 0;
    let sumSq = 0;
    for (let i = 0; i < n; i++) {
      const v = gaussianRandom(rng);
      sum += v;
      sumSq += v * v;
    }
    const mean = sum / n;
    const variance = sumSq / n - mean * mean;
    // Mean should be close to 0 (within 0.05 for 10k samples)
    expect(Math.abs(mean)).toBeLessThan(0.05);
    // Variance should be close to 1 (within 0.1 for 10k samples)
    expect(Math.abs(variance - 1)).toBeLessThan(0.1);
  });
});

describe('gaussianArray', () => {
  it('should return array of requested length', () => {
    const rng = mulberry32(42);
    const arr = gaussianArray(rng, 24);
    expect(arr).toHaveLength(24);
  });

  it('should produce deterministic arrays from the same seed', () => {
    const arr1 = gaussianArray(mulberry32(42), 10);
    const arr2 = gaussianArray(mulberry32(42), 10);
    expect(arr1).toEqual(arr2);
  });
});
