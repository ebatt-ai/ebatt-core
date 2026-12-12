/**
 * EBATT-694 (#1939) — every unmet-energy term is referred to AC exactly once.
 *
 * The SoC-floor shortfall in sim-pv-batt.ts is booked through the converter once,
 * the DC-coupled PV-battery path crosses the converter once, and the generator
 * twin's modes 2-3 cover the AC deficit (i_b·vDc·effConv) while an overloaded
 * genset's gap is likewise AC-referred (mode 1 through charger and converter).
 *
 * Cases 1-5 and 7-10 are red on the pre-fix engine; case 6 records values that
 * must not move.
 */

import { describe, it, expect, vi } from 'vitest';
import { simulatePVBatt } from '../../lib/hybrid-calculator/engine/sim-pv-batt';
import { simulatePVBattGen } from '../../lib/hybrid-calculator/engine/sim-pv-batt-gen';
import { computeSummary } from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState } from '../../lib/hybrid-calculator/engine/sim-helpers';
import { runSimulation } from '../../lib/hybrid-calculator/engine/chron-sim';
import { TopologyType } from '../../lib/hybrid-calculator/engine/types';
import type { SimulationInput } from '../../lib/hybrid-calculator/engine/types';

vi.mock('server-only', () => ({}));

const HOURS = 8760;
const VDC = 48;

const floorState = (): BatterySimState => ({ k: 0.5, c: 0.5, qmax: 1000, q1: 50, q2: 50, soc: 10 });
const fullState = (): BatterySimState => ({ k: 0.5, c: 0.5, qmax: 1000, q1: 500, q2: 500, soc: 100 });
const halfState = (): BatterySimState => ({ k: 0.5, c: 0.5, qmax: 1000, q1: 250, q2: 250, soc: 50 });
const constant = (w: number): number[] => new Array<number>(HOURS).fill(w);
const zero = (): number[] => new Array<number>(HOURS).fill(0);

const pvBattParams = (overrides: {
  P_ld: number[];
  P_pv: number[];
  pvCoupling: 'AC' | 'DC';
  effConv: number;
  socMin: number;
  battState: BatterySimState;
}) => ({ vDc: VDC, ...overrides });

const genParams = (overrides: {
  controlMode: 1 | 2 | 3;
  pvCoupling: 'AC' | 'DC';
  Pg_tot: number;
  Pg_min: number;
}) => ({
  P_ld: constant(1000),
  P_pv: zero(),
  pvCoupling: overrides.pvCoupling,
  vDc: VDC,
  effConv: 0.9,
  socMin: 30,
  socCyc: 80,
  battState: floorState(),
  Pg_tot: overrides.Pg_tot,
  Pg_min: overrides.Pg_min,
  chgEff: 0.8,
  controlMode: overrides.controlMode,
  pSet: 0,
  tSet: [0, 0] as [number, number],
});

/** The §8.A floor body: effPv 0 keeps P_pv at 0; soc0 0.1 < socMin 0.3 pins every hour at the floor. */
const floorBody = (
  pvCoupling: 'AC' | 'DC',
  topology: TopologyType = TopologyType.PV_BATTERY,
): SimulationInput => ({
  system: { topology, controlMode: topology === TopologyType.PV_BATTERY ? 1 : 2, latitude: -26.2 },
  seed: 6940,
  load: {
    summerLoad: new Array<number>(24).fill(topology === TopologyType.PV_BATTERY ? 5 : 1),
    winterLoad: new Array<number>(24).fill(topology === TopologyType.PV_BATTERY ? 4 : 1),
    summerSigma: 0,
    winterSigma: 0,
    hemisphere: 'south',
  },
  pv: {
    monthlyKtm: new Array<number>(12).fill(0.5),
    ambientTemp: new Array<number>(12).fill(20),
    kE: 0.9,
    kM: 0.95,
    pStc: 5000,
    pInv: 5000,
    gamma: -0.004,
    effPv: 0,
    pvCoupling,
    tilt: 25,
    azimuth: 0,
    albedo: 0.2,
  },
  battery: {
    nBatt: 4,
    vDc: VDC,
    currents: [20.573844, 12.351031, 6.966682],
    times: [5, 10, 20],
    socMin: 0.3,
    socCyc: 0.8,
    soc0: 0.1,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
  },
  ...(topology === TopologyType.PV_BATTERY_GENERATOR
    ? { generator: { nGen: 1, pGen: 0.1, lMin: 0.3, eFuel: 0.3, chgEff: 0.9, cFuel: 0 } }
    : {}),
});

describe('EBATT-694 SoC-floor shortfall is AC-referred once', () => {
  it('should book exactly the AC deficit at the SoC floor for AC-coupled PV', () => {
    const hourly = simulatePVBatt(
      pvBattParams({
        P_ld: constant(1000),
        P_pv: constant(400),
        pvCoupling: 'AC',
        effConv: 0.9,
        socMin: 30,
        battState: floorState(),
      }),
    );
    for (let i = 0; i < HOURS; i++) expect(hourly.P_uns[i]).toBeCloseTo(600, 9);
  });

  it('should book the load less the AC value of DC PV at the floor for DC-coupled PV', () => {
    const hourly = simulatePVBatt(
      pvBattParams({
        P_ld: constant(1000),
        P_pv: constant(400),
        pvCoupling: 'DC',
        effConv: 0.9,
        socMin: 30,
        battState: floorState(),
      }),
    );
    for (let i = 0; i < HOURS; i++) expect(hourly.P_uns[i]).toBeCloseTo(640, 9);
  });

  it('should keep unsuppliedPercent within [0, 100] at the floor in both couplings', () => {
    for (const pvCoupling of ['AC', 'DC'] as const) {
      const hourly = simulatePVBatt(
        pvBattParams({
          P_ld: constant(1000),
          P_pv: zero(),
          pvCoupling,
          effConv: 0.9,
          socMin: 30,
          battState: floorState(),
        }),
      );
      expect(computeSummary(hourly).unsuppliedPercent).toBeCloseTo(100, 9);
    }
  });
});

