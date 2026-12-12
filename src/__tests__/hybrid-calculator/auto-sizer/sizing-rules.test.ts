/**
 * Sizing Rules — Unit Tests (EBATT-109 Sprint 1)
 */

import { describe, it, expect } from 'vitest';
import {
  sizePV,
  sizeGenerator,
  computePSH,
  selectVoltage,
  inferRegion,
  computeMetrics,
  NOMINAL_VOLTAGE,
  COUNTRY_REGION_MAP,
  BUDGET_SCENARIOS,
} from '@/lib/hybrid-calculator/auto-sizer/sizing-rules';
import { buildSimulationInput } from '@/lib/hybrid-calculator/auto-sizer/simulation-input';
import { TopologyType, type BatteryParams } from '@/lib/hybrid-calculator/engine/types';
import { DEFAULT_COST_CONFIG } from '@/lib/hybrid-calculator/cost-model/defaults';

/**
 * EBATT-944 Sprint 3: `buildSimulationInput` takes the CYC-1 bank body instead of
 * a kWh scalar (the 200 Ah reference is retired). A fixed 48 V / 100 Ah-per-unit
 * bank keeps the old assertions meaningful.
 */
const BATTERY: BatteryParams = {
  nBatt: 1,
  vDc: 48,
  currents: [600, 260, 180, 120, 100],
  times: [1, 3, 5, 8, 10],
  socMin: 0.2,
  socCyc: 0.8,
  soc0: 1.0,
  effConv: 0.94,
  pSet: 80000,
  tSet: [9, 15],
};

describe('computePSH', () => {
  it('should return ~5.5 at the equator', () => {
    const psh = computePSH(0);
    expect(psh).toBeCloseTo(5.5, 1);
  });

  it('should return lower values at higher latitudes', () => {
    const equator = computePSH(0);
    const temperate = computePSH(45);
    const polar = computePSH(70);

    expect(equator).toBeGreaterThan(temperate);
    expect(temperate).toBeGreaterThan(polar);
  });

  it('should return same value for north and south of equator', () => {
    expect(computePSH(30)).toBeCloseTo(computePSH(-30), 2);
  });

  it('should clamp to [2.0, 6.0] range', () => {
    expect(computePSH(90)).toBeGreaterThanOrEqual(2.0);
    expect(computePSH(0)).toBeLessThanOrEqual(6.0);
  });
});

describe('selectVoltage', () => {
  it('should return 24V for small systems (<= 5 kW)', () => {
    expect(selectVoltage(3)).toBe(24);
    expect(selectVoltage(5)).toBe(24);
  });

  it('should return 48V for medium systems (5-100 kW)', () => {
    expect(selectVoltage(10)).toBe(48);
    expect(selectVoltage(50)).toBe(48);
    expect(selectVoltage(100)).toBe(48);
  });

  it('should return 96V for large systems (> 100 kW)', () => {
    expect(selectVoltage(101)).toBe(96);
    expect(selectVoltage(500)).toBe(96);
  });

  it('should match NOMINAL_VOLTAGE table entries', () => {
    expect(NOMINAL_VOLTAGE).toHaveLength(4);
    expect(NOMINAL_VOLTAGE[0].maxPeakKW).toBe(5);
    expect(NOMINAL_VOLTAGE[3].maxPeakKW).toBe(Infinity);
  });
});

describe('inferRegion', () => {
  it('should return sub-saharan-africa for Nigerian country code', () => {
    expect(inferRegion('NG')).toBe('sub-saharan-africa');
  });

  it('should return southeast-asia for Philippine country code', () => {
    expect(inferRegion('PH')).toBe('southeast-asia');
  });

  it('should return global for unmapped countries', () => {
    expect(inferRegion('US')).toBe('global');
    expect(inferRegion('DE')).toBe('global');
  });

  it('should return global for undefined country', () => {
    expect(inferRegion(undefined)).toBe('global');
    expect(inferRegion('')).toBe('global');
  });

  it('should be case-insensitive', () => {
    expect(inferRegion('ng')).toBe('sub-saharan-africa');
    expect(inferRegion('Ph')).toBe('southeast-asia');
  });

  it('should have entries for all expected SSA countries', () => {
    const ssaCountries = ['NG', 'KE', 'TZ', 'GH', 'ZA', 'ET'];
    for (const code of ssaCountries) {
      expect(COUNTRY_REGION_MAP[code]).toBe('sub-saharan-africa');
    }
  });
});

