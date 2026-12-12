/**
 * Battery model pins — EBATT-944 Sprint 4.
 *
 * Three independent checks: the KiBaM body built from a CYC-1 bank reproduces
 * the bank's kWh, `buildSimulationInput` carries the given bank through
 * unchanged, and the user-entered (fine-tune) simulation of the default form
 * reproduces a recorded summary. `server-only` is stubbed as in the goldens and
 * chron-sim suites; no engine file or goldens fixture is touched.
 */
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import {
  buildBatteryParams,
  buildSimulationInput,
} from '@/lib/hybrid-calculator/auto-sizer/simulation-input';
import { sizeQuickDesignBatteries } from '@/lib/hybrid-calculator/auto-sizer/cyc-battery';
import type {
  QuickDesignBatterySizing,
  QuickDesignInput,
} from '@/lib/hybrid-calculator/auto-sizer/types';
import { estimateBatteryCapacityKWh } from '@/lib/hybrid-calculator/cost-model';
import { convertFormToSimulationInput } from '@/lib/hybrid-calculator/input-converter';
import { createDefaultFormState } from '@/lib/hybrid-calculator/form-defaults';
import { runSimulation } from '@/lib/hybrid-calculator/engine/chron-sim';
import { TopologyType } from '@/lib/hybrid-calculator/engine/types';

const SIZING: QuickDesignBatterySizing = {
  methodVersion: 'CYC-1',
  standard: 'AS/NZS 4509.2:2010',
  governingCheck: 'energy-storage',
  designTemperatureC: 29.2,
  systemVoltage: 48,
  installedAh: 16027,
  batteryKWh: (16027 * 48) / 1000,
  nBatt: 161,
  socMin: 0.2,
  batteryShare: 0.5,
  designMarginNote: null,
  provisional: null,
  warnings: [],
  notChecked: [],
};

const INPUT: QuickDesignInput = {
  applicationId: 'telecom',
  size: 'medium',
  location: { latitude: -1.29, longitude: 36.82 },
  autonomyHours: 12,
  budgetPreference: 'balanced',
};

function flatDay(): number[] {
  return Array.from({ length: 24 }, () => 1);
}

describe('buildBatteryParams', () => {
  it('turns the CYC-1 bank into the five-point KiBaM body', () => {
    const params = buildBatteryParams(SIZING);
    const perUnitAh = SIZING.installedAh / SIZING.nBatt;
    const c10Current = perUnitAh / 10;

    expect(params.nBatt).toBe(161);
    expect(params.vDc).toBe(48);
    expect(params.socMin).toBe(0.2);
    expect(params.times).toEqual([1, 3, 5, 8, 10]);
    [6, 2.6, 1.8, 1.2, 1].forEach((factor, i) => {
      expect(params.currents[i]).toBeCloseTo(c10Current * factor, 12);
    });
  });
});

describe('CYC-1 capacity through the cost model', () => {
  it('sizes the simulation bank so estimateBatteryCapacityKWh equals batteryKWh', () => {
    const battery = sizeQuickDesignBatteries(INPUT)[1];
    const input = buildSimulationInput({
      scaledSummerLoads: flatDay(),
      scaledWinterLoads: flatDay(),
      latitude: -1.29,
      pvWatts: 0,
      battery: buildBatteryParams(battery),
      generatorKW: 0,
      controlMode: 1,
      fuelCostPerLitre: 1.6,
    });

    expect(estimateBatteryCapacityKWh(input)).toBeCloseTo(battery.batteryKWh, 9);
  });
});

describe('buildSimulationInput', () => {
  it('uses the passed bank and its curve peaks at the per-unit Ah', () => {
    const params = buildBatteryParams(SIZING);
    const input = buildSimulationInput({
      scaledSummerLoads: flatDay(),
      scaledWinterLoads: flatDay(),
      latitude: -1.29,
      pvWatts: 0,
      battery: params,
      generatorKW: 0,
      controlMode: 1,
      fuelCostPerLitre: 1.6,
    });
    const perUnitAh = SIZING.installedAh / SIZING.nBatt;

    expect(input.battery?.nBatt).toBe(params.nBatt);
    expect(input.battery?.vDc).toBe(params.vDc);
    expect(input.battery?.socMin).toBe(params.socMin);
    expect(input.battery?.currents).toEqual(params.currents);

    const curveMaxAh = Math.max(...params.currents.map((current, i) => current * params.times[i]));
    expect(curveMaxAh).toBeCloseTo(perUnitAh, 9);
  });
});

describe('user-entered simulation pin (fine-tune default body)', () => {
  it('reproduces the recorded summary of the default form at seed 42', () => {
    const form = { ...createDefaultFormState(), topology: TopologyType.PV_BATTERY_GENERATOR };
    const input = convertFormToSimulationInput(form, 42);
    const output = runSimulation(input);

    expect(output.summary.totalEnergyDemand).toBeCloseTo(359059.61478620797, 6);
    expect(output.summary.energyUnsupplied).toBeCloseTo(28884.30091346158, 6);
    expect(output.summary.unsuppliedPercent).toBeCloseTo(8.044430429932902, 6);
    expect(output.summary.lossOfLoadHours).toBe(2633);
    expect(output.summary.minSocPct!).toBeCloseTo(30, 6);
  });
});
