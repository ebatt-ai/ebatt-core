import { describe, it, expect, vi } from 'vitest';
import { createLoads } from '../../lib/hybrid-calculator/engine/load-model';
import { mulberry32 } from '../../lib/hybrid-calculator/engine/prng';
import type { LoadModelParams } from '../../lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

/** Flat 10 kW profile for all 24 hours */
const FLAT_PROFILE = new Array(24).fill(10);

/** Flat 5 kW profile for all 24 hours */
const FLAT_WINTER = new Array(24).fill(5);

function makeParams(
  overrides: Partial<LoadModelParams> = {},
): LoadModelParams {
  return {
    summerLoad: FLAT_PROFILE,
    winterLoad: FLAT_WINTER,
    summerSigma: 1,
    winterSigma: 0.5,
    hemisphere: 'south',
    ...overrides,
  };
}

describe('createLoads', () => {
  it('should return exactly 8760 hourly values', () => {
    const loads = createLoads(makeParams(), mulberry32(42));
    expect(loads).toHaveLength(8760);
  });

  it('should be deterministic with the same seed', () => {
    const loads1 = createLoads(makeParams(), mulberry32(42));
    const loads2 = createLoads(makeParams(), mulberry32(42));
    expect(loads1).toEqual(loads2);
  });

  it('should produce different output with different seeds', () => {
    const loads1 = createLoads(makeParams(), mulberry32(42));
    const loads2 = createLoads(makeParams(), mulberry32(99));
    // At least some values differ
    const differ = loads1.some((v, i) => v !== loads2[i]);
    expect(differ).toBe(true);
  });

  it('should use summer profile for southern summer months (Jan-Apr, Nov-Dec)', () => {
    // Use zero sigma so loads exactly match the profile
    const params = makeParams({ summerSigma: 0, winterSigma: 0 });
    const loads = createLoads(params, mulberry32(42));

    // First hour of January (index 0) should be summer load = 10
    expect(loads[0]).toBe(10);

    // First hour of May (after 31+28+31+30 = 120 days = 2880 hours)
    // May is month 4 = winter for southern hemisphere
    expect(loads[2880]).toBe(5);
  });

  it('should swap seasons for northern hemisphere', () => {
    // With zero sigma, loads exactly equal the profile values
    const params = makeParams({
      summerSigma: 0,
      winterSigma: 0,
      hemisphere: 'north',
    });
    const loads = createLoads(params, mulberry32(42));

    // For northern hemisphere, January (month 0) uses winter profile
    // Python swaps l_sum and l_win for North, so month 0-3,10-11
    // are "summer" in the code but use the swapped (winter) data.
    // After swap: summer slot = winterLoad = 5, winter slot = summerLoad = 10
    expect(loads[0]).toBe(5);

    // May (month 4, starts at hour 2880) should use summerLoad = 10
    expect(loads[2880]).toBe(10);
  });

  it('should produce values near the mean when sigma is small', () => {
    const params = makeParams({ summerSigma: 0.001, winterSigma: 0.001 });
    const loads = createLoads(params, mulberry32(42));

    // All values should be very close to 10 (summer) or 5 (winter)
    for (let i = 0; i < 24; i++) {
      expect(Math.abs(loads[i] - 10)).toBeLessThan(0.1);
    }
  });
});
