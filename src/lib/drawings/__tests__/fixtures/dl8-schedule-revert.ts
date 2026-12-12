// EBATT-759 test helper: undoes ONLY DL-8 on composed sheets: S-01's bomTitle, every row's spans, and the A1
// payload row (rebuilt as the pre-change 4-cell row). Applying it to a post-change set must recover the
// pre-change bytes, which proves these are the only deltas. Relative imports only.
import type { ComposedDrawingSet } from '../../sheet-composer';
import type { DrawingSheet, SheetTableRow } from '../../sheet-model';

const PAYLOAD_LABEL = 'Per-cabinet payload';
const BY_VENDOR = 'by vendor';
const EXCEEDS_TEXT = 'payload exceeds rating';
const RATED = /^rated (.+) kg — /;

/** The pre-EBATT-759 payload row: [label, unit(load,'kg'), capacity kg or 'by vendor', 'exceeds' | 'by vendor']. */
function prePayloadCells([label, remark, load]: string[]): string[] {
  const capacity = RATED.exec(remark)?.[1];
  return [
    label,
    load === BY_VENDOR ? BY_VENDOR : `${load} kg`,
    capacity === undefined ? BY_VENDOR : `${capacity} kg`,
    remark.includes(EXCEEDS_TEXT) ? 'exceeds' : BY_VENDOR,
  ];
}

/** Drops every row's spans and rebuilds the payload row's pre-change cells. */
export function revertDl8BomRows(rows: SheetTableRow[]): SheetTableRow[] {
  return rows.map(({ spans: _spans, ...row }) =>
    row.cells[0] === PAYLOAD_LABEL ? { ...row, cells: prePayloadCells(row.cells) } : row);
}

/** Drops bomTitle and reverts the bom rows; `bom` keeps its key position. */
export function revertDl8Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map(({ bomTitle: _bomTitle, ...s }) => ({ ...s, bom: s.bom && revertDl8BomRows(s.bom) }));
}

/** revertDl8Sheets over the floor, elevation and floor3d groups. */
export function revertDl8Set<T extends ComposedDrawingSet>(set: T): T {
  return {
    ...set,
    floor: revertDl8Sheets(set.floor),
    elevation: revertDl8Sheets(set.elevation),
    floor3d: revertDl8Sheets(set.floor3d),
  };
}
