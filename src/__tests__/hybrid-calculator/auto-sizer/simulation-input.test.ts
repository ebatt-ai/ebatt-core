/**
 * Simulation Input Builder — Unit Tests (EBATT-944 Sprint 1, updated Sprint 3)
 *
 * Sprint 3 retires the private 200 Ah reference: `buildBatteryParams` now takes
 * the CYC-1 projection and `buildSimulationInput` takes the resulting
 * BatteryParams. The five-point KiBaM curve is unchanged, so the curve's
 * `max(current × time)` is the per-unit Ah and `estimateBatteryCapacityKWh`
 * returns the CYC-1 kWh exactly.
 */

import { describe, it, expect } from 'vitest';
import {
  buildBatteryParams,
  buildSimulationInput,
  estimateMonthlyKtm,
  estimateMonthlyTemp,
} from '@/lib/hybrid-calculator/auto-sizer/simulation-input';
import { estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model/component-costs';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';
import type { QuickDesignBatterySizing } from '@/lib/hybrid-calculator/auto-sizer/types';

const SUMMER = Array(24).fill(10);
const WINTER = Array(24).fill(12);

/** 161 × 100 Ah at 48 V: a realistically shaped CYC-1 projection. */
const SIZING: QuickDesignBatterySizing = {
  methodVersion: 'CYC-1',
  standard: 'AS/NZS 4509.2:2010',
  governingCheck: 'energy-storage',
  designTemperatureC: 29.2,
  systemVoltage: 48,
  installedAh: 16100,
  batteryKWh: (16100 * 48) / 1000,
  nBatt: 161,
  socMin: 0.2,
  batteryShare: 0.5,
  designMarginNote:
    'No design margin applied (ADR-078: none by default; enter designMargin to add one).',
  provisional: null,
  warnings: [],
  notChecked: [],
};

function buildInput(): ReturnType<typeof buildSimulationInput> {
  return buildSimulationInput({
    scaledSummerLoads: SUMMER,
    scaledWinterLoads: WINTER,
    latitude: -1.29,
    pvWatts: 50000,
    battery: buildBatteryParams(SIZING),
    generatorKW: 20,
    controlMode: 2,
    fuelCostPerLitre: 1.2,
  });
}

describe('buildBatteryParams', () => {
  it('should carry the CYC-1 unit count, bus voltage and SoC floor', () => {
    const battery = buildBatteryParams(SIZING);

    expect(battery.nBatt).toBe(161);
    expect(battery.vDc).toBe(48);
    expect(battery.socMin).toBe(0.2);
  });

  it('should build the five-point c10 discharge curve from the per-unit Ah', () => {
    const battery = buildBatteryParams(SIZING);

    expect(battery.currents).toHaveLength(5);
    expect(battery.times).toEqual([1, 3, 5, 8, 10]);
    expect(battery.currents).toEqual([60, 26, 18, 12, 10]);
  });
});

describe('buildSimulationInput', () => {
  it('should use the given battery body', () => {
    const input = buildInput();

    expect(input.system.topology).toBe(TopologyType.PV_BATTERY_GENERATOR);
    expect(input.system.controlMode).toBe(2);
    expect(input.load.summerLoad).toHaveLength(24);
    expect(input.load.winterLoad).toHaveLength(24);
    expect(input.load.hemisphere).toBe('south');
    expect(input.battery!.nBatt).toBe(161);
    expect(input.battery!.vDc).toBe(48);
    expect(input.battery!.socMin).toBe(0.2);
    expect(input.battery!.socCyc).toBe(0.80);
    expect(input.battery!.soc0).toBe(1.0);
    expect(input.battery!.effConv).toBe(0.94);
    expect(input.generator!.pGen).toBe(20);
    expect(input.generator!.eFuel).toBe(0.27);
    expect(input.seed).toBe(42);
  });

  it('should round-trip the CYC-1 kWh through estimateBatteryCapacityKWh', () => {
    const input = buildInput();
    const perUnitAh = SIZING.installedAh / SIZING.nBatt;

    expect(estimateBatteryCapacityKWh(input)).toBeCloseTo(
      (SIZING.nBatt * perUnitAh * SIZING.systemVoltage) / 1000,
      9,
    );
    expect(estimateBatteryCapacityKWh(input)).toBeCloseTo(SIZING.batteryKWh, 9);
  });
});

describe('estimateMonthlyKtm', () => {
  it('should return a flat 0.55 at the equator', () => {
    for (const ktm of estimateMonthlyKtm(0)) {
      expect(ktm).toBeCloseTo(0.55, 12);
    }
  });

  it('should reproduce the documented latitude-45 array', () => {
    const expected = [
      0.4975, 0.48946152422706635, 0.4675, 0.4375, 0.4075,
      0.38553847577293376, 0.3775, 0.3855384757729337, 0.4075,
      0.4375, 0.4675, 0.48946152422706635,
    ];
    const actual = estimateMonthlyKtm(45);
    expect(actual).toHaveLength(12);
    for (let i = 0; i < expected.length; i++) {
      expect(actual[i]).toBeCloseTo(expected[i], 9);
    }
  });
});

describe('estimateMonthlyTemp', () => {
  it('should return a flat 30 at the equator', () => {
    for (const temp of estimateMonthlyTemp(0)) {
      expect(temp).toBeCloseTo(30, 12);
    }
  });

  it('should reproduce the documented latitude-45 array', () => {
    const expected = [
      3, 4.205771365940052, 7.5, 12, 16.5, 19.794228634059948,
      21, 19.794228634059948, 16.5, 12, 7.5, 4.205771365940052,
    ];
    const actual = estimateMonthlyTemp(45);
    expect(actual).toHaveLength(12);
    for (let i = 0; i < expected.length; i++) {
      expect(actual[i]).toBeCloseTo(expected[i], 9);
    }
  });
});
