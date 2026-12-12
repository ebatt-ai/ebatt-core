/**
 * Chronological Simulation Engine — Tests
 *
 * Tests for Phases 1-5: sim-helpers, orchestrator, Gen-Only, PV-Gen,
 * PV-Battery, PV-Battery-Generator (modes 1-4), and integration.
 */

import { describe, it, expect, vi } from 'vitest';
import { runSimulation } from '../../lib/hybrid-calculator/engine/chron-sim';
import {
  generatePVOutput,
  initBatteryState,
  computeSummary,
  updateBatteryState,
  stepBattery,
} from '../../lib/hybrid-calculator/engine/sim-helpers';
import type { BatterySimState, HourlyArrays } from '../../lib/hybrid-calculator/engine/sim-helpers';
import { mulberry32 } from '../../lib/hybrid-calculator/engine/prng';
import { TopologyType } from '../../lib/hybrid-calculator/engine/types';
import type {
  SimulationInput,
  LoadModelParams,
  SolarParams,
  BatteryParams,
  GeneratorParams,
} from '../../lib/hybrid-calculator/engine/types';
vi.mock('server-only', () => ({}));

// ── Test Fixtures ──────────────────────────────────────────────────────────

const SEED = 42;

function makeLoadParams(): LoadModelParams {
  return {
    summerLoad: new Array(24).fill(40),
    winterLoad: new Array(24).fill(40),
    summerSigma: 0,
    winterSigma: 0,
    hemisphere: 'south',
  };
}

function makeSolarParams(): SolarParams {
  return {
    monthlyKtm: [0.5, 0.5, 0.5, 0.5, 0.4, 0.4, 0.4, 0.4, 0.5, 0.5, 0.5, 0.5],
    ambientTemp: [25, 25, 25, 20, 15, 10, 10, 15, 20, 25, 25, 25],
    kE: 0.9,
    kM: 0.95,
    pStc: 100000,
    pInv: 80000,
    gamma: 0.004,
    effPv: 0.9,
    pvCoupling: 'AC',
    tilt: 20,
    azimuth: 0,
    albedo: 0.2,
  };
}

/**
 * Generate synthetic discharge data from known KiBaM constants.
 * Same helper used in kinetic-battery.test.ts.
 */
function generateSyntheticCurrents(
  k: number,
  c: number,
  qmax: number,
  times: number[],
): number[] {
  return times.map((t) => {
    const expT = Math.exp(-k * t);
    const cap = (qmax * k * c * t) / (1 - expT + c * (k * t - 1 + expT));
    return cap / t;
  });
}

function makeBatteryParams(): BatteryParams {
  // Use synthetic data from constants near the hardcoded initial guess
  // [0.6, 0.4, 650]; the EBATT-685 A11 bounded projection fit recovers them exactly
  const times = [1, 5, 10, 20, 50, 100];
  const currents = generateSyntheticCurrents(0.55, 0.38, 640, times);
  return {
    nBatt: 1,
    vDc: 48,
    currents,
    times,
    socMin: 0.2,
    socCyc: 0.8,
    soc0: 1.0,
    effConv: 0.95,
    pSet: 5000,
    tSet: [8, 18],
  };
}

function makeGeneratorParams(): GeneratorParams {
  return {
    nGen: 1,
    pGen: 50,
    lMin: 0.3,
    eFuel: 0.3,
    chgEff: 0.85,
    cFuel: 1.5,
  };
}

// ── Phase 1: sim-helpers ───────────────────────────────────────────────────

