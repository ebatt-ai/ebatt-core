/**
 * EBATT-808 (P05) Sprint 2, cases 1–8: `assembleDocument` numbers a document's drafts, paginates each draft's
 * schedule above the title block and builds every title block from one context. The heights are derived from
 * `scheduleColumnHeightPt()` and `rowHeightPt`, never a literal, so the continuation case stays valid when Sprint 3
 * shrinks the column (A4).
 */
import { describe, expect, it } from 'vitest';
import { assembleDocument, type SheetDraft, type TitleContext } from '../sheet-assembly';
import { scheduleColumnHeightPt } from '../sheet-layout';
import {
  SCHEDULE_CELL_PAD_V_PT, SCHEDULE_CONTENT_WIDTH_PT, SCHEDULE_FONT_PT, SCHEDULE_LINE_FACTOR, SCHEDULE_ROW_BORDER_PT,
  SCHEDULE_TABLE_GAP_PT, SCHEDULE_TITLE_FONT_PT, SCHEDULE_TITLE_GAP_PT, tableHeightPt,
} from '../schedule-pagination';
import { BOM_TABLE_TITLE } from '../sheet-table';
import type { DrawingView, RevisionEntry, SheetTableRow } from '../sheet-model';

const W = SCHEDULE_CONTENT_WIDTH_PT; // 218 pt
const row = (...cells: string[]): SheetTableRow => ({ cells });
const view = (id: string): DrawingView => ({
  id, extentsMm: { x: 0, y: 0, w: 100, h: 100 }, polylines: [], rects: [], hatches: [], dimLines: [], labels: [], symbols: [],
});
const draft = (title: string, over: Partial<SheetDraft> = {}): SheetDraft => ({
  title, views: [], scaleDenominator: 40, scaleNotation: '1:40 @ A3', notes: [], ...over,
});
const ctx = (over: Partial<TitleContext> = {}): TitleContext => ({
  projectName: 'Optimal', projectCode: 'EB-001', revisionLetter: 'A', issueDate: '2026-06-13',
  docNumber: null, drawnBy: null, revisions: [], ...over,
});

/** One-line equipment row (each 25 % cell holds 14 characters, so '600 × 800' is one line) and its 9.6 pt height. */
const equipmentRow = (tag: string): SheetTableRow => row(tag, 'battery', '600 × 800', 'battery');
const ONE_LINE_ROW_PT = 9.6;
const header = (): SheetTableRow => row('Tag', 'Type', 'Footprint', 'Role');

/** Data-row count whose table is at least 100 pt taller than the column, so a continuation is guaranteed. */
const continuationRows = (): number => Math.ceil((scheduleColumnHeightPt() + 100) / ONE_LINE_ROW_PT);

