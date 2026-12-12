/**
 * EBATT-685 A10 (#1950) — a battery the request schema accepts but whose KiBaM fit
 * is degenerate throws the typed BatteryFitError, which the simulations route maps
 * to a 400 validation_error instead of a 500.
 */

import { describe, it, expect, vi } from 'vitest';
import { BatteryFitError, initBatteryState } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatteryParams } from '../../lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

/** [30,10,4] A at [5,10,20] h is not a KiBaM curve: relative RMS 26.8 % > 5 % (A13). */
const DEGENERATE: BatteryParams = {
  nBatt: 1,
  vDc: 48,
  currents: [30, 10, 4],
  times: [5, 10, 20],
  ratedAh: 200,
  socMin: 0.3,
  socCyc: 0.8,
  soc0: 0.5,
  effConv: 0.95,
  pSet: 0,
  tSet: [0, 0],
};

const FIT_MESSAGE = /positive fitted capacity|Battery constant estimation failed/;

function thrownBy(fn: () => unknown): unknown {
  try {
    fn();
  } catch (err: unknown) {
    return err;
  }
  return undefined;
}

describe('BatteryFitError (EBATT-685 A10)', () => {
  it('should throw BatteryFitError with a fit message for the degenerate EBATT-640 battery', () => {
    expect(() => initBatteryState(DEGENERATE)).toThrow(BatteryFitError);
    expect(() => initBatteryState(DEGENERATE)).toThrow(FIT_MESSAGE);
  });

  it('should throw a value that is both a BatteryFitError and an Error, named BatteryFitError', () => {
    const err = thrownBy(() => initBatteryState(DEGENERATE));
    expect(err).toBeInstanceOf(BatteryFitError);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).name).toBe('BatteryFitError');
  });

  it('should fit the previously degenerate EBATT-640 body at nBatt 1 after A11', () => {
    const state = initBatteryState({
      ...DEGENERATE,
      currents: [20.573844, 12.351031, 6.966682],
      times: [5, 10, 20],
    });
    expect(state.k).toBeCloseTo(0.55, 3);
    expect(state.c).toBeCloseTo(0.38, 3);
    expect(state.qmax).toBeGreaterThan(0);
    expect(Number.isFinite(state.q1)).toBe(true);
    expect(Number.isFinite(state.q2)).toBe(true);
    expect(state.soc).toBe(50);
  });
});
