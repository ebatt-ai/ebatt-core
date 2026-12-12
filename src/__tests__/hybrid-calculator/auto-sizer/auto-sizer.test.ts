/**
 * Auto-Sizer Integration Tests — EBATT-109 Sprint 1
 *
 * Tests 150 combinations: 10 presets × 3 sizes × 5 autonomy values.
 * Validates that every combination produces valid SimulationInput configs.
 */

import { describe, it, expect } from 'vitest';
import { generateQuickDesignScenarios } from '@/lib/hybrid-calculator/auto-sizer/auto-sizer';
import { LOAD_PRESETS } from '@/lib/hybrid-calculator/load-presets';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import { estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model/component-costs';
import type {
  QuickDesignInput,
  QuickDesignSize,
  AutonomyHours,
  AutoSizerOutput,
  QuickDesignBatterySizing,
} from '@/lib/hybrid-calculator/auto-sizer/types';
import { AUTONOMY_OPTIONS } from '@/lib/hybrid-calculator/auto-sizer/types';

// Wall-clock budget. Meaningful on a known machine, meaningless on a shared CI
// runner: the assertion below measured 220.87ms against its 200ms bound on the
// iwo-dbos worker while passing on a 20-core host (EBATT-391 §1.3a). It measures
// the runner, not the product, so it must not gate merges — the same call
// EBATT-390 made for the GPU-dependent E2E rows. Runs by default; CI sets
// PERF_ASSERTIONS=off.
const perfIt = process.env.PERF_ASSERTIONS === 'off' ? it.skip : it;

const SIZES: QuickDesignSize[] = ['small', 'medium', 'large'];

const DEFAULT_LOCATION = { latitude: -1.29, longitude: 36.82, country: 'KE' };

/**
 * EBATT-944 Sprint 3: the auto-sizer now takes the three CYC-1 batteries as a
 * required argument. These are honest, distinct fixtures (not engine output), so
 * the 285-combination loop still exercises the scenario wiring.
 */
const BATTERIES: readonly [
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
  QuickDesignBatterySizing,
] = [
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 100,
    batteryKWh: (100 * 48) / 1000,
    nBatt: 1,
    socMin: 0.2,
    batteryShare: 0.4,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 200,
    batteryKWh: (200 * 48) / 1000,
    nBatt: 2,
    socMin: 0.2,
    batteryShare: 0.5,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
  {
    methodVersion: 'CYC-1',
    standard: 'AS/NZS 4509.2:2010',
    governingCheck: 'energy-storage',
    designTemperatureC: 29.2,
    systemVoltage: 48,
    installedAh: 300,
    batteryKWh: (300 * 48) / 1000,
    nBatt: 3,
    socMin: 0.2,
    batteryShare: 0.6,
    designMarginNote:
      'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
    provisional: null,
    warnings: [],
    notChecked: [],
  },
];

function makeInput(
  applicationId: string,
  size: QuickDesignSize,
  autonomyHours: AutonomyHours,
): QuickDesignInput {
  return {
    applicationId,
    size,
    location: DEFAULT_LOCATION,
    autonomyHours,
    budgetPreference: 'balanced',
  };
}

function validateOutput(
  output: AutoSizerOutput,
  batteries: readonly QuickDesignBatterySizing[],
): void {
  expect(output.scenarios).toHaveLength(3);
  expect(output.peakSunHours).toBeGreaterThan(0);
  expect(output.regionId).toBeTruthy();

  const labels = output.scenarios.map(s => s.label);
  expect(labels).toEqual(['Economy', 'Balanced', 'Premium']);

  const budgets = output.scenarios.map(s => s.budgetPreference);
  expect(budgets).toEqual(['economy', 'balanced', 'premium']);

  output.scenarios.forEach((scenario, index) => {
    const { simulationInput: sim, metrics } = scenario;

    // SimulationInput structure
    expect(sim.system.topology).toBe(TopologyType.PV_BATTERY_GENERATOR);
    expect(sim.system.controlMode).toBeGreaterThanOrEqual(1);
    expect(sim.system.controlMode).toBeLessThanOrEqual(4);
    expect(sim.load.summerLoad).toHaveLength(24);
    expect(sim.load.winterLoad).toHaveLength(24);
    const expectedHemisphere = output.input.location.latitude >= 0 ? 'north' : 'south';
    expect(sim.load.hemisphere).toBe(expectedHemisphere);

    // PV params
    expect(sim.pv).toBeDefined();
    expect(sim.pv!.pStc).toBeGreaterThan(0);
    expect(sim.pv!.pInv).toBeGreaterThan(0);
    expect(sim.pv!.monthlyKtm).toHaveLength(12);
    expect(sim.pv!.ambientTemp).toHaveLength(12);
    for (const ktm of sim.pv!.monthlyKtm) {
      expect(ktm).toBeGreaterThanOrEqual(0.1);
      expect(ktm).toBeLessThanOrEqual(0.9);
    }

    // Battery params
    expect(sim.battery).toBeDefined();
    expect(sim.battery!.nBatt).toBeGreaterThanOrEqual(1);
    expect(sim.battery!.vDc).toBeGreaterThan(0);
    expect(sim.battery!.currents).toHaveLength(5);
    expect(sim.battery!.times).toHaveLength(5);
    expect(sim.battery!.socMin).toBeGreaterThan(0);
    expect(sim.battery!.socMin).toBeLessThan(1);

    // Generator params
    expect(sim.generator).toBeDefined();
    expect(sim.generator!.pGen).toBeGreaterThan(0);
    expect(sim.generator!.nGen).toBe(1);

    // Metrics ranges
    expect(metrics.estimatedCapex).toBeGreaterThan(0);
    expect(metrics.estimatedLCOE).toBeGreaterThan(0);
    expect(metrics.estimatedLCOE).toBeLessThan(10);
    expect(metrics.renewableFraction).toBeGreaterThanOrEqual(0);
    expect(metrics.renewableFraction).toBeLessThanOrEqual(1);
    expect(metrics.monthlyFuelCost).toBeGreaterThanOrEqual(0);
    expect(metrics.co2SavingsKgYear).toBeGreaterThanOrEqual(0);

    // EBATT-944: the scenario carries its CYC-1 battery and the body matches it.
    expect(scenario.batterySizing).toBe(batteries[index]);
    expect(sim.battery!.nBatt).toBe(batteries[index].nBatt);
    expect(sim.battery!.vDc).toBe(batteries[index].systemVoltage);
    expect(sim.battery!.socMin).toBe(batteries[index].socMin);
    expect(estimateBatteryCapacityKWh(sim)).toBeCloseTo(
      batteries[index].batteryKWh,
      9,
    );
  });
}

describe('generateQuickDesignScenarios — 285 combinations', () => {
  const presetIds = LOAD_PRESETS.map(p => p.id);
  expect(presetIds).toHaveLength(19);

  for (const presetId of presetIds) {
    for (const size of SIZES) {
      for (const autonomy of AUTONOMY_OPTIONS) {
        it(`should produce valid output for ${presetId}/${size}/${autonomy}h`, () => {
          const input = makeInput(presetId, size, autonomy);
          const output = generateQuickDesignScenarios(input, BATTERIES);
          validateOutput(output, BATTERIES);
        });
      }
    }
  }
});

describe('generateQuickDesignScenarios — scenario ordering', () => {
  it('should have economy with lowest capex and premium with highest', () => {
    const input = makeInput('telecom', 'medium', 12);
    const output = generateQuickDesignScenarios(input, BATTERIES);

    const [economy, balanced, premium] = output.scenarios;

    expect(economy.metrics.estimatedCapex)
      .toBeLessThan(premium.metrics.estimatedCapex);
    expect(balanced.metrics.estimatedCapex)
      .toBeLessThanOrEqual(premium.metrics.estimatedCapex);
  });

  it('should have premium with highest renewable fraction', () => {
    const input = makeInput('telecom', 'medium', 12);
    const output = generateQuickDesignScenarios(input, BATTERIES);

    const [economy, , premium] = output.scenarios;

    expect(premium.metrics.renewableFraction)
      .toBeGreaterThanOrEqual(economy.metrics.renewableFraction);
  });

  it('should have economy with highest monthly fuel cost', () => {
    const input = makeInput('residential', 'medium', 8);
    const output = generateQuickDesignScenarios(input, BATTERIES);

    const [economy, , premium] = output.scenarios;

    expect(economy.metrics.monthlyFuelCost)
      .toBeGreaterThanOrEqual(premium.metrics.monthlyFuelCost);
  });
});

describe('generateQuickDesignScenarios — edge cases', () => {
  it('should throw for unknown application ID', () => {
    const input: QuickDesignInput = {
      applicationId: 'nonexistent',
      size: 'medium',
      location: DEFAULT_LOCATION,
      autonomyHours: 8,
      budgetPreference: 'balanced',
    };

    expect(() => generateQuickDesignScenarios(input, BATTERIES)).toThrow(
      /Unknown application preset/,
    );
  });

  it('should handle equatorial location', () => {
    const input = makeInput('rural-clinic', 'small', 24);
    input.location = { latitude: 0, longitude: 0 };
    const output = generateQuickDesignScenarios(input, BATTERIES);

    expect(output.peakSunHours).toBeCloseTo(5.5, 1);
    validateOutput(output, BATTERIES);
  });

  it('should handle high-latitude location', () => {
    const input = makeInput('edge-data-centre', 'large', 4);
    input.location = { latitude: 65, longitude: 25 };
    const output = generateQuickDesignScenarios(input, BATTERIES);

    expect(output.peakSunHours).toBeLessThan(4);
    validateOutput(output, BATTERIES);
  });

  it('should use provided solar data', () => {
    const input: QuickDesignInput = {
      applicationId: 'telecom',
      size: 'medium',
      location: DEFAULT_LOCATION,
      autonomyHours: 8,
      budgetPreference: 'balanced',
      solarData: {
        monthlyKtm: Array(12).fill(0.55),
        ambientTemp: Array(12).fill(28),
      },
    };

    const output = generateQuickDesignScenarios(input, BATTERIES);

    for (const scenario of output.scenarios) {
      expect(scenario.simulationInput.pv!.monthlyKtm).toEqual(
        Array(12).fill(0.55),
      );
    }
  });

  it('should use sub-saharan-africa region for Kenyan location', () => {
    const input = makeInput('telecom', 'medium', 8);
    const output = generateQuickDesignScenarios(input, BATTERIES);

    expect(output.regionId).toBe('sub-saharan-africa');
  });

  it('should use global region for unmapped country', () => {
    const input = makeInput('telecom', 'medium', 8);
    input.location = { latitude: 40, longitude: -74, country: 'US' };
    const output = generateQuickDesignScenarios(input, BATTERIES);

    expect(output.regionId).toBe('global');
  });
});

describe('generateQuickDesignScenarios — performance', () => {
  perfIt('should complete 1000 calls in < 200ms', () => {
    const input = makeInput('telecom', 'medium', 8);

    const start = performance.now();
    for (let i = 0; i < 1000; i++) {
      generateQuickDesignScenarios(input, BATTERIES);
    }
    const elapsed = performance.now() - start;

    expect(elapsed).toBeLessThan(200);
  });
});

describe('generateQuickDesignScenarios — load scaling', () => {
  it('should scale loads by size config factor', () => {
    const small = generateQuickDesignScenarios(
      makeInput('telecom', 'small', 8),
      BATTERIES,
    );
    const medium = generateQuickDesignScenarios(
      makeInput('telecom', 'medium', 8),
      BATTERIES,
    );
    const large = generateQuickDesignScenarios(
      makeInput('telecom', 'large', 8),
      BATTERIES,
    );

    const smallLoad = small.scenarios[1].simulationInput.load.summerLoad[0];
    const mediumLoad = medium.scenarios[1].simulationInput.load.summerLoad[0];
    const largeLoad = large.scenarios[1].simulationInput.load.summerLoad[0];

    // telecom: small=0.5x, medium=1.0x, large=2.0x
    expect(smallLoad).toBeCloseTo(mediumLoad * 0.5, 1);
    expect(largeLoad).toBeCloseTo(mediumLoad * 2.0, 1);
  });
});
