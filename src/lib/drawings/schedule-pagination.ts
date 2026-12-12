// schedule-pagination.ts — EBATT-808 (P05) Sprint 1
// Pure row-height model and page splitter for the drawing sheet's schedules. The constants mirror the
// renderer's StyleSheet (DrawingSheetPDF `table`/`tableTitle`/`row`/`cell`), not the other way round:
// Sprint 3 makes the renderer read these numbers. The model is a wrap estimate (0.6 em per character,
// whole words, overlong tokens hard-broken), deliberately conservative: it may place a row one line
// taller than drawn, never shorter. No @react-pdf import and relative imports only, because the §8.A
// probe imports this module under tsx (spec §7 "Worker constraint").
import { cellWidthsPct, tableColumnCount } from './sheet-table';
import { SCHEDULE_COLUMN_WIDTH_PT, SCHEDULE_COLUMN_INSET_PT } from './sheet-layout';
import type { SheetTableRow } from './sheet-model';

/** The renderer's schedule text metrics, shared with DrawingSheetPDF's StyleSheet (no @react-pdf import here). */
export const SCHEDULE_FONT_PT = 6;
export const SCHEDULE_TITLE_FONT_PT = 7;
export const SCHEDULE_LINE_FACTOR = 1.2; // react-pdf's default line height
export const SCHEDULE_CHAR_FACTOR = 0.6; // 0.6 em per character, the df1 acceptance model
export const SCHEDULE_CELL_PAD_V_PT = 2; // paddingVertical 1 pt, top and bottom
export const SCHEDULE_ROW_BORDER_PT = 0.4;
export const SCHEDULE_TITLE_GAP_PT = 2; // tableTitle marginBottom
export const SCHEDULE_TABLE_GAP_PT = 8; // table marginBottom
/** Inner width of the column: the width the row model wraps text in. */
export const SCHEDULE_CONTENT_WIDTH_PT = SCHEDULE_COLUMN_WIDTH_PT - 2 * SCHEDULE_COLUMN_INSET_PT;
/** Horizontal cell padding the renderer draws (DrawingSheetPDF `cell` paddingHorizontal: 2, both sides).
 *  Text wraps in the cell MINUS this, so the row model must deduct it or it over-predicts the line width. */
export const SCHEDULE_CELL_PAD_H_PT = 4;

/** Internal slack for the packing comparisons. */
const SCHEDULE_EPS_PT = 1e-9;

/** One schedule table taken from a sheet draft; the same shape the row model and splitter consume. */
export interface ScheduleBlock {
  kind: 'bom' | 'electrical' | 'notes' | 'revisions';
  title: string;
  rows: readonly SheetTableRow[];
  /** bom/electrical start with a header row; a continuation page repeats it. */
  repeatFirstRow: boolean;
}

/** One page of schedule blocks: the blocks drawn on it and their modelled height. */
export interface SchedulePage {
  blocks: ScheduleBlock[];
  heightPt: number;
}

/** Lines one cell needs at `widthPt` (less padding): 0.6 em per character, word wrap, overlong tokens hard-broken. */
export function cellLinesPt(text: string, widthPt: number): number {
  const charPt = SCHEDULE_FONT_PT * SCHEDULE_CHAR_FACTOR; // 3.6 pt per character
  const textWidthPt = Math.max(charPt, widthPt - SCHEDULE_CELL_PAD_H_PT); // cell minus horizontal padding
  const perLine = Math.max(1, Math.floor(textWidthPt / charPt)); // whole characters per line
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 1; // an empty cell still draws a 9.6 pt row
  let lines = 0; // full lines completed
  let used = 0; // characters on the current line
  for (const word of words) {
    if (used > 0) {
      if (used + 1 + word.length <= perLine) {
        used += 1 + word.length; // fits after a space
        continue;
      }
      lines += 1; // wrap before this word
      used = 0;
    }
    if (word.length <= perLine) {
      used = word.length;
      continue;
    }
    // An overlong token fills whole lines and leaves its remainder on the current line. No hyphen
    // (sheet text does not hyphenate, EBATT-759); the renderer breaks the token, it does not overflow.
    lines += Math.floor(word.length / perLine);
    used = word.length % perLine;
  }
  return Math.max(1, lines + (used > 0 ? 1 : 0));
}

