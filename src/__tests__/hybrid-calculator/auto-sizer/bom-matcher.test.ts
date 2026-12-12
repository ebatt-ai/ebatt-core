/**
 * BOM Product Matcher tests — EBATT-109 Sprint 6 Phase 8
 */
import { describe, it, expect } from 'vitest';
import {
  extractBatteryRequirements,
  computeCapacityFit,
} from '@/lib/hybrid-calculator/auto-sizer/bom-matcher';
import type { QuickDesignScenario } from '@/lib/hybrid-calculator/auto-sizer/types';
import { type SimulationInput, type BatteryParams, TopologyType } from '@/lib/hybrid-calculator/engine/types';

function makeBattery(overrides: Partial<BatteryParams> & { nBatt: number; vDc: number; currents: number[]; times: number[] }): BatteryParams {
  return {
    socMin: 0.2,
    socCyc: 0.8,
    soc0: 0.8,
    effConv: 0.95,
    pSet: 0,
    tSet: [0, 0],
    ...overrides,
  };
}

function makeScenario(battery?: BatteryParams): QuickDesignScenario {
  return {
    label: 'Test',
    budgetPreference: 'balanced',
    simulationInput: {
      system: { topology: TopologyType.PV_BATTERY, controlMode: 1, latitude: 0 },
      battery,
      load: { hourlyKw: new Array(24).fill(5) },
      seed: 42,
    } as unknown as SimulationInput,
    costConfig: {} as QuickDesignScenario['costConfig'],
    metrics: {
      estimatedCapex: 50000,
      estimatedLCOE: 0.35,
      renewableFraction: 0.6,
      monthlyFuelCost: 200,
      co2SavingsKgYear: 5000,
    },
  };
}

describe('extractBatteryRequirements', () => {
  it('derives correct chemistry/voltage/capacity range from scenario', () => {
    const scenario = makeScenario(makeBattery({
      nBatt: 4,
      vDc: 48,
      currents: [100],
      times: [1],
    }));

    const result = extractBatteryRequirements(scenario);
    expect(result).not.toBeNull();
    expect(result!.chemistry).toBe('LiFePO4');
    expect(result!.nominalVoltage).toBe(48);
    expect(result!.requiredUnits).toBe(4);
    // 4 batteries * 48V * 100A * 1h = 19200 Wh = 19.2 kWh
    // totalAh = 19200 / 48 = 400 Ah, perUnit = 100 Ah
    expect(result!.requiredAh).toBeCloseTo(100, 1);
    expect(result!.minCapacityAh).toBeCloseTo(70, 1);
    expect(result!.maxCapacityAh).toBeCloseTo(130, 1);
  });

  it('allows chemistry override', () => {
    const scenario = makeScenario(makeBattery({
      nBatt: 2,
      vDc: 48,
      currents: [50],
      times: [1],
    }));

    const result = extractBatteryRequirements(scenario, 'VRLA');
    expect(result!.chemistry).toBe('VRLA');
  });

  it('returns null for scenario without battery', () => {
    const scenario = makeScenario(undefined);
    expect(extractBatteryRequirements(scenario)).toBeNull();
  });

  it('returns null for zero-unit scenario (generator-only)', () => {
    const scenario = makeScenario(makeBattery({
      nBatt: 0,
      vDc: 48,
      currents: [100],
      times: [1],
    }));

    expect(extractBatteryRequirements(scenario)).toBeNull();
  });
});

describe('computeCapacityFit', () => {
  it('scores 1.0 for exact match', () => {
    expect(computeCapacityFit(100, 100)).toBe(1.0);
  });

  it('scores less than 1.0 for mismatches', () => {
    const score = computeCapacityFit(130, 100);
    expect(score).toBeLessThan(1.0);
    expect(score).toBeGreaterThan(0);
  });

  it('scores 0 for very large mismatch', () => {
    expect(computeCapacityFit(300, 100)).toBe(0);
  });

  it('handles symmetric deviation', () => {
    const over = computeCapacityFit(120, 100);
    const under = computeCapacityFit(80, 100);
    expect(over).toBeCloseTo(under, 2);
  });

  it('returns 0 when requiredAh is 0', () => {
    expect(computeCapacityFit(100, 0)).toBe(0);
  });
});
