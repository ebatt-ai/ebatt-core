/**
 * EBATT-808 (P05) Sprint 1, cases A–I: the schedule row-height model and the page splitter. Constants are the
 * renderer's drawn numbers (DrawingSheetPDF table/tableTitle/row/cell), so a one-line 6 pt row is
 * 6 × 1.2 + 2 × 1 + 0.4 = 9.6 pt and a table adds title 7 × 1.2 + 2 = 10.4 pt and an 8 pt bottom margin.
 */
import { describe, it, expect } from 'vitest';
import {
  SCHEDULE_CONTENT_WIDTH_PT,
  cellLinesPt,
  paginateSchedule,
  rowHeightPt,
  tableHeightPt,
  type ScheduleBlock,
  type SchedulePage,
} from '../schedule-pagination';
import type { SheetTableRow } from '../sheet-model';

const W = SCHEDULE_CONTENT_WIDTH_PT; // 218 pt; a 25 % cell is 54.5 pt, its text width 50.5 pt, 14 chars/line
const row = (...cells: string[]): SheetTableRow => ({ cells });
const block = (kind: ScheduleBlock['kind'], title: string, rows: SheetTableRow[], repeatFirstRow: boolean): ScheduleBlock =>
  ({ kind, title, rows, repeatFirstRow });
const heights = (pages: SchedulePage[]): number[] => pages.map((p) => p.heightPt);

/** A 41-row equipment table: header plus 40 one-line data rows (columns: Item, Description, Size, Type). */
const header = row('Item', 'Description', 'Size', 'Type');
const equipmentRows = (): SheetTableRow[] => [
  header,
  ...Array.from({ length: 40 }, (_, i) => row(`B${i + 1}`, 'cabinet', '600 × 800', 'battery')),
];

/** A table's rows across the pages, dropping the repeated header on every segment after the first. */
const rowsAcross = (pages: SchedulePage[], b: ScheduleBlock): SheetTableRow[][] =>
  pages.flatMap((p) => p.blocks.filter((x) => x.title === b.title).map((x) => x.rows as SheetTableRow[]));
const partition = (pages: SchedulePage[], b: ScheduleBlock): SheetTableRow[] =>
  rowsAcross(pages, b).flatMap((rows) => (b.repeatFirstRow ? rows.slice(1) : rows));

