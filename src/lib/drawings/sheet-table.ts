// sheet-table.ts — EBATT-759 (DL-8). Pure column geometry for the drawing-sheet schedule tables: each cell takes
// the share of the table's width that its span covers, so a column lines up down the table. No @react-pdf import:
// DrawingSheetPDF reads these numbers in the browser.
import type { SheetTableRow } from './sheet-model';

/** Title of a sheet's `bom` table when the sheet names none. */
export const BOM_TABLE_TITLE = 'Bill of Materials';

/** Header columns a row covers: Σ spans, else one per cell. */
export function rowColumnCount(row: SheetTableRow): number {
  return row.spans ? row.spans.reduce((sum, s) => sum + s, 0) : row.cells.length;
}

/** A table's column count: its widest row (the header, for every table the composer builds). */
export function tableColumnCount(rows: readonly SheetTableRow[]): number {
  return rows.reduce((n, row) => Math.max(n, rowColumnCount(row)), 0);
}

/** Each cell's width as a percentage of the table width: its span over the table's columns. */
export function cellWidthsPct(row: SheetTableRow, columns: number): number[] {
  return row.cells.map((_, i) => ((row.spans?.[i] ?? 1) / columns) * 100);
}
