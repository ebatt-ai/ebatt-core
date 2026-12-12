/**
 * EBATT-685 A14 (#1953) — regression tests for the A11 bounded variable-projection
 * fit: fit quality on four real curves, exact recovery of the EBATT-640 constants,
 * delivered charge before the first shortfall, and qmax recovery on ten exact
 * KiBaM curves (literal currents, so a change to modeledCapacity cannot hide here).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  estimateConstants,
  modeledCapacity,
} from '../../lib/hybrid-calculator/engine/kinetic-battery';
import type { EstimateConstantsResult } from '../../lib/hybrid-calculator/engine/types';
import { initBatteryState, stepBattery } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
import {
  DEFAULT_DISCHARGE_CURRENTS,
  DEFAULT_DISCHARGE_HOURS,
} from '../../lib/hybrid-calculator/form-defaults';
vi.mock('server-only', () => ({}));

const EBATT_640 = { currents: [20.573844, 12.351031, 6.966682], times: [5, 10, 20] };
const SYNTH_TIMES = [1, 5, 10, 20, 50, 100];
const MAX_RELATIVE_RMS = 0.01;
const DELIVERY_FRACTION = 0.9;
const TRUE_QMAX = 500;
const QMAX_REL_TOL = 0.05;

function synthCurrents(k: number, c: number, qmax: number, times: number[]): number[] {
  return times.map((t) => modeledCapacity({ k, c, qmax }, t) / t);
}

function fit(
  currents: number[],
  times: number[],
  nBatt: number,
): { result: EstimateConstantsResult; relativeRms: number } {
  const result = estimateConstants({
    initialGuess: [0.6, 0.4, 650],
    currents: currents.map((c) => c * nBatt),
    times,
    errorTolerance: 1,
    maxIterations: 20,
  });
  const meanAh = currents.reduce((s, c, j) => s + c * nBatt * times[j], 0) / currents.length;
  return { result, relativeRms: result.error / Math.sqrt(currents.length) / meanAh };
}

describe('estimateConstants bounded projection fit (EBATT-685 A14)', () => {
  it.each([
    ['EBATT-640 nBatt 1', EBATT_640.currents, EBATT_640.times, 1],
    ['EBATT-640 nBatt 4', EBATT_640.currents, EBATT_640.times, 4],
    ['form default nBatt 2', DEFAULT_DISCHARGE_CURRENTS, DEFAULT_DISCHARGE_HOURS, 2],
    ['chron-sim synthetic nBatt 1', synthCurrents(0.55, 0.38, 640, SYNTH_TIMES), SYNTH_TIMES, 1],
  ])('should fit %s with physical constants and relative RMS <= 1%%', (_name, currents, times, nBatt) => {
    const { result, relativeRms } = fit([...currents], [...times], nBatt);
    const [k, c, qmax] = result.constants;
    expect(k).toBeGreaterThan(0);
    expect(c).toBeGreaterThan(0);
    expect(c).toBeLessThan(1);
    expect(qmax).toBeGreaterThan(0);
    expect(relativeRms).toBeLessThanOrEqual(MAX_RELATIVE_RMS);
  });

  it.each([1, 4])('should recover k 0.55, c 0.38, qmax 160 * nBatt for EBATT-640 at nBatt %i', (nBatt) => {
    const [k, c, qmax] = fit(EBATT_640.currents, EBATT_640.times, nBatt).result.constants;
    expect(k).toBeCloseTo(0.55, 3);
    expect(c).toBeCloseTo(0.38, 3);
    expect(qmax).toBeCloseTo(160 * nBatt, 3);
  });

  it.each([1, 4])(
    'should deliver >= 90% of I*T before the first shortfall for every EBATT-640 point at nBatt %i',
    (nBatt) => {
      const initial = initBatteryState({
        nBatt,
        vDc: 48,
        currents: EBATT_640.currents,
        times: EBATT_640.times,
        socMin: 0.3,
        socCyc: 0.8,
        soc0: 1.0,
        effConv: 0.95,
        pSet: 0,
        tSet: [0, 0],
      });
      EBATT_640.currents.forEach((iv, j) => {
        const current = iv * nBatt;
        const state: BatterySimState = { ...initial };
        let delivered = 0;
        for (let hour = 0; hour < EBATT_640.times[j] + 5; hour++) {
          const before = state.q1 + state.q2;
          const { shortfallCurrent } = stepBattery(state, current);
          if (shortfallCurrent > 0) break;
          delivered += before - (state.q1 + state.q2);
        }
        expect(delivered).toBeGreaterThanOrEqual(DELIVERY_FRACTION * current * EBATT_640.times[j]);
      });
    },
  );

  it.each([
    [0.1, 0.2, [104.0257274, 24.10942949, 14.17039868, 9.159759058, 5.572242433, 3.571474898]],
    [0.1, 0.7, [355.1540863, 74.77980519, 39.34192569, 21.09196839, 9.2154284, 4.794529493]],
    [0.3, 0.35, [191.9784763, 50.97258627, 31.48164484, 19.10210076, 8.898305385, 4.708520179]],
    [0.5, 0.5, [279.8081464, 73.14400736, 41.71351057, 22.72736653, 9.615384615, 4.901960784]],
    [0.8, 0.25, [163.131265, 57.59495215, 36.36696357, 21.05263195, 9.302325581, 4.819277108]],
    [1.2, 0.6, [360.1720487, 90.0223143, 47.36843637, 24.32432432, 9.89010989, 4.972375691]],
    [1.5, 0.45, [306.183988, 85.99392587, 46.23287778, 24.02135231, 9.839650146, 4.959588538]],
    [2.0, 0.3, [248.9078542, 81.08177751, 44.77611941, 23.62204724, 9.771986971, 4.942339374]],
    [2.5, 0.65, [417.4651489, 95.87022124, 48.94578313, 24.73363775, 9.957107843, 4.989253915]],
    [3.0, 0.55, [397.0935985, 94.82758771, 48.67256637, 24.66367713, 9.945750452, 4.986400725]],
  ])('should recover qmax 500 within 5%% for the exact KiBaM curve k=%s, c=%s', (_k, _c, currents) => {
    const qmax = fit(currents, SYNTH_TIMES, 1).result.constants[2];
    expect(Math.abs(qmax - TRUE_QMAX) / TRUE_QMAX).toBeLessThanOrEqual(QMAX_REL_TOL);
  });
});
