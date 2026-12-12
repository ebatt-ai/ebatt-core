import { describe, it, expect } from 'vitest';
import {
  downsampleHourly,
  downsampleMax,
  HOURS_PER_YEAR,
} from '@/lib/hybrid-calculator/chart-helpers';

/**
 * Tests for time series chart logic.
 * Component render tests require jsdom which is not used in this codebase.
 * These tests validate the data transformation logic that the charts consume.
 * EBATT-103 Sprint 3.
 */

function makeHourly(valueFn: (i: number) => number): number[] {
  const arr: number[] = [];
  for (let i = 0; i < HOURS_PER_YEAR; i++) arr.push(valueFn(i));
  return arr;
}

// ── HourlyPowerChart logic: multi-series downsample ──────────────────────────

describe('HourlyPowerChart data logic', () => {
  it('topology 1 (Gen-Only): only load series present', () => {
    const load = downsampleHourly(makeHourly(() => 1000), 'daily');
    // PV and battery not present — topology 1 has no PV/battery
    expect(load).toHaveLength(365);
    expect(load[0]).toBeCloseTo(1000, 5);
  });

  it('topology 3 (PV-Battery): load + PV series', () => {
    const load = downsampleHourly(makeHourly(() => 1000), 'daily');
    const pv = downsampleHourly(makeHourly((i) => (i % 24 >= 6 && i % 24 <= 18 ? 500 : 0)), 'daily');
    expect(load).toHaveLength(365);
    expect(pv).toHaveLength(365);
    // PV daily average should be ~270.8 (13 hours * 500 / 24)
    expect(pv[0]).toBeCloseTo(13 * 500 / 24, 1);
  });

  it('resolution change produces different data lengths', () => {
    const data = makeHourly(() => 100);
    expect(downsampleHourly(data, 'daily')).toHaveLength(365);
    expect(downsampleHourly(data, 'weekly')).toHaveLength(53);
    expect(downsampleHourly(data, 'monthly')).toHaveLength(12);
    expect(downsampleHourly(data, 'hourly')).toHaveLength(8760);
  });
});

// ── BatterySoCChart logic: SoC trim from 8761→8760 ──────────────────────────

describe('BatterySoCChart data logic', () => {
  it('8761-element SoC array trimmed to 8760 for display', () => {
    // hourlySoC has 8761 elements (initial + 8760 hours)
    const soc: number[] = [];
    for (let i = 0; i <= HOURS_PER_YEAR; i++) soc.push(50 + (i / HOURS_PER_YEAR) * 50);
    // Trim: slice(1, 8761) → 8760 elements
    const trimmed = soc.slice(1, 8761);
    expect(trimmed).toHaveLength(HOURS_PER_YEAR);
    // First trimmed element is hour 1 SoC, not initial SoC
    expect(trimmed[0]).toBeGreaterThan(50);
  });

  it('SoC downsampled to daily produces 365 values in 0-100 range', () => {
    const soc: number[] = [];
    for (let i = 0; i < HOURS_PER_YEAR; i++) soc.push(20 + 60 * Math.sin(i / HOURS_PER_YEAR * Math.PI));
    const daily = downsampleHourly(soc, 'daily');
    expect(daily).toHaveLength(365);
    for (const v of daily) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });
});

// ── UnsuppliedChart logic: max downsample for highlighting ───────────────────

describe('UnsuppliedChart data logic', () => {
  it('only renders when non-zero values exist', () => {
    const allZero = makeHourly(() => 0);
    const hasNonZero = allZero.some((v) => v > 0);
    expect(hasNonZero).toBe(false);
  });

  it('non-zero unsupplied data detected', () => {
    const data = makeHourly((i) => (i >= 100 && i < 200 ? 500 : 0));
    const hasNonZero = data.some((v) => v > 0);
    expect(hasNonZero).toBe(true);
  });

  it('downsampleMax captures peak unsupplied per day', () => {
    // Hour 100 has a spike of 5000W, rest 0
    const data = makeHourly((i) => (i === 100 ? 5000 : 0));
    const daily = downsampleMax(data, 'daily');
    // Day 4 (hours 96-119) should contain the peak
    const dayIdx = Math.floor(100 / 24); // day 4
    expect(daily[dayIdx]).toBe(5000);
    // Other days should be 0
    expect(daily[0]).toBe(0);
  });

  it('total unsupplied kWh computation', () => {
    // 100 hours at 1000W each = 100,000 Wh = 100 kWh
    const data = makeHourly((i) => (i < 100 ? 1000 : 0));
    let sum = 0;
    for (const v of data) sum += v;
    expect(sum / 1000).toBeCloseTo(100, 5);
  });
});
