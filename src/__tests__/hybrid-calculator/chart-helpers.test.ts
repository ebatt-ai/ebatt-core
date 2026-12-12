import { describe, it, expect } from 'vitest';
import {
  downsampleHourly,
  downsampleMax,
  buildTimeLabels,
  formatWatt,
  exportCsv,
  HOURS_PER_YEAR,
  HOURS_PER_MONTH,
} from '@/lib/hybrid-calculator/chart-helpers';
import type { SimulationOutput } from '@/lib/hybrid-calculator/engine/types';

// ── Helper: generate 8760-element array ──────────────────────────────────────

function makeHourly(valueFn: (i: number) => number): number[] {
  const arr: number[] = [];
  for (let i = 0; i < HOURS_PER_YEAR; i++) arr.push(valueFn(i));
  return arr;
}

// ── downsampleHourly ─────────────────────────────────────────────────────────

describe('downsampleHourly', () => {
  it('returns 8760 elements in hourly mode', () => {
    const data = makeHourly(() => 100);
    expect(downsampleHourly(data, 'hourly')).toHaveLength(HOURS_PER_YEAR);
  });

  it('returns 365 or 366 elements in daily mode', () => {
    const data = makeHourly(() => 100);
    const result = downsampleHourly(data, 'daily');
    expect(result.length).toBe(365);
  });

  it('averages 24 hours into 1 daily bucket correctly', () => {
    // First 24 hours: values 0..23, avg = 11.5
    const data = makeHourly((i) => i);
    const result = downsampleHourly(data, 'daily');
    expect(result[0]).toBeCloseTo(11.5, 5);
  });

  it('returns 53 elements in weekly mode', () => {
    const data = makeHourly(() => 100);
    const result = downsampleHourly(data, 'weekly');
    // 8760 / 168 = 52.14 → ceil = 53
    expect(result.length).toBe(53);
  });

  it('returns 12 elements in monthly mode', () => {
    const data = makeHourly(() => 100);
    const result = downsampleHourly(data, 'monthly');
    expect(result).toHaveLength(12);
  });

  it('computes correct monthly average for constant data', () => {
    const data = makeHourly(() => 500);
    const result = downsampleHourly(data, 'monthly');
    for (const val of result) {
      expect(val).toBeCloseTo(500, 5);
    }
  });
});

// ── downsampleMax ────────────────────────────────────────────────────────────

describe('downsampleMax', () => {
  it('returns peak value per daily bucket', () => {
    // Hour 23 = 23 (peak of first day)
    const data = makeHourly((i) => i % 24);
    const result = downsampleMax(data, 'daily');
    expect(result[0]).toBe(23);
  });

  it('returns 12 peaks in monthly mode', () => {
    const data = makeHourly(() => 42);
    const result = downsampleMax(data, 'monthly');
    expect(result).toHaveLength(12);
    for (const val of result) {
      expect(val).toBe(42);
    }
  });

  it('returns original data in hourly mode', () => {
    const data = makeHourly((i) => i);
    const result = downsampleMax(data, 'hourly');
    expect(result).toHaveLength(HOURS_PER_YEAR);
    expect(result[0]).toBe(0);
    expect(result[100]).toBe(100);
  });
});

// ── buildTimeLabels ──────────────────────────────────────────────────────────

describe('buildTimeLabels', () => {
  it('returns 12 labels in monthly mode', () => {
    const labels = buildTimeLabels('monthly');
    expect(labels).toHaveLength(12);
    expect(labels[0]).toBe('Jan');
    expect(labels[11]).toBe('Dec');
  });

  it('returns 365 labels in daily mode', () => {
    expect(buildTimeLabels('daily')).toHaveLength(365);
  });

  it('returns labels matching weekly downsample length', () => {
    const labels = buildTimeLabels('weekly');
    const data = downsampleHourly(makeHourly(() => 1), 'weekly');
    expect(labels.length).toBe(data.length);
  });

  it('returns 8760 labels in hourly mode', () => {
    expect(buildTimeLabels('hourly')).toHaveLength(HOURS_PER_YEAR);
  });
});

// ── formatWatt ───────────────────────────────────────────────────────────────

describe('formatWatt', () => {
  it('formats small values as W', () => {
    expect(formatWatt(450)).toBe('450 W');
  });

  it('formats kW range', () => {
    expect(formatWatt(1200)).toBe('1.2 kW');
  });

  it('formats MW range', () => {
    expect(formatWatt(2_500_000)).toBe('2.5 MW');
  });

  it('formats zero', () => {
    expect(formatWatt(0)).toBe('0 W');
  });

  it('handles negative values', () => {
    expect(formatWatt(-1500)).toBe('-1.5 kW');
  });
});

// ── exportCsv ────────────────────────────────────────────────────────────────

describe('exportCsv', () => {
  function makeOutput(overrides: Partial<SimulationOutput> = {}): SimulationOutput {
    return {
      topology: { id: 1, name: 'Gen Only' },
      hourlyLoad: makeHourly(() => 1000),
      summary: {
        totalEnergyDemand: 8760,
        energyUnsupplied: 0,
        unsuppliedPercent: 0,
      },
      ...overrides,
    } as SimulationOutput;
  }

  it('has correct header for generator-only topology', () => {
    const csv = exportCsv(makeOutput(), 1);
    const header = csv.split('\n')[0];
    expect(header).toBe('Hour,Load_W');
  });

  it('includes PV column when hourlyPV is present', () => {
    const csv = exportCsv(makeOutput({ hourlyPV: makeHourly(() => 500) }), 2);
    const header = csv.split('\n')[0];
    expect(header).toContain('PV_W');
  });

  it('includes SoC column when hourlySoC is present', () => {
    // 8761 elements for SoC
    const soc: number[] = [];
    for (let i = 0; i <= HOURS_PER_YEAR; i++) soc.push(50);
    const csv = exportCsv(makeOutput({ hourlySoC: soc }), 3);
    const header = csv.split('\n')[0];
    expect(header).toContain('SoC_pct');
  });

  it('produces 8761 lines (header + 8760 data rows)', () => {
    const csv = exportCsv(makeOutput(), 1);
    const lines = csv.split('\n');
    expect(lines).toHaveLength(HOURS_PER_YEAR + 1);
  });

  it('first data row has hour 0', () => {
    const csv = exportCsv(makeOutput(), 1);
    const firstData = csv.split('\n')[1];
    expect(firstData).toMatch(/^0,/);
  });
});