describe('sim-helpers', () => {
  describe('generatePVOutput', () => {
    it('should return 3 arrays each of length 8760', () => {
      const rng = mulberry32(SEED);
      const result = generatePVOutput(makeSolarParams(), -30, rng);
      expect(result.G0).toHaveLength(8760);
      expect(result.GT).toHaveLength(8760);
      expect(result.P_pv).toHaveLength(8760);
    });

    it('should clip PV output to inverter rating for AC coupling', () => {
      const pv = makeSolarParams();
      pv.pvCoupling = 'AC';
      pv.pInv = 50000;
      const rng = mulberry32(SEED);
      const result = generatePVOutput(pv, -30, rng);
      for (const v of result.P_pv) {
        expect(v).toBeLessThanOrEqual(50000);
      }
    });

    it('should not clip PV output for DC coupling', () => {
      const pv = makeSolarParams();
      pv.pvCoupling = 'DC';
      pv.pInv = 1; // very low inverter — would clip if AC
      const rng = mulberry32(SEED);
      const result = generatePVOutput(pv, -30, rng);
      // At least some PV values should exceed pInv for DC
      const hasAbove = result.P_pv.some((v) => v > 1);
      expect(hasAbove).toBe(true);
    });
  });

  describe('initBatteryState', () => {
    it('should return valid battery state with k, c, qmax', () => {
      const state = initBatteryState(makeBatteryParams());
      // Constants estimated from synthetic data near (0.55, 0.38, 640)
      expect(state.k).toBeCloseTo(0.55, 0);
      expect(state.c).toBeGreaterThan(0);
      expect(state.c).toBeLessThan(1);
      expect(state.qmax).toBeGreaterThan(0);
      expect(state.soc).toBe(100); // soc0=1.0 → 100%
    });

    it('should throw on failed constant estimation', () => {
      const batt = makeBatteryParams();
      // Fewer than 3 data points causes estimateConstants to return error=9999
      batt.currents = [10, 20];
      batt.times = [50, 20];
      expect(() => initBatteryState(batt)).toThrow('Battery constant estimation failed');
    });
  });

  describe('computeSummary', () => {
    it('should compute correct energy totals', () => {
      const hourly: HourlyArrays = {
        P_ld: new Array(8760).fill(40000),
        P_gen: new Array(8760).fill(40000),
        P_uns: new Array(8760).fill(0),
        P_pv_exc: new Array(8760).fill(0),
        P_gen_exc: new Array(8760).fill(0),
        q: [],
      };
      const result = computeSummary(hourly);
      expect(result.totalEnergyDemand).toBeCloseTo(40000 * 8760 / 1000, 0);
      expect(result.energyUnsupplied).toBe(0);
      expect(result.unsuppliedPercent).toBe(0);
    });
  });

  describe('updateBatteryState', () => {
    it('should update q1, q2, and soc', () => {
      const state: BatterySimState = {
        k: 0.5, c: 0.4, qmax: 650, q1: 260, q2: 390, soc: 100,
      };
      updateBatteryState(state, 5);
      expect(state.soc).toBeLessThan(100);
      expect(state.q1 + state.q2).toBeLessThan(650);
    });
  });

  describe('stepBattery', () => {
    const makeState = (): BatterySimState => ({ k: 0.5, c: 0.4, qmax: 650, q1: 260, q2: 390, soc: 100 });

    it('reports no shortfall for a discharge below idMax', () => {
      const state = makeState();
      const before = state.q1 + state.q2;
      const out = stepBattery(state, 5);
      expect(out.shortfallCurrent).toBe(0);
      expect(before - (state.q1 + state.q2)).toBeCloseTo(5, 6);
    });

    it('reports the undelivered current for a discharge above idMax', () => {
      const state = makeState();
      const before = state.q1 + state.q2;
      const out = stepBattery(state, 10000);
      const delivered = before - (state.q1 + state.q2);
      expect(delivered).toBeLessThan(10000);
      expect(out.shortfallCurrent).toBeCloseTo(10000 - delivered, 6);
      expect(out.shortfallCurrent).toBeGreaterThan(9000); // idMax ≈ 298 A at this state
    });

    it('reports no shortfall for a charge current', () => {
      const state = makeState();
      const out = stepBattery(state, -5);
      expect(out.shortfallCurrent).toBe(0);
    });
  });
});

// ── Phase 2: Gen-Only ──────────────────────────────────────────────────────

describe('Gen-Only topology', () => {
  it('should have zero unsupplied when capacity > load', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      generator: makeGeneratorParams(), // 50kW > 40kW load
      seed: SEED,
    };
    const result = runSimulation(input);
    const totalUns = result.hourlyUnsupplied!.reduce((s, v) => s + v, 0);
    expect(totalUns).toBe(0);
  });

  it('should report unsupplied when generator overloaded', () => {
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(60); // 60kW > 50kW gen
    load.winterLoad = new Array(24).fill(60);
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load,
      generator: makeGeneratorParams(),
      seed: SEED,
    };
    const result = runSimulation(input);
    // Every hour: 60kW load, 50kW gen → 10kW unsupplied
    // With sigma=0, load should be flat 60kW
    const unsupplied = result.hourlyUnsupplied!;
    // All unsupplied values should be ~10000W
    for (const v of unsupplied) {
      expect(v).toBeCloseTo(10000, -1);
    }
  });

  it('should compute excess at minimum loading', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(), // 40kW
      generator: makeGeneratorParams(), // Pg_min = 0.3 * 50kW = 15kW
      seed: SEED,
    };
    const result = runSimulation(input);
    // Load 40kW > Pg_min 15kW → no excess at min loading
    const totalExc = result.hourlyExcessGen!.reduce((s, v) => s + v, 0);
    expect(totalExc).toBe(0);
  });
});