describe('sizePV', () => {
  it('should return positive watts for valid inputs', () => {
    const watts = sizePV(100, 5.0, 1.0);
    expect(watts).toBeGreaterThan(0);
  });

  it('should scale linearly with coverage fraction', () => {
    const base = sizePV(100, 5.0, 1.0);
    const double = sizePV(100, 5.0, 2.0);
    expect(double).toBeCloseTo(base * 2, -2);
  });

  it('should scale inversely with PSH', () => {
    const highPSH = sizePV(100, 6.0, 1.0);
    const lowPSH = sizePV(100, 3.0, 1.0);
    expect(lowPSH).toBeGreaterThan(highPSH);
  });

  it('should return rounded integer watts', () => {
    const watts = sizePV(100, 5.0, 1.0);
    expect(watts).toBe(Math.round(watts));
  });

  it('should produce reasonable PV for a typical telecom load', () => {
    // Telecom: ~960 kWh/day, PSH ~5.0
    const watts = sizePV(960, 5.0, 1.0);
    const kWp = watts / 1000;
    // Expected: 960 / (5 * 0.8) = 240 kWp
    expect(kWp).toBeGreaterThan(200);
    expect(kWp).toBeLessThan(300);
  });
});

describe('sizeGenerator', () => {
  it('should return positive kW for valid inputs', () => {
    const kW = sizeGenerator(50, 1.0);
    expect(kW).toBeGreaterThan(0);
  });

  it('should return ceiling integer kW', () => {
    const kW = sizeGenerator(50, 1.1);
    expect(kW).toBe(Math.ceil(50 * 1.1));
  });

  it('should scale with sizing fraction', () => {
    const economy = sizeGenerator(50, 1.1);
    const premium = sizeGenerator(50, 0.6);
    expect(economy).toBeGreaterThan(premium);
  });
});

describe('BUDGET_SCENARIOS', () => {
  it('should have economy, balanced, and premium configs', () => {
    expect(BUDGET_SCENARIOS).toHaveProperty('economy');
    expect(BUDGET_SCENARIOS).toHaveProperty('balanced');
    expect(BUDGET_SCENARIOS).toHaveProperty('premium');
  });

  it('should have increasing PV coverage from economy to premium', () => {
    expect(BUDGET_SCENARIOS.economy.pvCoverageFraction)
      .toBeLessThan(BUDGET_SCENARIOS.balanced.pvCoverageFraction);
    expect(BUDGET_SCENARIOS.balanced.pvCoverageFraction)
      .toBeLessThan(BUDGET_SCENARIOS.premium.pvCoverageFraction);
  });

  it('should have decreasing generator sizing from economy to premium', () => {
    expect(BUDGET_SCENARIOS.economy.generatorSizingFraction)
      .toBeGreaterThan(BUDGET_SCENARIOS.premium.generatorSizingFraction);
  });
});

