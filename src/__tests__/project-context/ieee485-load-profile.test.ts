import { describe, it, expect, vi } from 'vitest';

// The engine module imports 'server-only' (Next.js build guard — no-op in tests).
vi.mock('server-only', () => ({}));

import { calculateIEEE485BatterySize } from '@/lib/calculations/server/engine-ieee485';
import {
  calculatorLoadsToProjectSteps,
  buildDutyCycleProjectSteps,
  type DutyCycleRowInput,
} from '@/lib/project-context/ieee485-load-profile';
import { projectStepsToCalculatorLoads } from '@/lib/project-context/calculator-hydrate';
import type { LoadStep } from '@/lib/calculations/shared/types';

/** A full calculator row; DC unless overridden. */
function row(
  id: number,
  description: string,
  power: number,
  startTime: number,
  endTime: number,
  overrides: Partial<LoadStep> = {},
): LoadStep {
  return {
    id, type: 'dc', power, current: 0, startTime, endTime,
    duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 0.92, description,
    ...overrides,
  };
}

const OVERLAP: LoadStep[] = [row(1, 'Standing load', 2.5, 0, 480), row(2, 'Breaker close', 13.3, 479, 480)];
const AC_DC_OVERLAP: LoadStep[] = [
  row(1, 'DC panel', 3, 0, 120),
  row(2, 'UPS', 5, 30, 60, { type: 'ac', powerFactor: 0.9, inverterEfficiency: 0.92 }),
];
// The #1141 seed's sequential steps (scripts/seed-zero-reentry-e2e.ts:41-47).
const SEED_1141_STEPS = [
  { durationMinutes: 1, loadKw: 7.9, label: 'Standing + breaker trip' },
  { durationMinutes: 478, loadKw: 2.5, label: 'Standing load' },
  { durationMinutes: 1, loadKw: 13.3, label: 'Standing + breaker close' },
];

