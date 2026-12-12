/**
 * EBATT-685 Sprint 5 — daily load window and inverter continuous limit
 * (amendment A3: topology 3 with DC-coupled PV only).
 */

import { describe, it, expect, vi } from 'vitest';
import {
  inLoadWindow,
  applyLoadWindow,
  splitAtInverter,
  addInverterOverload,
} from '../../lib/hybrid-calculator/engine/load-shaping';
import type { HourlyArrays } from '../../lib/hybrid-calculator/engine/sim-helpers';
import { runSimulation } from '../../lib/hybrid-calculator/engine/chron-sim';
import { createSimulationSchema } from '../../lib/hybrid-calculator/schemas';
import { TopologyType } from '../../lib/hybrid-calculator/engine/types';
import type {
  BatteryParams,
  GeneratorParams,
  LoadModelParams,
  LoadWindow,
  SimulationInput,
  SolarParams,
} from '../../lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

// ── Fixtures ───────────────────────────────────────────────────────────────

const HOURS_PER_DAY = 24;
const HOURS_PER_YEAR = 8760;
const DAYS_PER_YEAR = 365;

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

function makeBattery(): BatteryParams {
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
  };
}

function makeSolar(overrides: Partial<SolarParams> = {}): SolarParams {
  return {
    monthlyKtm: [0.5, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.4, 0.5, 0.5, 0.5, 0.5],
    ambientTemp: [25, 25, 25, 20, 15, 10, 10, 15, 20, 25, 25, 25],
    kE: 0.9,
    kM: 0.95,
    pStc: 20000,
    pInv: 20000,
    gamma: -0.004,
    effPv: 0.85,
    pvCoupling: 'DC',
    tilt: 40,
    azimuth: 180,
    albedo: 0.2,
    ...overrides,
  };
}

function makeGenerator(): GeneratorParams {
  return { nGen: 1, pGen: 5, lMin: 0.3, eFuel: 0.3, chgEff: 0.9, cFuel: 1.5 };
}

function makeWindow(): LoadWindow {
  return { powerKw: 0.6, startHour: 17, endHour: 23 };
}

function zeroProfiles(): LoadModelParams {
  return {
    summerLoad: new Array(HOURS_PER_DAY).fill(0),
    winterLoad: new Array(HOURS_PER_DAY).fill(0),
    summerSigma: 0,
    winterSigma: 0,
    hemisphere: 'south',
  };
}

function makePvBattery(overrides: Partial<SimulationInput> = {}): SimulationInput {
  return {
    system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -41.27 },
    load: zeroProfiles(),
    pv: makeSolar(),
    battery: makeBattery(),
    seed: 7001,
    ...overrides,
  };
}

/** API body for the schema cases (topology 3, DC-coupled PV) */
function makeBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    topology: 3,
    controlMode: 1,
    latitude: -41.27,
    seed: 7001,
    load: zeroProfiles(),
    pv: makeSolar(),
    battery: makeBattery(),
    ...overrides,
  };
}

// ── Window ─────────────────────────────────────────────────────────────────

describe('inLoadWindow (EBATT-685)', () => {
  it('should include the start hour and exclude the end hour for a same-day window', () => {
    const window = makeWindow();
    expect(inLoadWindow(17, window)).toBe(true);
    expect(inLoadWindow(22, window)).toBe(true);
    expect(inLoadWindow(16, window)).toBe(false);
    expect(inLoadWindow(23, window)).toBe(false);
  });

  it('should wrap past midnight when startHour is after endHour', () => {
    const window: LoadWindow = { powerKw: 1, startHour: 22, endHour: 2 };
    for (const hour of [22, 23, 0, 1]) expect(inLoadWindow(hour, window)).toBe(true);
    expect(inLoadWindow(2, window)).toBe(false);
    expect(inLoadWindow(21, window)).toBe(false);
  });
});

describe('applyLoadWindow (EBATT-685)', () => {
  it('should add the window power to hours 17-22 of both profiles and leave sigmas unchanged', () => {
    const shaped = applyLoadWindow({ ...zeroProfiles(), window: makeWindow() });
    const expected = Array.from({ length: HOURS_PER_DAY }, (_, h) => (h >= 17 && h < 23 ? 0.6 : 0));
    expect(shaped.summerLoad).toEqual(expected);
    expect(shaped.winterLoad).toEqual(expected);
    expect(shaped.summerSigma).toBe(0);
    expect(shaped.winterSigma).toBe(0);
    expect(shaped.hemisphere).toBe('south');
  });

  it('should return the same object when no window is given', () => {
    const load = zeroProfiles();
    expect(applyLoadWindow(load)).toBe(load);
  });
});

