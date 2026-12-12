import { describe, it, expect } from 'vitest';
import {
  alignToHeader,
  buildBomRows,
  buildElectricalRows,
  type BomVoltageWindow,
  type ElectricalInputs,
} from '../bom-rows';
import { hashDrawingInputs, type ComposeDrawingSetInput } from '../sheet-composer';
import type { SheetTableRow } from '../sheet-model';
import type { RackDrawingInputs } from '../project-rack';
import { data } from '../../3d/fixtures/optimal';
import type { BatterySystemData } from '../../3d/battery-system-schema';
import { revertDl8BomRows } from './fixtures/dl8-schedule-revert';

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

const allNull: ElectricalInputs = {
  systemVoltageV: null,
  cellsInSeries: null,
  designMargin: null,
  agingFactor: null,
  temperatureCorrection: null,
  model: null,
  manufacturer: null,
  chemistry: null,
  blockVoltageV: null,
  cellCount: null,
  capacityAh: null,
  weightKg: null,
  seriesGroups: null,
  parallelGroups: null,
  quantity: null,
};

describe('buildBomRows', () => {
  it('emits total weight = weightKg × quantity (as string) when both present', () => {
    const rows = buildBomRows(data, electrical);
    const block = rows[1];
    expect(block.cells[4]).toBe(String(electrical.weightKg! * electrical.quantity!));
  });

  // EBATT-759 A1: the capacity check is one remark across Description to Unit wt (cells[1]).
  const withCapacity = (kg: number): BatterySystemData =>
    ({ ...data, cabinet: { ...data.cabinet, max_total_load_kg: kg } }) as BatterySystemData;
  const payloadOf = (rows: SheetTableRow[]): SheetTableRow =>
    rows.find((r) => r.cells[0] === 'Per-cabinet payload')!;

  it('flags the per-cabinet payload row when load exceeds a small capacity', () => {
    // max_total_load_kg is NOT on BatterySystemData.cabinet — inject via cast,
    // exactly as buildBomRows reads it (R4.2). load = weightKg × blocks_per_cabinet.
    const payload = payloadOf(buildBomRows(withCapacity(10), electrical));
    expect(payload.cells[1]).toContain('payload exceeds rating');
    expect(payload.cells[1].startsWith('rated 10 kg')).toBe(true);
  });

  it('does not flag when capacity is absent (by vendor)', () => {
    const payload = payloadOf(buildBomRows(data, electrical));
    expect(payload.cells[1]).toBe('rating by vendor — confirm with vendor');
  });

  it('should read "confirm with vendor" when the load is within the cabinet rating', () => {
    const payload = payloadOf(buildBomRows(withCapacity(1000), electrical));
    expect(payload.cells[1]).toBe('rated 1000 kg — confirm with vendor');
  });

  it('should revert each capacity branch to the pre-EBATT-759 payload cells', () => {
    // Captured from the genuinely pre-change buildBomRows (b0eaf8cbb) via a scratch tsx script BEFORE the
    // EBATT-759 edit — do not re-derive these literals from the current implementation.
    expect(revertDl8BomRows([payloadOf(buildBomRows(withCapacity(10), electrical))])[0].cells).toEqual(
      ['Per-cabinet payload', '152 kg', '10 kg', 'exceeds']);
    expect(revertDl8BomRows([payloadOf(buildBomRows(withCapacity(1000), electrical))])[0].cells).toEqual(
      ['Per-cabinet payload', '152 kg', '1000 kg', 'by vendor']);
  });
});

// EBATT-302 Sprint 3 — rack rows (spec §4.4, T8–T11).
const rackFixture: RackDrawingInputs = {
  frameName: 'EnerSys UBC-4 Rack',
  frameWidthMm: 1900,
  frameHeightMm: 1600,
  frameDepthMm: 600,
  tierCount: 3,
  tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: 'UBC Zone 4',
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: 'unreviewed',
};