describe('EBATT-554 calculatorLoadsToProjectSteps', () => {
  it('should map one DC row to one step', () => {
    expect(calculatorLoadsToProjectSteps([row(1, 'Main DC Load', 10, 0, 480)])).toEqual({
      ok: true,
      steps: [{ durationMinutes: 480, loadKw: 10, label: 'Main DC Load' }],
    });
  });

  it('should map overlapping rows to one step per duty-cycle period with summed kW', () => {
    const m = calculatorLoadsToProjectSteps(OVERLAP);
    if (!m.ok) throw new Error('expected ok mapping');
    expect(m.steps).toHaveLength(2);
    expect(m.steps[0]).toEqual({ durationMinutes: 479, loadKw: 2.5, label: 'Standing load' });
    expect(m.steps[1].durationMinutes).toBe(1);
    expect(m.steps[1].loadKw).toBeCloseTo(15.8);
    expect(m.steps[1].label).toBe('Standing load + Breaker close');
  });

  it('should convert an AC row to its DC-equivalent kW', () => {
    const m = calculatorLoadsToProjectSteps([
      row(1, 'UPS', 10, 0, 60, { type: 'ac', powerFactor: 0.85, inverterEfficiency: 0.92 }),
    ]);
    if (!m.ok) throw new Error('expected ok mapping');
    expect(m.steps[0].loadKw).toBeCloseTo((10 * 0.85) / 0.92);
  });

  it.each([
    ['overlap', OVERLAP, 108],
    ['overlap', OVERLAP, 125],
    ['AC+DC overlap', AC_DC_OVERLAP, 108],
    ['AC+DC overlap', AC_DC_OVERLAP, 125],
    ['#1141 seed', projectStepsToCalculatorLoads(SEED_1141_STEPS, 108), 108],
    ['#1141 seed', projectStepsToCalculatorLoads(SEED_1141_STEPS, 108), 125],
  ])('should size the rehydrated %s rows identically at %i V', (_name, rows, voltage) => {
    const orig = calculateIEEE485BatterySize(rows, 'vrla', 25, 1.15, voltage);
    const m = calculatorLoadsToProjectSteps(rows);
    expect(m.ok).toBe(true);
    if (!m.ok) return;
    const back = calculateIEEE485BatterySize(projectStepsToCalculatorLoads(m.steps, voltage), 'vrla', 25, 1.15, voltage);
    expect(orig).not.toBeNull();
    expect(back).not.toBeNull();
    expect(typeof orig!.requiredCellCapacity).toBe('number');
    expect(back!.requiredCellCapacity).toBeCloseTo(orig!.requiredCellCapacity, 6);
  });

  it('should report the first idle period between rows', () => {
    expect(calculatorLoadsToProjectSteps([row(1, 'A', 5, 0, 60), row(2, 'B', 5, 120, 180)])).toEqual({
      ok: false, reason: 'idle', fromMinutes: 60, toMinutes: 120,
    });
  });

  it('should report an idle period before a row that starts after zero', () => {
    expect(calculatorLoadsToProjectSteps([row(1, 'A', 5, 10, 60)])).toEqual({
      ok: false, reason: 'idle', fromMinutes: 0, toMinutes: 10,
    });
  });

  it.each([
    ['no rows', [] as LoadStep[]],
    ['a zero-length row', [row(1, 'A', 5, 60, 60)]],
    ['a NaN start', [row(1, 'A', 5, NaN, 60)]],
  ])('should report invalid for %s', (_name, rows) => {
    expect(calculatorLoadsToProjectSteps(rows)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('should label a row with a blank description by its id', () => {
    const m = calculatorLoadsToProjectSteps([row(3, '  ', 5, 0, 60)]);
    if (!m.ok) throw new Error('expected ok mapping');
    expect(m.steps[0].label).toBe('Load 3');
  });
});

describe('EBATT-962 buildDutyCycleProjectSteps', () => {
  // The T1 card schedule at 108 V: "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A".
  const T1_ROWS: DutyCycleRowInput[] = [
    { label: '0-1min', loadKw: 7.9002, startMinute: 0, durationMinutes: 1 },
    { label: '1-479min', loadKw: 2.5002, startMinute: 1, durationMinutes: 478 },
    { label: '479-480min', loadKw: 13.3002, startMinute: 479, durationMinutes: 1 },
  ];

  it('should flatten the T1 rows into the three sequential steps', () => {
    const m = buildDutyCycleProjectSteps({ rows: T1_ROWS });
    if (!m.ok) throw new Error(`expected ok mapping, got ${m.reason}`);
    expect(m.steps.map((s) => s.label)).toEqual(['0-1min', '1-479min', '479-480min']);
    expect(m.steps.map((s) => s.durationMinutes)).toEqual([1, 478, 1]);
    expect(m.steps[0].loadKw).toBeCloseTo(7.9002);
    expect(m.steps[1].loadKw).toBeCloseTo(2.5002);
    expect(m.steps[2].loadKw).toBeCloseTo(13.3002);
  });

  it('should cut and sum a continuous row plus a 0-1 overlay into two steps', () => {
    const m = buildDutyCycleProjectSteps({
      continuousLoadKw: 2.5002,
      autonomyMinutes: 480,
      rows: [{ label: 'Overlay', loadKw: 4.4, startMinute: 0, durationMinutes: 1 }],
    });
    if (!m.ok) throw new Error(`expected ok mapping, got ${m.reason}`);
    expect(m.steps).toHaveLength(2);
    expect(m.steps[0].durationMinutes).toBe(1);
    expect(m.steps[0].loadKw).toBeCloseTo(6.9002);
    expect(m.steps[1].durationMinutes).toBe(479);
    expect(m.steps[1].loadKw).toBeCloseTo(2.5002);
  });

  it('should report invalid for a row ending after the autonomy', () => {
    expect(buildDutyCycleProjectSteps({
      continuousLoadKw: 10,
      autonomyMinutes: 60,
      rows: [{ label: 'Late', loadKw: 1, startMinute: 59, durationMinutes: 2 }],
    })).toEqual({ ok: false, reason: 'invalid' });
  });

  it.each([
    ['a non-positive loadKw', { label: 'A', loadKw: 0, startMinute: 0, durationMinutes: 1 }],
    ['a NaN loadKw', { label: 'A', loadKw: NaN, startMinute: 0, durationMinutes: 1 }],
    ['a negative startMinute', { label: 'A', loadKw: 1, startMinute: -1, durationMinutes: 1 }],
    ['a zero durationMinutes', { label: 'A', loadKw: 1, startMinute: 0, durationMinutes: 0 }],
  ])('should report invalid for %s', (_case, row) => {
    expect(buildDutyCycleProjectSteps({ rows: [row] })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('should report invalid when there are no rows and no continuous row', () => {
    expect(buildDutyCycleProjectSteps({ rows: [] })).toEqual({ ok: false, reason: 'invalid' });
  });

  it('should pass the idle mapping through unchanged for a gap', () => {
    expect(buildDutyCycleProjectSteps({
      rows: [
        { label: 'A', loadKw: 5, startMinute: 1, durationMinutes: 1 },
        { label: 'B', loadKw: 5, startMinute: 3, durationMinutes: 1 },
      ],
    })).toEqual({ ok: false, reason: 'idle', fromMinutes: 0, toMinutes: 1 });
  });

  it('should map a continuous row without period rows to one step', () => {
    const m = buildDutyCycleProjectSteps({ continuousLoadKw: 2.5, autonomyMinutes: 480, rows: [] });
    if (!m.ok) throw new Error('expected ok mapping');
    expect(m.steps).toEqual([{ durationMinutes: 480, loadKw: 2.5, label: 'Total continuous load' }]);
  });
});