describe('buildSimulationInput', () => {
  const summerLoads = Array(24).fill(10);
  const winterLoads = Array(24).fill(12);

  it('should produce valid SimulationInput structure', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: -5.0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 2,
      fuelCostPerLitre: 1.2,
    });

    expect(input.system.topology).toBe(TopologyType.PV_BATTERY_GENERATOR);
    expect(input.system.controlMode).toBe(2);
    expect(input.system.latitude).toBe(-5.0);
    expect(input.load.summerLoad).toHaveLength(24);
    expect(input.load.winterLoad).toHaveLength(24);
    expect(input.load.hemisphere).toBe('south');
    expect(input.pv).toBeDefined();
    expect(input.battery).toBeDefined();
    expect(input.generator).toBeDefined();
    expect(input.seed).toBe(42);
  });

  it('should set correct PV parameters', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 10.0,
      pvWatts: 75000,
      battery: BATTERY,
      generatorKW: 15,
      controlMode: 1,
      fuelCostPerLitre: 1.0,
    });

    expect(input.pv!.pStc).toBe(75000);
    expect(input.pv!.pInv).toBe(67500);
    expect(input.pv!.monthlyKtm).toHaveLength(12);
    expect(input.pv!.ambientTemp).toHaveLength(12);
    expect(input.pv!.pvCoupling).toBe('DC');
    expect(input.pv!.tilt).toBeGreaterThanOrEqual(5);
    expect(input.pv!.tilt).toBeLessThanOrEqual(45);
  });

  it('should use provided solar data when available', () => {
    const solarData = {
      monthlyKtm: Array(12).fill(0.55),
      ambientTemp: Array(12).fill(28),
    };
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      solarData,
      fuelCostPerLitre: 1.0,
    });

    expect(input.pv!.monthlyKtm).toEqual(solarData.monthlyKtm);
    expect(input.pv!.ambientTemp).toEqual(solarData.ambientTemp);
  });

  it('should set battery params with correct voltage', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      fuelCostPerLitre: 1.0,
    });

    expect(input.battery!.vDc).toBe(48);
    expect(input.battery!.nBatt).toBeGreaterThan(0);
    expect(input.battery!.currents).toHaveLength(5);
    expect(input.battery!.times).toHaveLength(5);
    expect(input.battery!.socMin).toBe(0.20);
    expect(input.battery!.socCyc).toBe(0.80);
    expect(input.battery!.soc0).toBe(1.0);
  });

  it('should set generator params correctly', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 25,
      controlMode: 1,
      fuelCostPerLitre: 1.5,
    });

    expect(input.generator!.pGen).toBe(25);
    expect(input.generator!.nGen).toBe(1);
    expect(input.generator!.cFuel).toBe(1.5);
    expect(input.generator!.lMin).toBe(0.40);
  });
});

describe('computeMetrics', () => {
  const summerLoads = Array(24).fill(10);
  const winterLoads = Array(24).fill(12);

  it('should return all required metric fields', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      fuelCostPerLitre: 1.2,
    });

    const metrics = computeMetrics(input, DEFAULT_COST_CONFIG, 1.2);

    expect(metrics.estimatedCapex).toBeGreaterThan(0);
    expect(metrics.estimatedLCOE).toBeGreaterThan(0);
    expect(metrics.renewableFraction).toBeGreaterThanOrEqual(0);
    expect(metrics.renewableFraction).toBeLessThanOrEqual(1);
    expect(metrics.monthlyFuelCost).toBeGreaterThanOrEqual(0);
    expect(metrics.co2SavingsKgYear).toBeGreaterThanOrEqual(0);
  });

  it('should produce higher renewable fraction for larger PV', () => {
    const smallPV = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 20000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      fuelCostPerLitre: 1.0,
    });
    const largePV = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 100000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      fuelCostPerLitre: 1.0,
    });

    const smallMetrics = computeMetrics(smallPV, DEFAULT_COST_CONFIG, 1.0);
    const largeMetrics = computeMetrics(largePV, DEFAULT_COST_CONFIG, 1.0);

    expect(largeMetrics.renewableFraction)
      .toBeGreaterThan(smallMetrics.renewableFraction);
  });

  it('should return integer capex and CO2 savings', () => {
    const input = buildSimulationInput({
      scaledSummerLoads: summerLoads,
      scaledWinterLoads: winterLoads,
      latitude: 0,
      pvWatts: 50000,
      battery: BATTERY,
      generatorKW: 20,
      controlMode: 1,
      fuelCostPerLitre: 1.2,
    });

    const metrics = computeMetrics(input, DEFAULT_COST_CONFIG, 1.2);

    expect(metrics.estimatedCapex).toBe(Math.round(metrics.estimatedCapex));
    expect(metrics.co2SavingsKgYear).toBe(Math.round(metrics.co2SavingsKgYear));
  });
});