// Captured from the genuinely pre-change buildBomRows via a scratch tsx
// script BEFORE the Sprint-3 edit (Sprint-1 T5 precedent) — do not
// re-derive these literals from the current implementation. T10's literal
// until EBATT-759.
const PRE_EBATT_759_CABINET_ROWS: SheetTableRow[] = [
  { cells: ['Item', 'Description', 'Qty', 'Unit wt (kg)', 'Total wt (kg)'] },
  { cells: ['B1', 'ST-1255 — EnerSys', '4', '38', '152'] },
  { cells: ['Per-cabinet payload', '152 kg', 'by vendor', 'by vendor'] },
  { cells: ['indicative — structural verification by others', '633 kg/m²'] },
];

// Captured by running the post-EBATT-759 buildBomRows (scratch tsx script) and pasted — A1's payload row and the
// floor-loading row's [4, 1] span.
const T10_POST_CAPTURE: SheetTableRow[] = [
  { cells: ['Item', 'Description', 'Qty', 'Unit wt (kg)', 'Total wt (kg)'] },
  { cells: ['B1', 'ST-1255 — EnerSys', '4', '38', '152'] },
  { cells: ['Per-cabinet payload', 'rating by vendor — confirm with vendor', '152'], spans: [1, 3, 1] },
  { cells: ['indicative — structural verification by others', '633 kg/m²'], spans: [4, 1] },
];

describe('buildBomRows — rack rows (EBATT-302)', () => {
  it('appends R1/R2 immediately after B1 with frame weights and rack quantities (T8)', () => {
    const rows = buildBomRows(data, electrical, rackFixture);
    expect(rows[0].cells).toEqual([
      'Item', 'Description', 'Qty', 'Unit wt (kg)', 'Total wt (kg)',
    ]);
    expect(rows[2].cells).toEqual([
      'R1', 'EnerSys UBC-4 Rack — open-frame rack, 3-tier', '2', '85 kg', '170 kg',
    ]);
    expect(rows[3].cells).toEqual([
      'R2', 'Seismic anchor kit (UBC Zone 4) — anchorage design by others', '2', '—', '—',
    ]);
    expect(rows[2].spans).toBeUndefined();
    expect(rows[3].spans).toBeUndefined();
  });

  it('floor-loading row uses the frame-inclusive engine figure under the verbatim label; null → by vendor (T9)', () => {
    const rows = buildBomRows(data, electrical, rackFixture);
    expect(rows[rows.length - 1].cells).toEqual([
      'indicative — structural verification by others', '640 kg/m²',
    ]);
    expect(rows[rows.length - 1].spans).toEqual([4, 1]);
    const nullRows = buildBomRows(data, electrical, {
      ...rackFixture,
      floorLoadingKgM2: null,
    });
    expect(nullRows[nullRows.length - 1].cells).toEqual([
      'indicative — structural verification by others', 'by vendor',
    ]);
    expect(nullRows[nullRows.length - 1].spans).toEqual([4, 1]);
  });

  it('no rack arg → output deep-equals the post-EBATT-759 capture (cabinet regression, T10)', () => {
    // The pre-change capture is PRE_EBATT_759_CABINET_ROWS, recovered by the revert case below.
    expect(buildBomRows(data, electrical)).toEqual(T10_POST_CAPTURE);
  });

  it('should recover the pre-EBATT-759 cabinet rows when only the DL-8 schedule change is reverted', () => {
    expect(revertDl8BomRows(buildBomRows(data, electrical))).toEqual(PRE_EBATT_759_CABINET_ROWS);
  });

  it('unrated frame → R2 prints by vendor inside the description cell (T11)', () => {
    const rows = buildBomRows(data, electrical, {
      ...rackFixture,
      seismicRating: null,
    });
    expect(rows[3].cells[1]).toBe(
      'Seismic anchor kit (by vendor) — anchorage design by others',
    );
  });
});

// EBATT-759 (DL-8) — every BOM row covers the header's five columns. Counted inline: sheet-table.ts lands in
// Sprint 2.
const BOM_COLUMNS = 5;
const columnCount = (row: SheetTableRow): number =>
  row.spans ? row.spans.reduce((a, b) => a + b, 0) : row.cells.length;