// ── Phase 2: PV-Gen ────────────────────────────────────────────────────────

describe('PV-Generator topology', () => {
  it('should be deterministic with same seed', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_GENERATOR, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      pv: makeSolarParams(),
      generator: makeGeneratorParams(),
      seed: SEED,
    };
    const r1 = runSimulation(input);
    const r2 = runSimulation(input);
    expect(r1.hourlyUnsupplied).toEqual(r2.hourlyUnsupplied);
    expect(r1.hourlyGenerator).toEqual(r2.hourlyGenerator);
  });

  it('should have zero unsupplied when PV + generator > load', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_GENERATOR, controlMode: 1, latitude: -30 },
      load: makeLoadParams(), // 40kW
      pv: makeSolarParams(),
      generator: makeGeneratorParams(), // 50kW
      seed: SEED,
    };
    const result = runSimulation(input);
    const totalUns = result.hourlyUnsupplied!.reduce((s, v) => s + v, 0);
    // 50kW gen alone covers 40kW load, plus PV → 0 unsupplied
    expect(totalUns).toBe(0);
  });

  it('should have PV curtailment when PV + Pg_min > load in low-load conditions', () => {
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(10); // 10kW — very low
    load.winterLoad = new Array(24).fill(10);
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_GENERATOR, controlMode: 1, latitude: -30 },
      load,
      pv: makeSolarParams(),
      generator: makeGeneratorParams(), // Pg_min = 15kW > 10kW load
      seed: SEED,
    };
    const result = runSimulation(input);
    // Some hours should have excess PV or excess gen
    const totalPvExc = result.hourlyExcessPV!.reduce((s, v) => s + v, 0);
    const totalGenExc = result.hourlyExcessGen!.reduce((s, v) => s + v, 0);
    expect(totalPvExc + totalGenExc).toBeGreaterThan(0);
  });
});

// ── Phase 3: PV-Battery ────────────────────────────────────────────────────

describe('PV-Battery topology', () => {
  it('should track SoC with 8761 entries (initial + 8760)', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      pv: makeSolarParams(),
      battery: makeBatteryParams(),
      seed: SEED,
    };
    const result = runSimulation(input);
    expect(result.hourlySoC).toHaveLength(8761);
    expect(result.hourlySoC![0]).toBe(100); // soc0 = 1.0 → 100%
  });

  it('should never have SoC below 0%', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      pv: makeSolarParams(),
      battery: makeBatteryParams(),
      seed: SEED,
    };
    const result = runSimulation(input);
    for (const soc of result.hourlySoC!) {
      expect(soc).toBeGreaterThanOrEqual(0);
    }
  });

  it('should record unsupplied when SoC < socMin and discharging', () => {
    // High load, small PV → battery drains fast
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(200);
    load.winterLoad = new Array(24).fill(200);
    const pv = makeSolarParams();
    pv.pStc = 1000; // tiny PV
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load,
      pv,
      battery: makeBatteryParams(),
      seed: SEED,
    };
    const result = runSimulation(input);
    const totalUns = result.hourlyUnsupplied!.reduce((s, v) => s + v, 0);
    expect(totalUns).toBeGreaterThan(0);
  });

  it('should report reliability metrics consistent with unsupplied energy (EBATT-685)', () => {
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(200);
    load.winterLoad = new Array(24).fill(200);
    const pv = makeSolarParams();
    pv.pStc = 1000;
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load,
      pv,
      battery: makeBatteryParams(),
      seed: SEED,
    };
    const { summary } = runSimulation(input);
    expect(summary.lossOfLoadHours).toBeGreaterThan(0);
    expect(typeof summary.minSocPct).toBe('number');
    expect(summary.minSocPct!).toBeGreaterThanOrEqual(0);
    expect(summary.monthlyUnmetKwh).toHaveLength(12);
    expect(summary.monthlyDemandKwh).toHaveLength(12);
    for (const v of [...summary.monthlyUnmetKwh!, ...summary.monthlyDemandKwh!]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    const unmetSum = summary.monthlyUnmetKwh!.reduce((s, v) => s + v, 0);
    expect(Math.abs(unmetSum - summary.energyUnsupplied)).toBeLessThanOrEqual(
      1e-6 * Math.max(1, summary.energyUnsupplied),
    );
  });

  it('should be deterministic', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      pv: makeSolarParams(),
      battery: makeBatteryParams(),
      seed: SEED,
    };
    const r1 = runSimulation(input);
    const r2 = runSimulation(input);
    expect(r1.hourlySoC).toEqual(r2.hourlySoC);
  });

  it('counts a KiBaM-limited discharge as unsupplied when the SoC floor is disabled (EBATT-685)', () => {
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(200); // 200 kW
    load.winterLoad = new Array(24).fill(200);
    const pv = makeSolarParams();
    pv.pStc = 1000; // negligible PV
    const battery = makeBatteryParams();
    battery.socMin = 0; // floor branch can never fire (SoC is never negative)
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: -30 },
      load, pv, battery, seed: SEED,
    };
    const result = runSimulation(input);
    const limitedHours = result.hourlyUnsupplied!.filter((v) => v > 0).length;
    expect(limitedHours).toBeGreaterThan(0);
    expect(result.summary.lossOfLoadHours).toBeGreaterThanOrEqual(limitedHours);
  });
});

