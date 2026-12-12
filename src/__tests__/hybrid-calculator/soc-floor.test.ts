/**
 * EBATT-762 (#1940) — the hybrid SoC floor holds within the hour.
 *
 * stepBatteryAboveFloor caps one KiBaM step's discharge at the charge above socMin
 * (q1 + q2 − socMin/100 × qmax, Ah = A at dt 1 h) and adds the capped part to
 * shortfallCurrent. A step the cap does not bind must equal stepBattery bit for bit.
 * "At 40 %" is the equilibrium state q1 104, q2 156 of { k 0.5, c 0.4, qmax 650 }:
 * 65 Ah above a 30 % floor, KiBaM idMax ≈ 119.24 A.
 */

import { describe, it, expect, vi } from 'vitest';
import {
  atSocFloor,
  SOC_FLOOR_EPSILON_PCT,
  stepBatteryAboveFloor,
} from '../../lib/hybrid-calculator/engine/soc-floor';
import { stepBattery } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
vi.mock('server-only', () => ({}));

const SOC_MIN = 30;

function total(state: BatterySimState): number {
  return state.q1 + state.q2;
}

function saneState(q1: number, q2: number): BatterySimState {
  return { k: 0.5, c: 0.4, qmax: 650, q1, q2, soc: ((q1 + q2) / 650) * 100 };
}

const at40 = (): BatterySimState => saneState(104, 156);

/** The capped step and a plain stepBattery on a clone must agree on outcome and state. */
function expectSameAsStepBattery(make: () => BatterySimState, current: number): void {
  const capped = make();
  const plain = make();
  expect(stepBatteryAboveFloor(capped, current, SOC_MIN)).toEqual(stepBattery(plain, current));
  expect(capped).toEqual(plain);
}

describe('stepBatteryAboveFloor (EBATT-762, #1940)', () => {
  it('should cap a 100 A request at 40 % to the 65 Ah above the floor', () => {
    const state = at40();
    const out = stepBatteryAboveFloor(state, 100, SOC_MIN);
    expect(out.shortfallCurrent).toBeCloseTo(35, 9);
    expect(total(state)).toBeCloseTo(195, 9);
    expect(Math.abs(state.soc - SOC_MIN)).toBeLessThanOrEqual(SOC_FLOOR_EPSILON_PCT);
    // Uncapped, the same request leaves 160 Ah (24.6 %)
    const uncapped = at40();
    stepBattery(uncapped, 100);
    expect(total(uncapped)).toBeCloseTo(160, 9);
  });

  it('should book 135 A of a 200 A request when KiBaM delivers all 65 A allowed', () => {
    const state = at40();
    const out = stepBatteryAboveFloor(state, 200, SOC_MIN);
    expect(out.shortfallCurrent).toBeCloseTo(135, 9);
    expect(total(state)).toBeCloseTo(195, 9);
  });

  it('should equal stepBattery when the request is below the charge above the floor', () => {
    expectSameAsStepBattery(at40, 50);
  });

  it('should pass a charging or zero current through to stepBattery unchanged', () => {
    expectSameAsStepBattery(at40, -20);
    expectSameAsStepBattery(at40, 0);
  });

  it('should equal stepBattery when KiBaM rate-limits below the charge above the floor', () => {
    const full = (): BatterySimState => saneState(260, 390);
    expectSameAsStepBattery(full, 10000);
    const out = stepBatteryAboveFloor(full(), 10000, SOC_MIN);
    expect(out.shortfallCurrent).toBeCloseTo(9701.890658179196, 9);
  });

  it('should book the whole request when the state is already below the floor', () => {
    const state = saneState(52, 78);
    const out = stepBatteryAboveFloor(state, 10, SOC_MIN);
    expect(out.shortfallCurrent).toBe(10);
    expect(total(state)).toBeCloseTo(130, 9);
  });

  it.each([0.5, 65, 100, 1000])('should keep the shortfall within [0, %d A]', (current) => {
    const out = stepBatteryAboveFloor(at40(), current, SOC_MIN);
    expect(out.shortfallCurrent).toBeGreaterThanOrEqual(0);
    expect(out.shortfallCurrent).toBeLessThanOrEqual(current);
  });
});

describe('atSocFloor (EBATT-762, #1940)', () => {
  it.each([
    [29.9, true],
    [30, true],
    [30 + 1e-10, true],
    [30 + 1e-6, false],
    [31, false],
  ])('should report SoC %d against a 30 %% floor as at the floor: %s', (soc, expected) => {
    expect(atSocFloor(soc, SOC_MIN)).toBe(expected);
  });

  it('should use a 1e-9 percentage-point epsilon', () => {
    expect(SOC_FLOOR_EPSILON_PCT).toBe(1e-9);
  });
});
