/**
 * Tests for report-helpers.ts — EBATT-103 Sprint 4.
 * Pure function tests: monthly aggregation, formatting, topology-conditional rows.
 */
import { describe, it, expect } from 'vitest';
import {
  monthlyTotals,
  formatKwh,
  formatPercent,
  energyBalanceRows,
  inputSummaryRows,
  monthlyBreakdownRows,
} from '@/lib/hybrid-calculator/report-helpers';
import { HOURS_PER_MONTH } from '@/lib/hybrid-calculator/chart-helpers';
import type { SimulationSummary } from '@/lib/hybrid-calculator/engine/types';
import type { HybridFormState } from '@/lib/hybrid-calculator/form-types';

// ── Helpers ────────────────────────────────────────────────────────────────

function makeHourlyOnes(): number[] {
  return new Array(8760).fill(1);
}

function makeSummary(overrides?: Partial<SimulationSummary>): SimulationSummary {
  return {
    totalEnergyDemand: 1_000_000,
    energyUnsupplied: 50_000,
    unsuppliedPercent: 5,
    ...overrides,
  };
}

function makeFormState(overrides?: Partial<HybridFormState>): HybridFormState {
  return {
    topology: 4,
    latitude: '-33.86',
    longitude: '151.21',
    controlMode: 1,
    summerLoads: new Array(24).fill('5'),
    winterLoads: new Array(24).fill('3'),
    summerSigma: '0.1',
    winterSigma: '0.1',
    loadPreset: 'residential',
    pv: {
      dcOutput: '10', coupling: 'AC', acOutput: '9', powerTempCoefficient: '-0.004',
      environmentalDerating: '0.95', manufacturerToleranceDerating: '0.97',
      efficiency: '0.15', tilt: '30', azimuth: '180', albedo: '0.2',
      monthlyClearness: new Array(12).fill('0.5'),
      monthlyTemps: new Array(12).fill('25'),
    },
    battery: {
      numBatteries: '4', nominalCapacity: '200', nominalVoltage: '48',
      efficiency: '0.95', initialCharge: '80', minCharge: '20', chargeSetpoint: '80',
      pvOutputSetpoint: '5000', rampStartTime: '8', rampStopTime: '18',
      dischargeHours: ['1', '5', '10'], dischargeCurrents: ['200', '100', '50'],
    },
    generator: {
      numGenerators: '2', nominalCapacity: '50', minLoading: '0.3',
      fuelEfficiency: '0.35', chargerEfficiency: '0.85',
    },
    ...overrides,
  };
}

// ── monthlyTotals ──────────────────────────────────────────────────────────

describe('monthlyTotals', () => {
  it('should produce 12 monthly values from 8760 hourly data', () => {
    const result = monthlyTotals(makeHourlyOnes());
    expect(result).toHaveLength(12);
  });

  it('should sum hourly values into correct monthly totals', () => {
    const result = monthlyTotals(makeHourlyOnes());
    // Each hour is 1, so monthly total = hours in that month
    for (let m = 0; m < 12; m++) {
      expect(result[m]).toBe(HOURS_PER_MONTH[m]);
    }
  });

  it('should sum total to 8760 for all-ones input', () => {
    const result = monthlyTotals(makeHourlyOnes());
    const total = result.reduce((a, b) => a + b, 0);
    expect(total).toBe(8760);
  });

  it('should handle shorter arrays gracefully', () => {
    const result = monthlyTotals(new Array(100).fill(2));
    expect(result).toHaveLength(12);
    // First month (744 hours) — only 100 values available, so sum = 100 * 2 = 200
    expect(result[0]).toBe(200);
    // Remaining months should be 0
    for (let m = 1; m < 12; m++) {
      expect(result[m]).toBe(0);
    }
  });
});

// ── formatKwh ──────────────────────────────────────────────────────────────

describe('formatKwh', () => {
  it('should format large values as MWh', () => {
    expect(formatKwh(15_000_000)).toBe('15.0 MWh');
  });

  it('should format medium values as rounded kWh', () => {
    expect(formatKwh(500_000)).toBe('500 kWh');
  });

  it('should format small values with one decimal', () => {
    expect(formatKwh(5_000)).toBe('5.0 kWh');
  });

  it('should format very small values with two decimals', () => {
    expect(formatKwh(500)).toBe('0.50 kWh');
  });
});

// ── formatPercent ──────────────────────────────────────────────────────────