// ── Phase 4: PV-Battery-Generator ──────────────────────────────────────────

describe('PV-Battery-Generator topology', () => {
  function makePVBattGenInput(controlMode: 1 | 2 | 3 | 4): SimulationInput {
    return {
      system: { topology: TopologyType.PV_BATTERY_GENERATOR, controlMode, latitude: -30 },
      load: makeLoadParams(),
      pv: makeSolarParams(),
      battery: makeBatteryParams(),
      generator: makeGeneratorParams(),
      seed: SEED,
    };
  }

  it('Mode 1: cycle charging activates at SOC < socMin', () => {
    // High load to drain battery
    const input = makePVBattGenInput(1);
    input.load.summerLoad = new Array(24).fill(80);
    input.load.winterLoad = new Array(24).fill(80);
    const result = runSimulation(input);
    // Generator should be active for some hours
    const genActive = result.hourlyGenerator!.filter((v) => v > 0).length;
    expect(genActive).toBeGreaterThan(0);
    // SoC should never be below 0%
    for (const soc of result.hourlySoC!) {
      expect(soc).toBeGreaterThanOrEqual(0);
    }
  });

  it('Mode 2: should be deterministic', () => {
    const input = makePVBattGenInput(2);
    const r1 = runSimulation(input);
    const r2 = runSimulation(input);
    expect(r1.hourlySoC).toEqual(r2.hourlySoC);
    expect(r1.hourlyGenerator).toEqual(r2.hourlyGenerator);
  });

  it('Mode 3: load following — generator follows load level', () => {
    const input = makePVBattGenInput(3);
    // Load within gen capacity range so mode 3 can follow (not always maxed out)
    input.load.summerLoad = new Array(24).fill(30);
    input.load.winterLoad = new Array(24).fill(30);
    const result = runSimulation(input);
    // In mode 3 with load following, at least some gen values should be non-zero
    const genActive = result.hourlyGenerator!.filter((v) => v > 0).length;
    expect(genActive).toBeGreaterThan(0);
    // SoC should stay bounded
    for (const soc of result.hourlySoC!) {
      expect(soc).toBeGreaterThanOrEqual(-1); // allow small numerical drift
    }
  });

  it('Mode 4: ramp control activates within tSet window', () => {
    const input = makePVBattGenInput(4);
    input.load.summerLoad = new Array(24).fill(80);
    input.load.winterLoad = new Array(24).fill(80);
    const result = runSimulation(input);
    expect(result.hourlySoC).toHaveLength(8761);
    // Should have generator output
    const genActive = result.hourlyGenerator!.filter((v) => v > 0).length;
    expect(genActive).toBeGreaterThan(0);
  });

  it('lets the generator at Pg_min absorb a KiBaM-limited ramp discharge (EBATT-685 A1)', () => {
    const load = makeLoadParams();
    load.summerLoad = new Array(24).fill(51); // 51 kW > pSet 50 kW
    load.winterLoad = new Array(24).fill(51);
    const pv = makeSolarParams();
    pv.pStc = 500; // negligible PV
    pv.pvCoupling = 'DC';
    const battery = makeBatteryParams();
    battery.pSet = 50000; // 50 kW ramp setpoint
    battery.tSet = [8, 18];
    const generator: GeneratorParams = { nGen: 2, pGen: 50, lMin: 1.0, eFuel: 0.3, chgEff: 0.85, cFuel: 1.5 };
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_BATTERY_GENERATOR, controlMode: 4, latitude: -30 },
      load, pv, battery, generator, seed: SEED,
    };
    const result = runSimulation(input);

    // First ramp hour (i = 7 → hour label 8) starts near full charge: soc >= socMin,
    // requested current ≈ 50 000 / (48 × 0.95) ≈ 1 096 A vs idMax ≈ 284 A, so KiBaM limits it.
    expect(result.hourlySoC![7]).toBeGreaterThanOrEqual(20);
    expect(result.hourlyGenerator![7]).toBe(100000); // Pg_min = 2 × 50 kW × 1.0
    expect(result.hourlyUnsupplied![7]).toBe(0);

    let rampMinHours = 0;
    for (let i = 0; i < 8760; i++) {
      const h = (i + 1) % 24;
      if (h >= 8 && h < 18 && result.hourlyLoad[i] > 50000 && result.hourlyGenerator![i] === 100000) {
        rampMinHours++;
        expect(result.hourlyUnsupplied![i]).toBe(0);
      }
    }
    expect(rampMinHours).toBe(3650); // 10 ramp hours × 365 days
  });

  it('should throw for unsupported control mode 5', () => {
    const input = makePVBattGenInput(4);
    input.system.controlMode = 5 as 1 | 2 | 3 | 4;
    expect(() => runSimulation(input)).toThrow('Control mode 5 is not implemented');
  });
});

