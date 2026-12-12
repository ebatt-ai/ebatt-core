/**
 * EBATT-685 Sprint 4 — rated battery capacity (amendment A5) and the physical
 * KiBaM state clamp (amendment A7).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  ratedCapacityScale,
  initBatteryState,
  stepBattery,
} from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
import {
  capacityStep,
  estimateConstants,
  modeledCapacity,
} from '../../lib/hybrid-calculator/engine/kinetic-battery';
import { runSimulation } from '../../lib/hybrid-calculator/engine/chron-sim';
import { createSimulationSchema } from '../../lib/hybrid-calculator/schemas';
import { convertFormToSimulationInput } from '../../lib/hybrid-calculator/input-converter';
import { createDefaultFormState } from '../../lib/hybrid-calculator/form-defaults';
import { TopologyType } from '../../lib/hybrid-calculator/engine/types';
import type {
  BatteryParams,
  SimulationInput,
  SolarParams,
} from '../../lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

// ── Fixtures ───────────────────────────────────────────────────────────────

const SEED = 42;
const HOURS_PER_YEAR = 8760;

/** Same helper as chron-sim.test.ts: currents a KiBaM with (k, c, qmax) delivers */
function generateSyntheticCurrents(k: number, c: number, qmax: number, times: number[]): number[] {
  return times.map((t) => {
    const expT = Math.exp(-k * t);
    const cap = (qmax * k * c * t) / (1 - expT + c * (k * t - 1 + expT));
    return cap / t;
  });
}

const SYNTH_TIMES = [1, 5, 10, 20, 50, 100];
const SYNTH_CURRENTS = generateSyntheticCurrents(0.55, 0.38, 640, SYNTH_TIMES);

const EBATT_640_CURRENTS = [20.573844, 12.351031, 6.966682];
const EBATT_640_TIMES = [5, 10, 20];

/** Measured with the A11 bounded projection fit: exact value 0.32177033492808049 */
const SYNTH_SCALE_200 = 0.3217703349;
/** Measured C13 scale for ratedAh 200 on the EBATT-640 curve at nBatt 4 */
const EBATT_640_SCALE_200 = 1.4354035393;

function makeBattery(overrides: Partial<BatteryParams> = {}): BatteryParams {
  return {
    nBatt: 1,
    vDc: 48,
    currents: SYNTH_CURRENTS,
    times: SYNTH_TIMES,
    socMin: 0.2,
    socCyc: 0.8,
    soc0: 1.0,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
    ...overrides,
  };
}

function makeSolar(pStc: number): SolarParams {
  return {
    monthlyKtm: [0.5, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.4, 0.5, 0.5, 0.5, 0.5],
    ambientTemp: [25, 25, 25, 20, 15, 10, 10, 15, 20, 25, 25, 25],
    kE: 0.9,
    kM: 0.95,
    pStc,
    pInv: 80000,
    gamma: 0.004,
    effPv: 0.9,
    pvCoupling: 'AC',
    tilt: 20,
    azimuth: 0,
    albedo: 0.2,
  };
}

function makePvBatteryInput(loadKw: number, pStc: number, battery: BatteryParams): SimulationInput {
  return {
    system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
    load: {
      summerLoad: new Array(24).fill(loadKw),
      winterLoad: new Array(24).fill(loadKw),
      summerSigma: 0,
      winterSigma: 0,
      hemisphere: 'south',
    },
    pv: makeSolar(pStc),
    battery,
    seed: SEED,
  };
}

function unratedQmax(): number {
  return estimateConstants({
    initialGuess: [0.6, 0.4, 650],
    currents: SYNTH_CURRENTS.map((c) => c * 1),
    times: SYNTH_TIMES,
    errorTolerance: 1,
    maxIterations: 20,
  }).constants[2];
}

/** The Gauss-Newton EBATT-640 fit at nBatt 1 (A11's bug), kept as a literal (EBATT-685 A13) */
function degenerateState(): BatterySimState {
  const k = -50.75483146909052;
  const c = 3.6478158946726036;
  const qmax = 130.255875354021;
  return { k, c, qmax, q1: qmax * c, q2: qmax * (1 - c), soc: 50 };
}

// ── A5: rated capacity ─────────────────────────────────────────────────────

