/**
 * EBATT-762 (#1940) — the in-hour SoC floor cap in each battery simulation.
 *
 * A 1000 W constant load on a full 650 Ah, 48 V bank with no PV reaches the 30 % floor
 * part-way through one hour (about the 21st). That hour must end at the floor, book the
 * capped AC power as unmet (PV-battery, modes 1-3) or let the mode-4 generator's excess
 * absorb it first (EBATT-685 A1), and the next hour must see the battery as at the floor.
 * Cases 9-11 are red on the pre-fix engine; case 12 pins that a run far from the floor is
 * unchanged by the cap.
 */

import { describe, it, expect, vi } from 'vitest';
import { simulatePVBatt } from '../../lib/hybrid-calculator/engine/sim-pv-batt';
import { simulatePVBattGen } from '../../lib/hybrid-calculator/engine/sim-pv-batt-gen';
import type { PVBattGenParams } from '../../lib/hybrid-calculator/engine/sim-pv-batt-gen';
import { SOC_FLOOR_EPSILON_PCT } from '../../lib/hybrid-calculator/engine/soc-floor';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { ControlMode, PVCoupling } from '../../lib/hybrid-calculator/engine/types';

vi.mock('server-only', () => ({}));

const HOURS = 8760;
const VDC = 48;
const EFF_CONV = 0.95;
const SOC_MIN = 30;
const QMAX = 650;
const PERCENT = 100;
const HOURS_PER_DAY = 24;
const LOAD_W = 1000;
/** DC discharge current for LOAD_W; the AC-coupled path gives the same value */
const I_B = LOAD_W / (VDC * EFF_CONV);
const FULL_DISCHARGE_W = I_B * VDC * EFF_CONV;

const fullState = (): BatterySimState => ({ k: 0.5, c: 0.4, qmax: QMAX, q1: 260, q2: 390, soc: 100 });
const constant = (w: number): number[] => new Array<number>(HOURS).fill(w);

/** The first hour j whose end SoC q[j + 1] is at the floor. */
function floorHour(q: number[]): number {
  const h = q.findIndex((soc, j) => j > 0 && soc < SOC_MIN + SOC_FLOOR_EPSILON_PCT) - 1;
  expect(h).toBeGreaterThan(0);
  return h;
}

/** The AC power the cap refuses in hour h, asserted to be a part of the hour's discharge. */
function capW(q: number[], h: number): number {
  const aboveFloorAh = ((q[h] - SOC_MIN) / PERCENT) * QMAX;
  const w = (I_B - aboveFloorAh) * VDC * EFF_CONV;
  expect(w).toBeGreaterThan(0);
  expect(w).toBeLessThan(FULL_DISCHARGE_W);
  return w;
}

function expectNeverBelowFloor(q: number[]): void {
  expect(Math.min(...q.slice(1))).toBeGreaterThanOrEqual(SOC_MIN - SOC_FLOOR_EPSILON_PCT);
}

function genParams(controlMode: ControlMode, overrides: Partial<PVBattGenParams> = {}): PVBattGenParams {
  return {
    P_ld: constant(LOAD_W),
    P_pv: constant(0),
    pvCoupling: 'DC',
    vDc: VDC,
    effConv: EFF_CONV,
    socMin: SOC_MIN,
    socCyc: 80,
    battState: fullState(),
    Pg_tot: 5000,
    Pg_min: 500,
    chgEff: 0.8,
    controlMode,
    pSet: 0,
    tSet: [0, 0],
    ...overrides,
  };
}

describe('PV-battery in-hour SoC floor (EBATT-762 case 9)', () => {
  it.each<PVCoupling>(['DC', 'AC'])('should cap the floor hour and book the rest as unmet (%s)', (pvCoupling) => {
    const out = simulatePVBatt({
      P_ld: constant(LOAD_W), P_pv: constant(0), pvCoupling, vDc: VDC, effConv: EFF_CONV,
      socMin: SOC_MIN, battState: fullState(),
    });
    expectNeverBelowFloor(out.q);
    const h = floorHour(out.q);
    expect(out.P_uns.slice(0, h).every((w) => w === 0)).toBe(true);
    expect(out.P_uns[h]).toBeCloseTo(capW(out.q, h), 6);
    expect(out.P_uns[h + 1]).toBeCloseTo(FULL_DISCHARGE_W, 9);
  });
});

describe('battery-dominant in-hour SoC floor (EBATT-762 case 10)', () => {
  it.each<ControlMode>([1, 2, 3])('should cap the floor hour and start the generator next hour (mode %d)', (mode) => {
    const out = simulatePVBattGen(genParams(mode));
    expectNeverBelowFloor(out.q);
    const h = floorHour(out.q);
    expect(out.P_gen[h]).toBe(0);
    expect(out.P_uns[h]).toBeCloseTo(capW(out.q, h), 6);
    expect(out.P_gen[h + 1]).toBeGreaterThan(0);
  });
});

describe('mode-4 ramp in-hour SoC floor (EBATT-762 case 11)', () => {
  it('should let the 1 W generator excess absorb the capped power first', () => {
    const out = simulatePVBattGen(genParams(4, {
      P_ld: constant(1200), pSet: 1000, tSet: [0, 24], Pg_min: 201,
    }));
    expectNeverBelowFloor(out.q);
    const h = floorHour(out.q);
    expect(out.P_uns.slice(0, h).every((w) => w === 0)).toBe(true);
    expect(out.P_uns[h]).toBeCloseTo(Math.max(0, capW(out.q, h) - 1), 6);
    expect(out.P_uns[h + 1]).toBe(0);
  });
});

describe('a run far from the floor (EBATT-762 case 12)', () => {
  it('should produce the same arrays with socMin 30 and socMin 0', () => {
    const P_pv = Array.from({ length: HOURS }, (_, i) => {
      const hour = i % HOURS_PER_DAY;
      return hour >= 6 && hour <= 17 ? 400 : 0;
    });
    const run = (socMin: number) => simulatePVBatt({
      P_ld: constant(100), P_pv, pvCoupling: 'DC', vDc: VDC, effConv: EFF_CONV,
      socMin, battState: fullState(),
    });
    const floored = run(SOC_MIN);
    const free = run(0);
    expect(floored.q).toEqual(free.q);
    expect(floored.P_uns).toEqual(free.P_uns);
    expect(floored.P_pv_exc).toEqual(free.P_pv_exc);
    expect(Math.min(...floored.q.slice(1))).toBeGreaterThan(90);
  });
});