describe('runSimulation with a load window (EBATT-685)', () => {
  it('should add exactly powerKw x windowHours x 365 kWh of demand and book no unmet load', () => {
    const out = runSimulation(makePvBattery({ load: { ...zeroProfiles(), window: makeWindow() } }));
    expect(out.summary.totalEnergyDemand).toBeCloseTo(0.6 * 6 * DAYS_PER_YEAR, 9);
    expect(out.summary.lossOfLoadHours).toBe(0);
    expect(out.hourlyUnsupplied).toEqual(new Array(HOURS_PER_YEAR).fill(0));
  });

  it('should book the load above the inverter rating as unsupplied in every window hour', () => {
    const out = runSimulation(
      makePvBattery({
        load: { ...zeroProfiles(), window: makeWindow() },
        inverter: { continuousW: 400 },
      }),
    );
    expect(out.summary.lossOfLoadHours).toBeGreaterThanOrEqual(6 * DAYS_PER_YEAR);
    const unsupplied = out.hourlyUnsupplied ?? [];
    expect(unsupplied).toHaveLength(HOURS_PER_YEAR);
    for (let i = 0; i < HOURS_PER_YEAR; i++) {
      const hour = i % HOURS_PER_DAY;
      if (hour >= 17 && hour < 23) expect(unsupplied[i]).toBeGreaterThanOrEqual(200 - 1e-9);
    }
  });
});

// ── Inverter split ─────────────────────────────────────────────────────────

describe('splitAtInverter / addInverterOverload (EBATT-685)', () => {
  it('should return the load array itself and zero overload when no inverter is given', () => {
    const load = [500, 400, 50];
    const split = splitAtInverter(load);
    expect(split.served).toBe(load);
    expect(split.overload).toEqual([0, 0, 0]);
  });

  it('should cap served load at the rating and restore the full demand with the overload unmet', () => {
    const split = splitAtInverter([500, 400, 50], { continuousW: 400 });
    expect(split.served).toEqual([400, 400, 50]);
    expect(split.overload).toEqual([100, 0, 0]);

    const hourly: HourlyArrays = {
      P_ld: [400, 400, 50],
      P_gen: [0, 0, 0],
      P_uns: [10, 20, 0],
      P_pv_exc: [0, 0, 0],
      P_gen_exc: [0, 0, 0],
      q: [],
    };
    const restored = addInverterOverload(hourly, [500, 400, 50], split.overload);
    expect(restored.P_ld).toEqual([500, 400, 50]);
    expect(restored.P_uns).toEqual([110, 20, 0]);
    expect(restored.P_gen).toBe(hourly.P_gen);
  });
});

// ── A3: where the inverter limit applies ───────────────────────────────────

describe('inverter topology restriction (EBATT-685 A3)', () => {
  const inverter = { continuousW: 400 };

  it('should reject an inverter on the Generator-only topology', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -41.27 },
      load: zeroProfiles(),
      generator: makeGenerator(),
      inverter,
      seed: 7001,
    };
    expect(() => runSimulation(input)).toThrow(/inverter/i);
  });

  it('should reject an inverter on the PV-Battery-Generator topology', () => {
    const input = makePvBattery({
      system: { topology: TopologyType.PV_BATTERY_GENERATOR, controlMode: 1, latitude: -41.27 },
      generator: makeGenerator(),
      inverter,
    });
    expect(() => runSimulation(input)).toThrow(/inverter/i);
  });

  it('should reject an inverter on PV-Battery with AC-coupled PV and accept it with DC', () => {
    const ac = makePvBattery({ pv: makeSolar({ pvCoupling: 'AC' }), inverter });
    expect(() => runSimulation(ac)).toThrow(/inverter/i);
    const dc = runSimulation(makePvBattery({ inverter }));
    expect(dc.summary.totalEnergyDemand).toBe(0);
  });
});

describe('createSimulationSchema window and inverter (EBATT-685)', () => {
  it('should reject an inverter on topology 2 at path ["inverter"]', () => {
    const parsed = createSimulationSchema.safeParse(
      makeBody({ topology: 2, battery: undefined, generator: makeGenerator(), inverter: { continuousW: 400 } }),
    );
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path).toEqual(['inverter']);
  });

  it('should reject an inverter on topology 3 with AC-coupled PV at path ["inverter"]', () => {
    const parsed = createSimulationSchema.safeParse(
      makeBody({ pv: makeSolar({ pvCoupling: 'AC' }), inverter: { continuousW: 400 } }),
    );
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path).toEqual(['inverter']);
  });

  it('should reject a window whose startHour equals endHour at path ["load","window"]', () => {
    const parsed = createSimulationSchema.safeParse(
      makeBody({ load: { ...zeroProfiles(), window: { powerKw: 0.6, startHour: 8, endHour: 8 } } }),
    );
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues[0].path).toEqual(['load', 'window']);
  });

  it('should accept the DC-coupled topology 3 body with both a window and an inverter', () => {
    const parsed = createSimulationSchema.safeParse(
      makeBody({ load: { ...zeroProfiles(), window: makeWindow() }, inverter: { continuousW: 400 } }),
    );
    expect(parsed.success).toBe(true);
  });

  it('should accept an AC-coupled body with neither a window nor an inverter', () => {
    const parsed = createSimulationSchema.safeParse(makeBody({ pv: makeSolar({ pvCoupling: 'AC' }) }));
    expect(parsed.success).toBe(true);
  });
});