describe('EBATT-694 DC-coupled PV crosses the converter once', () => {
  it('should draw the DC-coupled load through the converter once (lossless battery)', () => {
    const state = fullState();
    const load = zero();
    load[0] = 960;
    const hourly = simulatePVBatt(
      pvBattParams({
        P_ld: load,
        P_pv: zero(),
        pvCoupling: 'DC',
        effConv: 0.8,
        socMin: 0,
        battState: state,
      }),
    );
    expect(1000 - (state.q1 + state.q2)).toBeCloseTo(25, 6);
    for (let i = 0; i < HOURS; i++) expect(hourly.P_uns[i]).toBe(0);
  });

  it('should charge DC-coupled PV at its own current', () => {
    const state = halfState();
    const pv = zero();
    pv[0] = 480;
    const hourly = simulatePVBatt(
      pvBattParams({
        P_ld: zero(),
        P_pv: pv,
        pvCoupling: 'DC',
        effConv: 0.8,
        socMin: 0,
        battState: state,
      }),
    );
    expect(state.q1 + state.q2 - 500).toBeCloseTo(10, 6);
    for (let i = 0; i < HOURS; i++) expect(hourly.P_pv_exc[i]).toBe(0);
  });

  it('should leave AC-coupled results that do not hit the floor unchanged', () => {
    const dischargeState = fullState();
    const load = zero();
    load[0] = 960;
    const discharged = simulatePVBatt(
      pvBattParams({
        P_ld: load,
        P_pv: zero(),
        pvCoupling: 'AC',
        effConv: 0.8,
        socMin: 0,
        battState: dischargeState,
      }),
    );
    expect(1000 - (dischargeState.q1 + dischargeState.q2)).toBeCloseTo(25, 6);
    for (let i = 0; i < HOURS; i++) expect(discharged.P_uns[i]).toBe(0);

    const chargeState = halfState();
    const pv = zero();
    pv[0] = 480;
    const charged = simulatePVBatt(
      pvBattParams({
        P_ld: zero(),
        P_pv: pv,
        pvCoupling: 'AC',
        effConv: 0.8,
        socMin: 0,
        battState: chargeState,
      }),
    );
    expect(chargeState.q1 + chargeState.q2 - 500).toBeCloseTo(8, 6);
    for (let i = 0; i < HOURS; i++) expect(charged.P_uns[i]).toBe(0);
  });
});

describe('EBATT-694 generator twin refers the gap to AC once', () => {
  it('should refer an overloaded AC-coupled genset\'s gap to AC once (modes 2 and 3)', () => {
    for (const controlMode of [2, 3] as const) {
      for (const pvCoupling of ['AC', 'DC'] as const) {
        const hourly = simulatePVBattGen(genParams({ controlMode, pvCoupling, Pg_tot: 100, Pg_min: 30 }));
        for (let i = 0; i < HOURS; i++) expect(hourly.P_uns[i]).toBeCloseTo(900, 9);
        expect(computeSummary(hourly).unsuppliedPercent).toBeCloseTo(90, 9);
      }
    }
  });

  it('should refer a DC-coupled genset\'s gap through charger and converter (mode 1)', () => {
    const hourly = simulatePVBattGen(genParams({ controlMode: 1, pvCoupling: 'DC', Pg_tot: 100, Pg_min: 30 }));
    for (let i = 0; i < HOURS; i++) expect(hourly.P_uns[i]).toBeCloseTo(928, 9);
  });

  it('should run a load-following genset at the AC deficit (mode 3)', () => {
    const hourly = simulatePVBattGen(genParams({ controlMode: 3, pvCoupling: 'AC', Pg_tot: 5000, Pg_min: 300 }));
    for (let i = 0; i < HOURS; i++) {
      expect(hourly.P_gen[i]).toBeCloseTo(1000, 9);
      expect(hourly.P_uns[i]).toBe(0);
    }
  });
});

describe('EBATT-694 unsuppliedPercent is bounded through the dispatcher', () => {
  it('should keep unsuppliedPercent within [0, 100] for socMin > 0 through runSimulation', () => {
    for (const pvCoupling of ['AC', 'DC'] as const) {
      const { summary } = runSimulation(floorBody(pvCoupling));
      expect(summary.unsuppliedPercent).toBeCloseTo(100, 6);
      expect(summary.energyUnsupplied).toBeLessThanOrEqual(summary.totalEnergyDemand * (1 + 1e-9));
    }

    const gen = runSimulation(floorBody('DC', TopologyType.PV_BATTERY_GENERATOR)).summary;
    expect(gen.unsuppliedPercent).toBeGreaterThanOrEqual(0);
    expect(gen.unsuppliedPercent).toBeLessThanOrEqual(100);
    expect(gen.energyUnsupplied).toBeLessThanOrEqual(gen.totalEnergyDemand * (1 + 1e-9));
  });
});