/** One row's height: its tallest cell's lines × 7.2 pt + 2 pt padding + 0.4 pt border. */
export function rowHeightPt(row: SheetTableRow, columns: number, widthPt: number): number {
  const basePt = SCHEDULE_FONT_PT * SCHEDULE_LINE_FACTOR + SCHEDULE_CELL_PAD_V_PT + SCHEDULE_ROW_BORDER_PT;
  if (row.cells.length === 0) return basePt;
  const widths = cellWidthsPct(row, columns);
  const lines = Math.max(...row.cells.map((c, i) => cellLinesPt(c, (widthPt * widths[i]) / 100)));
  return lines * SCHEDULE_FONT_PT * SCHEDULE_LINE_FACTOR + SCHEDULE_CELL_PAD_V_PT + SCHEDULE_ROW_BORDER_PT;
}

/** A table's height: title (7 × 1.2 + 2), every row, the bottom margin — 0 rows ⇒ 0. */
export function tableHeightPt(title: string, rows: readonly SheetTableRow[], widthPt: number): number {
  if (rows.length === 0) return 0;
  const columns = tableColumnCount(rows);
  const titlePt = SCHEDULE_TITLE_FONT_PT * SCHEDULE_LINE_FACTOR + SCHEDULE_TITLE_GAP_PT; // 10.4
  return titlePt + rows.reduce((h, r) => h + rowHeightPt(r, columns, widthPt), 0) + SCHEDULE_TABLE_GAP_PT;
}

/** Split `blocks` over pages no taller than `heightPt`; a table splits at row boundaries and repeats its header,
 *  a block never splits between its title and its first row, and one row always makes progress per page. */
export function paginateSchedule(blocks: readonly ScheduleBlock[], heightPt: number): SchedulePage[] {
  const pages: SchedulePage[] = [];
  let pageBlocks: ScheduleBlock[] = [];
  let pageHeightPt = 0;
  const flush = (): void => {
    if (pageBlocks.length) {
      pages.push({ blocks: pageBlocks, heightPt: pageHeightPt });
      pageBlocks = [];
      pageHeightPt = 0;
    }
  };
  for (const block of blocks) {
    if (block.rows.length === 0) continue;
    const header = block.repeatFirstRow ? block.rows[0] : undefined;
    const dataRows = block.repeatFirstRow ? block.rows.slice(1) : block.rows;
    let cursor = 0;
    // for (;;) rather than a do…while on `cursor < dataRows.length`: the flush path below retries the
    // SAME segment on the fresh page, and a header-only block (dataRows empty) must take that retry once
    // even though `cursor` never advances. A do…while would exit on its condition and drop the block.
    for (;;) {
      // Candidate segment: optional repeated header, then as many data rows as the page's remaining
      // height takes. A header-only table (dataRows empty) places its header on this single page.
      const segRows: SheetTableRow[] = header ? [header] : [];
      let placed = 0;
      while (cursor + placed < dataRows.length) {
        const trial = [...segRows, ...dataRows.slice(cursor, cursor + placed + 1)];
        const trialHeightPt = tableHeightPt(block.title, trial, SCHEDULE_CONTENT_WIDTH_PT);
        if (pageBlocks.length > 0 && pageHeightPt + trialHeightPt > heightPt + SCHEDULE_EPS_PT) break;
        if (pageBlocks.length === 0 && placed > 0 && trialHeightPt > heightPt + SCHEDULE_EPS_PT) break;
        placed += 1;
      }
      if (placed === 0 && cursor < dataRows.length) placed = 1; // guaranteed progress on this page
      const rowsOnPage = [...segRows, ...dataRows.slice(cursor, cursor + placed)];
      const segHeightPt = tableHeightPt(block.title, rowsOnPage, SCHEDULE_CONTENT_WIDTH_PT);
      if (pageBlocks.length > 0 && pageHeightPt + segHeightPt > heightPt + SCHEDULE_EPS_PT) {
        flush();
        continue; // retry this segment on the fresh page
      }
      pageBlocks.push({ kind: block.kind, title: block.title, rows: rowsOnPage, repeatFirstRow: block.repeatFirstRow });
      pageHeightPt += segHeightPt;
      cursor += placed;
      if (cursor >= dataRows.length) break;
    }
  }
  flush();
  return pages.length > 0 ? pages : [{ blocks: [], heightPt: 0 }];
}
