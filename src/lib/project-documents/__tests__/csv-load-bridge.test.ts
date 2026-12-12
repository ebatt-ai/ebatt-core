/**
 * Tests for the deterministic CSV → load profile bridge (EBATT-264, Sprint 1).
 * Covers the spec §Sprint-1 cases: kW mapping, amp/voltage conversion, the
 * needsVoltage gap, header synonyms + column-order independence, and the
 * empty/header-only/garbage skip-and-count semantics. Pure unit coverage —
 * no route, no UI, no AI call.
 */
import { describe, it, expect } from 'vitest';
import { csvRowsToLoadSummary, parseCsvLoadList } from '@/lib/project-documents/csv-load-bridge';
import { parseCsv } from '@/lib/import-export/csv-parser';
import type { LoadStep } from '@/lib/project-context/types';

/** Mirror of the strict, explicit field map a PATCH consumer must use
 *  (src/lib/ai/tools/design-tools.ts:288-294) — drops the `source` field. */
function toLoadSteps(result: { steps: { durationMinutes: number; loadKw: number; label: string }[] }): LoadStep[] {
  return result.steps.map((s) => ({
    durationMinutes: s.durationMinutes,
    loadKw: s.loadKw,
    label: s.label,
  }));
}

describe('csvRowsToLoadSummary — grammar mapping', () => {
  it('emits a 4-segment "name, type, rating, duration" entry per row, joined with "; "', () => {
    const csv = 'name,type,rating,duration\nInverter,continuous,4kW,30\nLighting,continuous,500W,60';
    expect(csvRowsToLoadSummary(parseCsv(csv))).toBe(
      'Inverter, continuous, 4kW, 30; Lighting, continuous, 500W, 60',
    );
  });

  it('emits an empty type segment when the type column is absent (arity stays valid)', () => {
    const csv = 'name,rating,duration\nInverter,4kW,30';
    expect(csvRowsToLoadSummary(parseCsv(csv))).toBe('Inverter, , 4kW, 30');
  });
});

describe('parseCsvLoadList — kW ratings', () => {
  it('1. maps a name,type,rating,duration CSV with kW ratings to status:ok', () => {
    const csv = 'name,type,rating,duration\nInverter,continuous,4kW,30\nLighting,continuous,500W,60';
    const result = parseCsvLoadList(csv, null);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.skippedCount).toBe(0);
    expect(result.steps).toEqual([
      { durationMinutes: 30, loadKw: 4, label: 'Inverter', source: 'extracted', kind: 'continuous' },
      { durationMinutes: 60, loadKw: 0.5, label: 'Lighting', source: 'extracted', kind: 'continuous' },
    ]);
  });

  it('1b. an explicitly mapped step carries NO `source` key (strict PATCH contract)', () => {
    const csv = 'name,type,rating,duration\nInverter,continuous,4kW,30';
    const result = parseCsvLoadList(csv, null);
    if (result.status !== 'ok') throw new Error('expected ok');
    const mapped = toLoadSteps(result);
    expect(Object.keys(mapped[0]).sort()).toEqual(['durationMinutes', 'label', 'loadKw']);
    expect('source' in mapped[0]).toBe(false);
  });
});

describe('parseCsvLoadList — amp ratings & voltage gap', () => {
  it('2a. converts amps with systemVoltageV=48 (loadKw = amps*48/1000)', () => {
    const csv = 'name,type,rating,duration\nMotor,continuous,100A,15';
    const result = parseCsvLoadList(csv, 48);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.steps).toEqual([
      { durationMinutes: 15, loadKw: 4.8, label: 'Motor', source: 'extracted', kind: 'continuous' },
    ]);
  });

  it('2b. amps with systemVoltageV=null → status:needsVoltage, ampsOnlyCount>0', () => {
    const csv = 'name,type,rating,duration\nMotor,continuous,100A,15';
    const result = parseCsvLoadList(csv, null);
    expect(result.status).toBe('needsVoltage');
    if (result.status !== 'needsVoltage') throw new Error('expected needsVoltage');
    expect(result.ampsOnlyCount).toBeGreaterThan(0);
    expect(result.steps).toEqual([]);
  });
});

describe('parseCsvLoadList — header synonyms & column-order independence', () => {
  it('3a. resolves load/power/current/mins synonyms', () => {
    // `load` → name, `power` → rating, `mins` → duration.
    const csv = 'load,power,mins\nInverter,4kW,30';
    const result = parseCsvLoadList(csv, null);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.steps).toEqual([
      { durationMinutes: 30, loadKw: 4, label: 'Inverter', source: 'extracted' },
    ]);
  });

  it('3b. `current` resolves as the rating column with voltage', () => {
    const csv = 'description,current,minutes\nMotor,100A,15';
    const result = parseCsvLoadList(csv, 48);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.steps).toEqual([
      { durationMinutes: 15, loadKw: 4.8, label: 'Motor', source: 'extracted' },
    ]);
  });

  it('3c. column order is independent (duration,rating,name)', () => {
    const csv = 'duration,rating,name\n30,4kW,Inverter';
    const result = parseCsvLoadList(csv, null);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.steps).toEqual([
      { durationMinutes: 30, loadKw: 4, label: 'Inverter', source: 'extracted' },
    ]);
  });
});

describe('parseCsvLoadList — empty & garbage', () => {
  it('4a. fully empty CSV → status:empty', () => {
    expect(parseCsvLoadList('', null)).toEqual({ status: 'empty' });
  });

  it('4b. header-only CSV (no rows) → status:empty', () => {
    expect(parseCsvLoadList('name,type,rating,duration', null)).toEqual({ status: 'empty' });
  });

  it('4c. garbage rows are counted in skippedCount, never thrown', () => {
    // First row valid; second has no rating; third has no duration → 2 skipped.
    const csv =
      'name,type,rating,duration\nInverter,continuous,4kW,30\nMystery,continuous,,30\nGhost,continuous,2kW,';
    const result = parseCsvLoadList(csv, null);
    expect(result.status).toBe('ok');
    if (result.status !== 'ok') throw new Error('expected ok');
    expect(result.steps).toHaveLength(1);
    expect(result.skippedCount).toBe(2);
  });
});
