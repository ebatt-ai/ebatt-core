/**
 * EBATT-759 (DL-8) Sprint 2, cases 1–3: each schedule cell's width is its span's share of the table's columns, so
 * every row of a composed table sums to the full width and a column lines up down the table.
 */
import { describe, it, expect } from 'vitest';
import { BOM_TABLE_TITLE, cellWidthsPct, rowColumnCount, tableColumnCount } from '../sheet-table';
import { buildBomRows, buildElectricalRows, type ElectricalInputs } from '../bom-rows';
import type { SheetTableRow } from '../sheet-model';
import { data } from '../../3d/fixtures/optimal';

// Same shape as bom-rows.test.ts's `electrical` fixture, copied (never import a test module).
const electrical: ElectricalInputs = {
  systemVoltageV: 48,
  cellsInSeries: 24,
  designMargin: 1.1,
  agingFactor: 1.25,
  temperatureCorrection: 1.0,
  model: 'ST-1255',
  manufacturer: 'EnerSys',
  chemistry: 'VRLA',
  blockVoltageV: 12,
  cellCount: 6,
  capacityAh: 55,
  weightKg: 38,
  seriesGroups: 4,
  parallelGroups: 1,
  quantity: 4,
};

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const widthsOf = (rows: SheetTableRow[]): number[][] => {
  const columns = tableColumnCount(rows);
  return rows.map((r) => cellWidthsPct(r, columns));
};
const rowByFirstCell = (rows: SheetTableRow[], first: string): SheetTableRow => {
  const row = rows.find((r) => r.cells[0] === first);
  if (!row) throw new Error(`no row starting "${first}" in ${JSON.stringify(rows.map((r) => r.cells[0]))}`);
  return row;
};

describe('sheet-table column geometry (EBATT-759)', () => {
  it('case 1: should count a row by its spans, else one column per cell, and an empty table as 0', () => {
    expect(rowColumnCount({ cells: ['a', 'b'], spans: [4, 1] })).toBe(5);
    expect(rowColumnCount({ cells: ['a', 'b', 'c'] })).toBe(3);
    expect(tableColumnCount([])).toBe(0);
    expect(BOM_TABLE_TITLE).toBe('Bill of Materials');
  });

  it('case 2: should size every BOM row to the full width, with spanning cells on the header grid', () => {
    const rows = buildBomRows(data, electrical);
    const columns = tableColumnCount(rows);
    expect(columns).toBe(5);
    for (const widths of widthsOf(rows)) expect(sum(widths)).toBeCloseTo(100, 9);
    const w = (first: string): number[] => cellWidthsPct(rowByFirstCell(rows, first), columns);
    expect(w('Item')).toEqual([20, 20, 20, 20, 20]);
    expect(w('B1')).toEqual([20, 20, 20, 20, 20]);
    expect(w('Per-cabinet payload')).toEqual([20, 60, 20]);
    expect(w('indicative — structural verification by others')).toEqual([80, 20]);
  });

  it('case 3: should give 25 per cell to a 4-column room schedule and 50 per cell to the electrical table', () => {
    const room: SheetTableRow[] = [
      { cells: ['Tag', 'Type', 'Footprint (mm)', 'Role'] },
      { cells: ['R1', 'cabinet', '600 × 800', 'battery'] },
    ];
    for (const widths of widthsOf(room)) expect(widths).toEqual([25, 25, 25, 25]);
    const elec = buildElectricalRows(electrical);
    expect(elec.length).toBeGreaterThan(1);
    for (const widths of widthsOf(elec)) expect(widths).toEqual([50, 50]);
  });
});