describe('ratedCapacityScale (EBATT-685 A5)', () => {
  it('should return 1 and leave the fitted qmax unchanged when no rating is given', () => {
    expect(ratedCapacityScale(makeBattery(), { k: 0.5, c: 0.4, qmax: 650 })).toBe(1);
    expect(initBatteryState(makeBattery()).qmax).toBeCloseTo(unratedQmax(), 12);
  });

  it('should make one string deliver exactly ratedAh at the longest discharge time', () => {
    const state = initBatteryState(makeBattery({ ratedAh: 200 }));
    const capacity = modeledCapacity({ k: state.k, c: state.c, qmax: state.qmax }, 100) / 1;
    expect(capacity).toBeCloseTo(200, 9);
  });

  it('should scale qmax only, by the measured factor, keeping k and c', () => {
    const plain = initBatteryState(makeBattery());
    const rated = initBatteryState(makeBattery({ ratedAh: 200 }));
    const scale = ratedCapacityScale(makeBattery({ ratedAh: 200 }), {
      k: plain.k,
      c: plain.c,
      qmax: plain.qmax,
    });
    expect(scale).toBeCloseTo(SYNTH_SCALE_200, 10);
    expect(rated.k).toBeCloseTo(plain.k, 12);
    expect(rated.c).toBeCloseTo(plain.c, 12);
    expect(rated.qmax / unratedQmax()).toBeCloseTo(scale, 12);
  });

  it('should treat ratedKwh as Ah at vDc', () => {
    const plain = initBatteryState(makeBattery());
    const fitted = { k: plain.k, c: plain.c, qmax: plain.qmax };
    const byKwh = ratedCapacityScale(makeBattery({ ratedKwh: 9.6 }), fitted);
    const byAh = ratedCapacityScale(makeBattery({ ratedAh: 200 }), fitted);
    expect(byKwh).toBeCloseTo(byAh, 12);
  });

  it('should scale the EBATT-640 body at nBatt 4 per string', () => {
    const battery = makeBattery({
      currents: EBATT_640_CURRENTS,
      times: EBATT_640_TIMES,
      nBatt: 4,
      ratedAh: 200,
    });
    const plain = initBatteryState({ ...battery, ratedAh: undefined });
    const scale = ratedCapacityScale(battery, { k: plain.k, c: plain.c, qmax: plain.qmax });
    expect(scale).toBeCloseTo(EBATT_640_SCALE_200, 9);

    const state = initBatteryState(battery);
    const perString = modeledCapacity({ k: state.k, c: state.c, qmax: state.qmax }, 20) / 4;
    expect(perString).toBeCloseTo(200, 9);
  });

  it('should throw for a non-positive rating or a non-positive fitted capacity', () => {
    const fitted = { k: 0.5, c: 0.4, qmax: 650 };
    expect(() => ratedCapacityScale(makeBattery({ ratedAh: 0 }), fitted)).toThrow(/must be positive/);
    expect(() =>
      ratedCapacityScale(makeBattery({ ratedAh: 200 }), { k: 0.5, c: 0.4, qmax: 0 }),
    ).toThrow(/positive fitted capacity/);
  });
});

describe('rated capacity request schema and form (EBATT-685 A5)', () => {
  const base = {
    topology: 3,
    controlMode: 1,
    latitude: -30,
    load: {
      summerLoad: new Array(24).fill(40),
      winterLoad: new Array(24).fill(40),
      summerSigma: 0,
      winterSigma: 0,
      hemisphere: 'south',
    },
    seed: SEED,
  };
  const battery = { ...makeBattery() };

  it('should reject ratedAh together with ratedKwh at battery.ratedKwh, and accept either alone', () => {
    const both = createSimulationSchema.safeParse({
      ...base,
      battery: { ...battery, ratedAh: 200, ratedKwh: 9.6 },
    });
    expect(both.success).toBe(false);
    if (!both.success) {
      expect(both.error.issues[0].path).toEqual(['battery', 'ratedKwh']);
    }
    expect(createSimulationSchema.safeParse({ ...base, battery: { ...battery, ratedAh: 200 } }).success).toBe(true);
    expect(createSimulationSchema.safeParse({ ...base, battery: { ...battery, ratedKwh: 9.6 } }).success).toBe(true);
    expect(createSimulationSchema.safeParse(base).success).toBe(true);
  });

  it('should pass the form Nominal Capacity as ratedAh and omit it when empty', () => {
    const form = createDefaultFormState();
    form.topology = 3;
    expect(convertFormToSimulationInput(form, SEED).battery?.ratedAh).toBe(1000);

    form.battery.nominalCapacity = '';
    const converted = convertFormToSimulationInput(form, SEED).battery!;
    expect('ratedAh' in converted).toBe(false);
  });
});

