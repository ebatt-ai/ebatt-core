/**
 * EBATT-685 A9 — pins the discharge shortfall cap in stepBattery:
 * Math.min(current, current - delivered). Only delivered < 0 (the A7 clamp
 * raising the total charge during a discharge) separates the cap from its absence.
 */

import { describe, it, expect, vi } from 'vitest';
import { stepBattery } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
vi.mock('server-only', () => ({}));

function total(state: BatterySimState): number {
  return state.q1 + state.q2;
}

function saneState(q1: number, q2: number): BatterySimState {
  return { k: 0.5, c: 0.4, qmax: 650, q1, q2, soc: ((q1 + q2) / 650) * 100 };
}

/** The Gauss-Newton EBATT-640 fit at nBatt 1 (A11's bug), started empty (EBATT-685 A13) */
function degenerateEmptyState(): BatterySimState {
  return { k: -50.75483146909052, c: 3.6478158946726036, qmax: 130.255875354021, q1: 0, q2: 0, soc: 0 };
}

function expectBounded(shortfall: number, current: number): void {
  expect(shortfall).toBeGreaterThanOrEqual(0);
  expect(shortfall).toBeLessThanOrEqual(Math.max(current, 0));
}

describe('stepBattery shortfall cap (EBATT-685 A9)', () => {
  it('should report the full request as shortfall when nothing is delivered', () => {
    const state = saneState(0, 0);
    const out = stepBattery(state, 10);
    expect(total(state)).toBe(0);
    expect(out.shortfallCurrent).toBe(10);
    expectBounded(out.shortfallCurrent, 10);
  });

  it('should report the undelivered part of a partially delivered request', () => {
    const state = saneState(260, 390);
    const before = total(state);
    const out = stepBattery(state, 10000);
    const delivered = before - total(state);
    expect(delivered).toBeCloseTo(298.1093418208029, 6);
    expect(out.shortfallCurrent).toBeCloseTo(9701.890658179196, 6);
    expect(Math.abs(out.shortfallCurrent - (10000 - delivered))).toBeLessThan(1e-9);
    expectBounded(out.shortfallCurrent, 10000);
  });

  it('should report no shortfall when the full request is delivered', () => {
    const state = saneState(260, 390);
    const before = total(state);
    const out = stepBattery(state, 5);
    expect(before - total(state)).toBeCloseTo(5, 9);
    expect(out.shortfallCurrent).toBe(0);
    expectBounded(out.shortfallCurrent, 5);
  });

  it('should cap the shortfall at the request when the clamp raises the charge (delivered < 0)', () => {
    const state = degenerateEmptyState();
    const before = total(state);
    const out = stepBattery(state, 1);
    const after = total(state);
    // The A7 clamp, not charge conservation, moved the total upward during a discharge
    expect(after).toBeGreaterThan(before);
    expect(after).toBeCloseTo(130.255875354021, 6);
    // Uncapped, the gap would be 1 - (before - after) = 131.255875354021
    expect(1 - (before - after)).toBeGreaterThan(1);
    expect(out.shortfallCurrent).toBe(1);
    expectBounded(out.shortfallCurrent, 1);
  });
});