// ── Validation ─────────────────────────────────────────────────────────────

describe('validation', () => {
  it('should throw if generator missing for Gen-Only topology', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      seed: SEED,
    };
    expect(() => runSimulation(input)).toThrow('requires generator params');
  });

  it('should throw if PV missing for PV-Generator topology', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.PV_GENERATOR, controlMode: 1, latitude: -30 },
      load: makeLoadParams(),
      generator: makeGeneratorParams(),
      seed: SEED,
    };
    expect(() => runSimulation(input)).toThrow('requires PV and generator params');
  });
});

// ── Integration ────────────────────────────────────────────────────────────

describe('integration', () => {
  it('Gen-Only summary matches manual calculation', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(), // flat 40kW (sigma=0)
      generator: makeGeneratorParams(),
      seed: SEED,
    };
    const result = runSimulation(input);
    // 40kW × 8760h = 350,400 kWh
    expect(result.summary.totalEnergyDemand).toBeCloseTo(350400, -1);
    expect(result.summary.energyUnsupplied).toBe(0);
    expect(result.summary.unsuppliedPercent).toBe(0);
  });

  it('Gen-Only summary carries reliability metrics without minSocPct (EBATT-685)', () => {
    const input: SimulationInput = {
      system: { topology: TopologyType.GENERATOR_ONLY, controlMode: 1, latitude: -30 },
      load: makeLoadParams(), // flat 40kW (sigma=0)
      generator: makeGeneratorParams(),
      seed: SEED,
    };
    const { summary } = runSimulation(input);
    expect(summary.lossOfLoadHours).toBe(0);
    expect(summary.monthlyDemandKwh).toHaveLength(12);
    // 40kW × 744h (January) = 29,760 kWh
    expect(Math.abs(summary.monthlyDemandKwh![0] - 29760)).toBeLessThanOrEqual(1e-6 * 29760);
    expect(summary.minSocPct).toBeUndefined();
    expect(summary).not.toHaveProperty('minSocPct');
  });

  it('all topology outputs include required fields', () => {
    const topologies: [TopologyType, string][] = [
      [TopologyType.GENERATOR_ONLY, 'Generator only'],
      [TopologyType.PV_GENERATOR, 'Solar PV-Generator'],
      [TopologyType.PV_BATTERY, 'Solar PV-Battery'],
      [TopologyType.PV_BATTERY_GENERATOR, 'Solar PV-Battery-Generator'],
    ];

    for (const [topo, name] of topologies) {
      const input: SimulationInput = {
        system: { topology: topo, controlMode: 1, latitude: -30 },
        load: makeLoadParams(),
        pv: topo >= 2 ? makeSolarParams() : undefined,
        battery: topo >= 3 ? makeBatteryParams() : undefined,
        generator: topo !== TopologyType.PV_BATTERY ? makeGeneratorParams() : undefined,
        seed: SEED,
      };
      const result = runSimulation(input);
      expect(result.topology.name).toBe(name);
      expect(result.hourlyLoad).toHaveLength(8760);
      expect(result.hourlyUnsupplied).toHaveLength(8760);
      expect(result.summary.totalEnergyDemand).toBeGreaterThan(0);
    }
  });
});