describe('schedule-pagination (EBATT-808)', () => {
  it('case A — a one-line row is 9.6 pt and a wrapping cell adds one 7.2 pt line', () => {
    const oneLine = row('R1', 'cabinet', '600 × 800', 'battery');
    expect(rowHeightPt(oneLine, 4, W)).toBeCloseTo(9.6, 9); // 1 × 7.2 + 2 + 0.4
    const twoLines = row('R1', 'Battery cabinet', '600 × 800', 'battery'); // 7 + 1 + 7 = 15 > 14, so 2 lines
    expect(rowHeightPt(twoLines, 4, W)).toBeCloseTo(16.8, 9); // 2 × 7.2 + 2.4
  });

  it('case B — an overlong token hard-breaks instead of staying one line', () => {
    const token50 = 'X'.repeat(50);
    const token60 = 'X'.repeat(60);
    expect(cellLinesPt(token50, W)).toBe(1); // ⌊214 / 3.6⌋ = 59 chars/line at full width
    expect(cellLinesPt(token50, W / 4)).toBe(4); // ⌊50 / 14⌋ = 3 full lines, remainder 8 → 4
    expect(cellLinesPt(token60, W / 4)).toBe(5); // ⌊60 / 14⌋ = 4 full lines, remainder 8 → 5
    expect(rowHeightPt(row(token50), 1, W)).toBeCloseTo(9.6, 9); // one line at full width
    expect(rowHeightPt(row(token50), 4, W)).toBeCloseTo(31.2, 9); // 4 × 7.2 + 2.4
    expect(rowHeightPt(row(token60), 4, W)).toBeCloseTo(38.4, 9); // 5 × 7.2 + 2.4
  });

  it('case C — a 41-row table splits at the page budget, not at a literal', () => {
    const b = block('bom', 'Bill of Materials', equipmentRows(), true);
    // At 379.1969: title + header + gap = 28; budget 351.1969 → ⌊351.1969 / 9.6⌋ = 36 data rows (37 rows).
    const high = paginateSchedule([b], 379.1969);
    expect(high).toHaveLength(2);
    expect(high.map((p) => p.blocks[0].rows.length)).toEqual([37, 5]);
    expect(heights(high)).toEqual([expect.closeTo(373.6, 9), expect.closeTo(66.4, 9)]);
    // At 218: budget 190 → ⌊190 / 9.6⌋ = 19 data rows per page, then the last 2 data rows.
    const low = paginateSchedule([b], 218);
    expect(low.map((p) => p.blocks[0].rows.length)).toEqual([20, 20, 3]);
    expect(heights(low)).toEqual([expect.closeTo(210.4, 9), expect.closeTo(210.4, 9), expect.closeTo(47.2, 9)]);
    expect(low[1].blocks[0].rows[0]).toEqual(header); // the continuation page repeats the header
    expect(low[1].blocks[0].title).toBe('Bill of Materials'); // and the title
  });

  it('case D — no page exceeds the request and the data rows partition exactly once', () => {
    const bom = block('bom', 'Bill of Materials', equipmentRows(), true);
    const notes = block('notes', 'Notes', [row('note one'), row('note two')], false);
    const revisions = block('revisions', 'Revisions', [row('A', '2026-11-24', 'Issue', 'EB')], false);
    const pages = paginateSchedule([bom, notes, revisions], 218);
    for (const h of heights(pages)) expect(h).toBeLessThanOrEqual(218 + 1e-9);
    for (const b of [bom, notes, revisions]) expect(partition(pages, b)).toEqual(b.rows.slice(b.repeatFirstRow ? 1 : 0));
  });

  it('case E — a row taller than the page still makes progress and reports its height', () => {
    const b = block('notes', 'Notes', [row('X'.repeat(500))], false);
    // ⌊500 / 59⌋ = 8 full lines + a 28-character remainder = 9 lines → 9 × 7.2 + 2.4 = 67.2 pt.
    expect(rowHeightPt(b.rows[0], 1, W)).toBeCloseTo(67.2, 9);
    const pages = paginateSchedule([b], 20);
    expect(pages).toHaveLength(1);
    expect(pages[0].blocks[0].rows).toHaveLength(1);
    expect(pages[0].heightPt).toBeCloseTo(85.6, 9); // 10.4 + 67.2 + 8
    expect(pages[0].heightPt).toBeGreaterThan(20); // the documented one-row exception
  });

  it('case F — notes and revisions are single-column rows', () => {
    const note = row('N'.repeat(120));
    expect(cellLinesPt(note.cells[0], W)).toBe(3); // ⌊120 / 59⌋ = 2, remainder 2 → 3
    expect(rowHeightPt(note, 1, W)).toBeCloseTo(24, 9); // 3 × 7.2 + 2.4
    expect(rowHeightPt(row('A', '2026-11-24', 'Cabinet OK', 'EB'), 4, W)).toBeCloseTo(9.6, 9);
    expect(rowHeightPt(row('A', '2026-11-24', 'Updated cabinet', 'EB'), 4, W)).toBeCloseTo(16.8, 9);
  });

  it('case G — empty inputs still yield one page', () => {
    expect(paginateSchedule([], 379.1969)).toEqual([{ blocks: [], heightPt: 0 }]);
    const empty = block('notes', 'Notes', [], false);
    const pages = paginateSchedule([empty, block('bom', 'Bill of Materials', [row('R1')], false)], 100);
    expect(pages).toHaveLength(1);
    expect(pages[0].blocks).toHaveLength(1);
    expect(pages[0].heightPt).toBeCloseTo(tableHeightPt('Bill of Materials', [row('R1')], W), 9);
  });

  it('case H — blocks keep their order and one that does not fit starts a page', () => {
    const first = block('bom', 'Bill of Materials', [row('B1')], false); // 10.4 + 9.6 + 8 = 28 pt
    const second = block('electrical', 'Electrical', [row('E1')], false);
    const together = paginateSchedule([first, second], 60); // 28 + 28 = 56 ≤ 60
    expect(together).toHaveLength(1);
    expect(together[0].blocks.map((b) => b.title)).toEqual(['Bill of Materials', 'Electrical']);
    const split = paginateSchedule([first, second], 40); // 56 > 40
    expect(split).toHaveLength(2);
    expect(split[1].blocks[0].title).toBe('Electrical');
    expect(split[1].blocks[0].rows[0]).toEqual(row('E1')); // a data row, not a repeated header
  });

  it('case I — a header-only table places its header once on one page', () => {
    const b = block('revisions', 'Revisions', [row('Rev', 'Date', 'Description', 'By')], true);
    const pages = paginateSchedule([b], 100);
    expect(pages).toHaveLength(1);
    expect(pages[0].blocks[0].rows).toHaveLength(1);
    expect(pages[0].heightPt).toBeCloseTo(28, 9);
  });

  it('case J — a header-only table that does not fit moves to the next page with its header once', () => {
    // First block is 28 pt (10.4 + 9.6 + 8); the header-only Revisions block is also 28 pt, so 56 > 40.
    const first = block('bom', 'Bill of Materials', [row('B1')], false);
    const revisions = block('revisions', 'Revisions', [row('Rev', 'Date', 'Description', 'By')], true);
    const pages = paginateSchedule([first, revisions], 40);
    expect(pages).toHaveLength(2);
    expect(pages[0].blocks.map((b) => b.title)).toEqual(['Bill of Materials']);
    expect(pages[1].blocks.map((b) => b.title)).toEqual(['Revisions']); // not dropped
    expect(pages[1].blocks[0].rows).toEqual([row('Rev', 'Date', 'Description', 'By')]); // header exactly once
    expect(pages[1].heightPt).toBeCloseTo(28, 9);
  });
});