describe('assembleDocument (EBATT-808 Sprint 2)', () => {
  it('case 1 — numbers two drafts S-01/S-02 and keeps their views and titles', () => {
    const a = draft('Battery Room Layout Plan', { views: [view('ga-plan')], bom: [header(), equipmentRow('C1')] });
    const b = draft('Schedules & Notes', { views: [view('notes')], bom: [header(), equipmentRow('C2')] });
    const sheets = assembleDocument([a, b], 'S', ctx());
    expect(sheets.map((s) => s.sheetNo)).toEqual(['S-01', 'S-02']);
    expect(sheets.map((s) => s.titleBlock.sheetIndex)).toEqual([1, 2]);
    expect(sheets.map((s) => s.titleBlock.sheetCount)).toEqual([2, 2]);
    expect(sheets.map((s) => s.title)).toEqual(['Battery Room Layout Plan', 'Schedules & Notes']);
    expect(sheets.map((s) => s.views)).toEqual([a.views, b.views]);
    // Same call with the elevation prefix: E-01/E-02.
    expect(assembleDocument([a, b], 'E', ctx()).map((s) => s.sheetNo)).toEqual(['E-01', 'E-02']);
  });

  it('case 2 — a draft whose schedule does not fit continues on the next sheet and later sheets shift', () => {
    // h = scheduleColumnHeightPt() (428.1969 pt at the measured block); n = ceil((h + 100) / 9.6) data rows, so the
    // table is at least 100 pt taller than the column and must split.
    const h = scheduleColumnHeightPt();
    const n = continuationRows();
    const many = [
      header(),
      ...Array.from({ length: n }, (_, i) => equipmentRow(`T${i + 1}`)),
    ];
    expect(tableHeightPt(BOM_TABLE_TITLE, many, W)).toBeGreaterThan(h);
    const a = draft('Battery Room Layout Plan', {
      views: [view('ga-plan')], bom: many, bomTitle: 'Equipment schedule',
    });
    const b = draft('Schedules & Notes', { bom: [header(), equipmentRow('C1')] });
    const sheets = assembleDocument([a, b], 'S', ctx());
    expect(sheets.map((s) => s.sheetNo)).toEqual(['S-01', 'S-02', 'S-03']);
    expect(sheets.map((s) => s.title)).toEqual([
      'Battery Room Layout Plan', 'Battery Room Layout Plan (continued)', 'Schedules & Notes',
    ]);
    expect(sheets.map((s) => s.titleBlock.sheetCount)).toEqual([3, 3, 3]);
    expect(sheets.map((s) => s.titleBlock.sheetIndex)).toEqual([1, 2, 3]);
    expect(sheets[0].views).toHaveLength(1);
    expect(sheets[1].views).toEqual([]);
    // The continuation page keeps the draft's table title, so its printed table agrees with the field.
    expect(sheets.slice(0, 2).map((s) => s.bomTitle)).toEqual(['Equipment schedule', 'Equipment schedule']);
  });

  it('case 2b — the pumped schedule overflow is derived from the measured column (A4/A5)', () => {
    const rowPt = SCHEDULE_FONT_PT * SCHEDULE_LINE_FACTOR + SCHEDULE_CELL_PAD_V_PT + SCHEDULE_ROW_BORDER_PT; // 9.6
    const overheadPt = SCHEDULE_TITLE_FONT_PT * SCHEDULE_LINE_FACTOR + SCHEDULE_TITLE_GAP_PT + SCHEDULE_TABLE_GAP_PT; // 18.4
    const pumpedRows = Math.ceil((scheduleColumnHeightPt() - overheadPt) / rowPt) + 2;
    const many = [header(), ...Array.from({ length: pumpedRows }, (_, i) => equipmentRow(`P${i + 1}`))];
    const sheets = assembleDocument([draft('Battery Room Layout Plan', { views: [view('ga-plan')], bom: many })], 'S', ctx());
    expect(sheets).toHaveLength(2);
    expect(sheets[1].title).toBe('Battery Room Layout Plan (continued)');
    expect(sheets[1].views).toEqual([]);
    const partition = sheets.flatMap((s, i) => (i === 0 ? s.bom ?? [] : (s.bom ?? []).slice(1)));
    expect(partition.map((r) => r.cells)).toEqual(many.map((r) => r.cells));
    // A4: the pumped overflow leaves at least two data rows on the continuation page.
    expect((sheets[1].bom ?? []).length - 1).toBeGreaterThanOrEqual(2);
  });

  it('case 3 — the pages partition the input rows exactly once and none exceeds the column', () => {
    const h = scheduleColumnHeightPt();
    const n = continuationRows();
    const input = [header(), ...Array.from({ length: n }, (_, i) => equipmentRow(`T${i + 1}`))];
    const sheets = assembleDocument(
      [draft('Battery Room Layout Plan', { views: [view('ga-plan')], bom: input })], 'S', ctx(),
    );
    expect(sheets.length).toBeGreaterThan(1);
    const partition = sheets.flatMap((s, i) => (i === 0 ? s.bom ?? [] : (s.bom ?? []).slice(1)));
    expect(partition.map((r) => r.cells)).toEqual(input.map((r) => r.cells));
    for (const sheet of sheets) {
      expect(tableHeightPt(BOM_TABLE_TITLE, sheet.bom ?? [], W)).toBeLessThanOrEqual(h + 1e-9);
    }
  });

  it('case 4 — a continuation copies the parent scale and the context document number', () => {
    const n = continuationRows();
    const many = [header(), ...Array.from({ length: n }, (_, i) => equipmentRow(`T${i + 1}`))];
    const a = draft('Battery Room Layout Plan', {
      views: [view('ga-plan')], bom: many, scaleNotation: '1:50 @ A3', scaleDenominator: 50,
    });
    const c = ctx({ docNumber: 'DOC-7', revisionLetter: 'B', drawnBy: null, projectCode: null });
    const sheets = assembleDocument([a], 'S', c);
    const [parent, continuation] = sheets;
    expect(sheets).toHaveLength(2);
    // Every title-block field copies the parent's except the title (names the continuation) and the index (next sheet).
    expect({ ...continuation.titleBlock, drawingTitle: 'parent', sheetIndex: 1 })
      .toEqual({ ...parent.titleBlock, drawingTitle: 'parent', sheetIndex: 1 });
    expect(continuation.titleBlock.sheetIndex).toBe(2);
    expect(continuation.titleBlock.drawingTitle).toBe('Battery Room Layout Plan (continued)');
    expect(continuation.titleBlock.docNumber).toBe('DOC-7');
    expect(continuation.titleBlock.revisionLetter).toBe('B');
    expect(continuation.scaleDenominator).toBe(50);
    expect(continuation.titleBlock.scaleNotation).toBe('1:50 @ A3');
  });

  it('case 5 — the sheet key order is frozen', () => {
    const a = draft('Battery Room Layout Plan', {
      views: [view('ga-plan')], bom: [header(), equipmentRow('C1')], bomTitle: 'Equipment schedule',
      electrical: [header(), equipmentRow('E1')], notes: ['A note.'], image: { dataUrl: 'data:image/png;base64,AA==' },
    });
    const revisions: RevisionEntry[] = [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }];
    const [sheet] = assembleDocument([a], 'S', ctx({ revisions }));
    expect(Object.keys(sheet)).toEqual([
      'sheetNo', 'title', 'scaleDenominator', 'views', 'titleBlock', 'bom', 'bomTitle', 'electrical', 'notes',
      'revisions', 'image',
    ]);
  });

  it('case 6 — a revisions-only draft is one sheet and keeps its image', () => {
    const revisions: RevisionEntry[] = [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }];
    const image = { dataUrl: 'data:image/png;base64,AA==', caption: '3D Snapshot' };
    const a = draft('3D Snapshot', { image });
    const [sheet] = assembleDocument([a], '3D', ctx({ revisions }));
    expect(sheet.bom).toBeUndefined();
    expect(sheet.electrical).toBeUndefined();
    expect(sheet.notes).toEqual([]);
    expect(sheet.revisions).toEqual(revisions);
    expect(sheet.image).toEqual(image);
    // With no revisions the same draft draws none either.
    expect(assembleDocument([a], '3D', ctx())[0].revisions).toEqual([]);
  });

  it('case 7 — an empty draft list yields no sheets (no-snapshot FLOOR3D)', () => {
    expect(assembleDocument([], '3D', ctx())).toEqual([]);
  });

  it('case 8 — an empty array field is not a table', () => {
    // `bom: []` skips the table (the renderer draws none either), so the sheet's bom is undefined, not [].
    const [sheet] = assembleDocument([draft('Battery Room Layout Plan', { bom: [] })], 'S', ctx());
    expect(sheet.bom).toBeUndefined();
    expect(sheet.notes).toEqual([]);
    expect(sheet.revisions).toEqual([]);
  });
});