describe('buildBomRows — rows cover the header columns (EBATT-759)', () => {
  const cases: [string, SheetTableRow[]][] = [
    ['cabinet', buildBomRows(data, electrical)],
    ['rack', buildBomRows(data, electrical, rackFixture)],
    ['all-null', buildBomRows(data, allNull)],
  ];

  it.each(cases)('should count five columns in every %s row', (_name, rows) => {
    for (const row of rows) {
      expect(columnCount(row)).toBe(BOM_COLUMNS);
      if (row.spans) {
        expect(row.spans).toHaveLength(row.cells.length);
        for (const s of row.spans) expect(Number.isInteger(s) && s > 0).toBe(true);
      }
    }
  });

  it.each(cases)('should print no blank cell in the %s rows', (_name, rows) => {
    for (const row of rows) for (const c of row.cells) expect(c).not.toBe('');
  });

  it('should span the payload row [1, 3, 1] with the load under Total wt', () => {
    const payload = (rows: SheetTableRow[]): SheetTableRow =>
      rows.find((r) => r.cells[0] === 'Per-cabinet payload')!;
    // B1's total-weight formatter output for the load: 38 kg × 4 blocks per cabinet; all-null → by vendor.
    expect(payload(cases[0][1]).spans).toEqual([1, 3, 1]);
    expect(payload(cases[0][1]).cells[2]).toBe('152');
    expect(payload(cases[2][1]).spans).toEqual([1, 3, 1]);
    expect(payload(cases[2][1]).cells[2]).toBe('by vendor');
  });
});

describe('alignToHeader (EBATT-759)', () => {
  it('should pad a short row with the N/A dash to five cells', () => {
    expect(alignToHeader({ cells: ['a', 'b', 'c'] })).toEqual({ cells: ['a', 'b', 'c', '—', '—'] });
  });

  it('should return a row with spans unchanged', () => {
    const row: SheetTableRow = { cells: ['a', 'b'], spans: [4, 1] };
    expect(alignToHeader(row)).toBe(row);
  });

  it('should return a five-cell row unchanged', () => {
    const row: SheetTableRow = { cells: ['a', 'b', 'c', 'd', 'e'] };
    expect(alignToHeader(row)).toBe(row);
  });
});

describe('buildElectricalRows', () => {
  it('never emits a blank value cell, even with all-null inputs', () => {
    const rows = buildElectricalRows(allNull);
    // No cell anywhere is the empty string.
    for (const row of rows) {
      for (const c of row.cells) expect(c).not.toBe('');
    }
    // Every data row (skip the header) prints "by vendor" / "—" for its value.
    for (const row of rows.slice(1)) {
      expect(['by vendor', '—']).toContain(row.cells[1]);
    }
  });

  it('is deterministic — two identical calls produce identical cells', () => {
    expect(buildElectricalRows(electrical)).toEqual(buildElectricalRows(electrical));
    expect(buildBomRows(data, electrical)).toEqual(buildBomRows(data, electrical));
  });
});

// EBATT-441 Sprint 7 — the ADR-019 voltage rows (ADR-017 (i.4), T1–T7).
// The `electrical` (:11) and `allNull` (:29) fixtures above are NOT modified:
// the new field is optional precisely so they keep compiling untouched.
const PER_CELL = 'Float / equalize / EODV (per cell)';
const PER_STRING = 'Float / equalize / EODV (per string)';

const valueOf = (rows: SheetTableRow[], label: string): string | undefined =>
  rows.find((r) => r.cells[0] === label)?.cells[1];

const withWindow = (w: BomVoltageWindow, over: Partial<ElectricalInputs> = {}): ElectricalInputs => ({
  ...electrical,
  ...over,
  voltageWindow: w,
});

