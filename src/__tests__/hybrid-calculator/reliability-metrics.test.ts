/**
 * Reliability Metrics — Tests (EBATT-685 Sprint 1, cases 1-6)
 */

import { describe, it, expect, vi } from 'vitest';
import {
  computeReliabilityMetrics,
  minHourEndSoc,
  LOSS_OF_LOAD_THRESHOLD_W,
} from '../../lib/hybrid-calculator/engine/reliability-metrics';
import type { HourlyArrays } from '../../lib/hybrid-calculator/engine/sim-helpers';
vi.mock('server-only', () => ({}));

const HOURS_PER_YEAR = 8760;
const JANUARY_LAST_HOUR = 743;
const FEBRUARY_FIRST_HOUR = 744;

function makeHourly(overrides: Partial<HourlyArrays> = {}): HourlyArrays {
  return {
    P_ld: new Array(HOURS_PER_YEAR).fill(0),
    P_gen: new Array(HOURS_PER_YEAR).fill(0),
    P_uns: new Array(HOURS_PER_YEAR).fill(0),
    P_pv_exc: new Array(HOURS_PER_YEAR).fill(0),
    P_gen_exc: new Array(HOURS_PER_YEAR).fill(0),
    q: [],
    ...overrides,
  };
}

function expectRelClose(actual: number, expected: number, rel: number): void {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(expected)));
}

describe('computeReliabilityMetrics', () => {
  it('should count an hour only when unsupplied power is strictly above the threshold', () => {
    const P_uns = new Array(HOURS_PER_YEAR).fill(0);
    P_uns[0] = 2e-6;
    P_uns[1] = LOSS_OF_LOAD_THRESHOLD_W;
    const metrics = computeReliabilityMetrics(makeHourly({ P_uns }));
    expect(metrics.lossOfLoadHours).toBe(1);
  });

  it('should split unmet energy at the January/February boundary (hour 743 vs 744)', () => {
    const P_uns = new Array(HOURS_PER_YEAR).fill(0);
    P_uns[JANUARY_LAST_HOUR] = 1000;
    P_uns[FEBRUARY_FIRST_HOUR] = 1000;
    const metrics = computeReliabilityMetrics(makeHourly({ P_uns }));
    expect(metrics.monthlyUnmetKwh).toHaveLength(12);
    expectRelClose(metrics.monthlyUnmetKwh[0], 1, 1e-9);
    expectRelClose(metrics.monthlyUnmetKwh[1], 1, 1e-9);
    for (let m = 2; m < 12; m++) {
      expect(metrics.monthlyUnmetKwh[m]).toBe(0);
    }
  });

  it('should sum monthly demand to the annual demand in kWh', () => {
    const P_ld = new Array(HOURS_PER_YEAR).fill(500);
    const metrics = computeReliabilityMetrics(makeHourly({ P_ld }));
    const total = metrics.monthlyDemandKwh.reduce((s, v) => s + v, 0);
    expect(metrics.monthlyDemandKwh).toHaveLength(12);
    expectRelClose(total, (500 * HOURS_PER_YEAR) / 1000, 1e-9);
  });

  it('should take minSocPct from hour-end samples and ignore the initial state q[0]', () => {
    const q = [5, ...new Array(HOURS_PER_YEAR).fill(50)];
    q[4000] = 40;
    const metrics = computeReliabilityMetrics(makeHourly({ q }));
    expect(metrics.minSocPct).toBe(40);
    expect(minHourEndSoc(q)).toBe(40);
  });

  it('should omit minSocPct when there is no battery', () => {
    const metrics = computeReliabilityMetrics(makeHourly({ q: [] }));
    expect(metrics).not.toHaveProperty('minSocPct');
    expect(metrics.lossOfLoadHours).toBe(0);
    expect(metrics.monthlyUnmetKwh).toHaveLength(12);
    expect(metrics.monthlyDemandKwh).toHaveLength(12);
  });

  it('should report zero loss-of-load hours and zero monthly unmet energy when all load is met', () => {
    const metrics = computeReliabilityMetrics(makeHourly());
    expect(metrics.lossOfLoadHours).toBe(0);
    expect(metrics.monthlyUnmetKwh).toEqual(new Array(12).fill(0));
  });
});