describe('formatPercent', () => {
  it('should format large percentages with one decimal', () => {
    expect(formatPercent(95.123)).toBe('95.1%');
  });

  it('should format small percentages with two decimals', () => {
    expect(formatPercent(3.456)).toBe('3.46%');
  });
});

// ── energyBalanceRows ──────────────────────────────────────────────────────

describe('energyBalanceRows', () => {
  it('should always include demand, unsupplied, and demand met', () => {
    const rows = energyBalanceRows(makeSummary(), 1);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain('Total Energy Demand');
    expect(labels).toContain('Energy Unsupplied');
    expect(labels).toContain('Demand Met');
  });

  it('should hide PV rows for Generator Only (topology 1)', () => {
    const summary = makeSummary({
      pvOutput: { totalGHI: 1000, totalIncident: 900, totalPV: 800, usefulPV: 700, excessPV: 100 },
    });
    const rows = energyBalanceRows(summary, 1);
    const labels = rows.map((r) => r.label);
    expect(labels).not.toContain('Total PV Generation');
  });

  it('should include PV rows for PV topologies', () => {
    const summary = makeSummary({
      pvOutput: { totalGHI: 1000, totalIncident: 900, totalPV: 800, usefulPV: 700, excessPV: 100 },
    });
    const rows = energyBalanceRows(summary, 3);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain('Total PV Generation');
    expect(labels).toContain('Useful PV');
  });

  it('should hide generator rows for PV-Battery (topology 3)', () => {
    const summary = makeSummary({
      generatorOutput: { loadSupplied: 5000, excessGen: 500, fuelUsed: 100 },
    });
    const rows = energyBalanceRows(summary, 3);
    const labels = rows.map((r) => r.label);
    expect(labels).not.toContain('Generator Supplied');
  });

  it('should include battery row for topology >= 3', () => {
    const summary = makeSummary({ batterySupplied: 2000 });
    const rows = energyBalanceRows(summary, 4);
    const labels = rows.map((r) => r.label);
    expect(labels).toContain('Battery Supplied');
  });
});

// ── inputSummaryRows ───────────────────────────────────────────────────────

describe('inputSummaryRows', () => {
  it('should include topology and location', () => {
    const rows = inputSummaryRows(makeFormState());
    const labels = rows.map((r) => r.label);
    expect(labels).toContain('Topology');
    expect(labels).toContain('Latitude');
    expect(labels).toContain('Longitude');
  });

  it('should include control mode only for topology 4', () => {
    const rows4 = inputSummaryRows(makeFormState({ topology: 4 }));
    expect(rows4.map((r) => r.label)).toContain('Control Mode');

    const rows3 = inputSummaryRows(makeFormState({ topology: 3 }));
    expect(rows3.map((r) => r.label)).not.toContain('Control Mode');
  });

  it('should include PV fields for non-generator-only topologies', () => {
    const rows = inputSummaryRows(makeFormState({ topology: 2 }));
    expect(rows.map((r) => r.label)).toContain('PV Peak Power');
  });

  it('should include generator fields for non-PV-battery topologies', () => {
    const rows = inputSummaryRows(makeFormState({ topology: 1 }));
    expect(rows.map((r) => r.label)).toContain('Generator Rated Power');
  });
});

// ── monthlyBreakdownRows ───────────────────────────────────────────────────

describe('monthlyBreakdownRows', () => {
  it('should produce 12 rows', () => {
    const rows = monthlyBreakdownRows(makeHourlyOnes(), 4);
    expect(rows).toHaveLength(12);
  });

  it('should label months correctly', () => {
    const rows = monthlyBreakdownRows(makeHourlyOnes(), 4);
    expect(rows[0].month).toBe('January');
    expect(rows[11].month).toBe('December');
  });

  it('should show N/A for PV when topology is Generator Only', () => {
    const rows = monthlyBreakdownRows(makeHourlyOnes(), 1, makeHourlyOnes());
    expect(rows[0].pv).toBe('N/A');
  });

  it('should show N/A for generator when topology is PV-Battery', () => {
    const rows = monthlyBreakdownRows(makeHourlyOnes(), 3, undefined, makeHourlyOnes());
    expect(rows[0].generator).toBe('N/A');
  });

  it('should show formatted load values', () => {
    const rows = monthlyBreakdownRows(makeHourlyOnes(), 4);
    // January: 744 Wh = 0.74 kWh
    expect(rows[0].load).toBe('0.74 kWh');
  });
});