describe('buildElectricalRows — ADR-019 voltage window (EBATT-441)', () => {
  it('prints the operator-echoed per-cell voltages, float always by vendor (T1)', () => {
    const rows = buildElectricalRows(
      withWindow({ eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 }),
    );
    expect(valueOf(rows, PER_CELL)).toBe('by vendor / 2.4 / 1.85 V/cell');
  });

  it('with no window at all, both rows stay a bare "by vendor" (T2 — the allNull contract)', () => {
    const rows = buildElectricalRows(allNull);
    expect(valueOf(rows, PER_CELL)).toBe('by vendor');
    expect(valueOf(rows, PER_STRING)).toBe('by vendor');
    // Falsifier for T1: a naive composite would read 'by vendor / by vendor / …'
    // and break the :145-155 invariant. Assert the shape, not just the value.
    expect(valueOf(rows, PER_CELL)).not.toContain('/');
    expect(valueOf(rows, PER_STRING)).not.toContain('/');
  });

  it('an absent key leaves the drawing-set inputsHash invariant (T3 — why .optional(), not .nullable())', async () => {
    const base: ComposeDrawingSetInput = {
      systemData: data,
      room: { roomLengthM: 10, roomWidthM: 6, cabinets: [], ports: [] },
      electrical,
      issueDate: '2026-06-13',
      projectName: 'Hash probe',
      projectCode: null,
      revisions: [],
    };
    const absent = await hashDrawingInputs(base);
    const undef = await hashDrawingInputs({ ...base, electrical: { ...electrical, voltageWindow: undefined } });
    expect(undef).toBe(absent);
    // ...and a present window DOES rotate it — the hash genuinely covers the key,
    // which is what makes the absent-vs-null distinction load-bearing.
    const present = await hashDrawingInputs({
      ...base,
      electrical: withWindow({ eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 }),
    });
    expect(present).not.toBe(absent);
  });

  it('rounds per-string products to 2 dp (T4 — 23 × 2.4 === 55.199999999999996)', () => {
    const rows = buildElectricalRows(
      withWindow({ eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 }),
    );
    const perString = valueOf(rows, PER_STRING)!;
    expect(perString).toBe('by vendor / 55.2 / 42.55 V (23 cells)');
    expect(perString).not.toContain('55.199');
    expect(perString).not.toContain('42.550');
  });

  it('a null equalize degrades to "by vendor" without leaking null/NaN (T5)', () => {
    const rows = buildElectricalRows(
      withWindow({ eodvVpc: 1.85, equalizeVpc: null, cells: 23 }),
    );
    expect(valueOf(rows, PER_CELL)).toBe('by vendor / by vendor / 1.85 V/cell');
    expect(valueOf(rows, PER_STRING)).toBe('by vendor / by vendor / 42.55 V (23 cells)');
    for (const v of [valueOf(rows, PER_CELL)!, valueOf(rows, PER_STRING)!]) {
      for (const bad of ['null', 'NaN', 'undefined']) expect(v).not.toContain(bad);
    }
  });

  it('never infers a float voltage from the construction tables (T6 — ADR-017:262-265)', () => {
    // 2.25 V/cell is the vrla float in CONSTRUCTION_VOLTAGES. It must NOT appear:
    // ADR-019 (b) keys float to construction, which this repo does not store.
    const rows = buildElectricalRows(
      withWindow({ eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 }, { chemistry: 'VRLA' }),
    );
    expect(valueOf(rows, PER_CELL)).not.toContain('2.25');
    expect(valueOf(rows, PER_STRING)).not.toContain('2.25');
  });

  it('per-string arithmetic uses basis.cells, not cellsInSeries (T7)', () => {
    // Fixture has cellsInSeries: 24; the window says 23. 23 × 1.85 = 42.55,
    // 24 × 1.85 = 44.4 — the row must report the verdict's count.
    const rows = buildElectricalRows(
      withWindow({ eodvVpc: 1.85, equalizeVpc: 2.4, cells: 23 }, { cellsInSeries: 24 }),
    );
    const perString = valueOf(rows, PER_STRING)!;
    expect(perString).toContain('(23 cells)');
    expect(perString).toContain('42.55');
    expect(perString).not.toContain('44.4');
    // The pre-existing "Cells in series" row is untouched by this sprint.
    expect(valueOf(rows, 'Cells in series')).toBe('24');
  });
});