// ── A7: physical battery state ─────────────────────────────────────────────

describe('physical KiBaM state (EBATT-685 A7)', () => {
  it('should keep 0 <= q1, 0 <= q2 and q1 + q2 <= qmax after every step of a degenerate fit', () => {
    const state = degenerateState();
    expect(state.k).toBeCloseTo(-50.75483146909052, 6);
    expect(state.c).toBeCloseTo(3.6478158946726036, 6);
    expect(state.qmax).toBeCloseTo(130.255875354021, 6);

    let { q1, q2 } = state;
    for (let step = 0; step < 24; step++) {
      ({ q1, q2 } = capacityStep({ q1, q2, k: state.k, c: state.c, qmax: state.qmax, current: 500, dt: 1 }));
      expect(Number.isFinite(q1)).toBe(true);
      expect(Number.isFinite(q2)).toBe(true);
      expect(q1).toBeGreaterThanOrEqual(0);
      expect(q2).toBeGreaterThanOrEqual(0);
      expect(q1 + q2).toBeLessThanOrEqual(state.qmax + 1e-9);
    }
  });

  it('should book a refused discharge as shortfall, capped at the requested current', () => {
    const state = degenerateState();
    const before = state.q1 + state.q2;
    const out = stepBattery(state, 500);
    expect(out.shortfallCurrent).toBeGreaterThan(0);
    expect(out.shortfallCurrent).toBeLessThanOrEqual(500);
    expect(Math.abs(out.shortfallCurrent - (500 - (before - (state.q1 + state.q2))))).toBeLessThan(1e-9);
  });

  it('should bound the Sprint 3 divergence body (socMin 0, EBATT-640 curve, nBatt 1)', () => {
    const loadKw = 200;
    const result = runSimulation(
      makePvBatteryInput(
        loadKw,
        1000,
        makeBattery({ currents: EBATT_640_CURRENTS, times: EBATT_640_TIMES, socMin: 0 }),
      ),
    );
    const { summary } = result;
    expect(Number.isFinite(summary.energyUnsupplied)).toBe(true);
    expect(summary.energyUnsupplied).toBeLessThanOrEqual(loadKw * HOURS_PER_YEAR);
    expect(summary.unsuppliedPercent).toBeGreaterThanOrEqual(0);
    expect(summary.unsuppliedPercent).toBeLessThanOrEqual(100);
    expect(Number.isFinite(summary.minSocPct!)).toBe(true);
    expect(summary.minSocPct!).toBeGreaterThanOrEqual(0);
    for (const soc of result.hourlySoC!) {
      expect(Number.isFinite(soc)).toBe(true);
      expect(soc).toBeGreaterThanOrEqual(0);
    }
    expect(summary.monthlyUnmetKwh).toHaveLength(12);
    for (const v of summary.monthlyUnmetKwh!) {
      expect(Number.isFinite(v)).toBe(true);
    }
  });
});

describe('rated capacity end to end (EBATT-685 A5)', () => {
  // socMin 0.2 ran above 100 % before #1939 (EBATT-694); both floors are now bounded
  it('should never need more unsupplied energy with a larger ratedAh', () => {
    const run = (ratedAh: number) =>
      runSimulation(makePvBatteryInput(40, 5000, makeBattery({ ratedAh, socMin: 0 }))).summary;
    const small = run(200);
    const large = run(20000);
    for (const s of [small, large]) {
      expect(Number.isFinite(s.energyUnsupplied)).toBe(true);
      expect(s.unsuppliedPercent).toBeGreaterThanOrEqual(0);
      expect(s.unsuppliedPercent).toBeLessThanOrEqual(100);
    }
    expect(large.energyUnsupplied).toBeLessThanOrEqual(small.energyUnsupplied);
  });

  it('should keep unsuppliedPercent within [0, 100] with socMin 0.2 (#1939)', () => {
    for (const ratedAh of [200, 20000]) {
      const s = runSimulation(makePvBatteryInput(40, 5000, makeBattery({ ratedAh, socMin: 0.2 }))).summary;
      expect(s.unsuppliedPercent).toBeGreaterThanOrEqual(0);
      expect(s.unsuppliedPercent).toBeLessThanOrEqual(100);
      expect(s.energyUnsupplied).toBeLessThanOrEqual(s.totalEnergyDemand);
    }
  });
});
