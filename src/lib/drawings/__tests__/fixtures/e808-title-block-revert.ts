// EBATT-808 test helper: the pre-P05 composition and placement. Sprint 3 moves the title block into the schedules
// column, bounds the schedules above it and paginates every draft at the measured column height, so a fixture whose
// schedule no longer fits gains a continuation sheet (A5: the rack and the distribution SLD do). Applying this
// helper to a post-change set must restore the pre-P05 bytes: the continuation pages are merged back into the draft
// they continue, the group is renumbered, and every view is re-placed in the frozen pre-P05 drawable.
// A FROZEN local copy of sheet-layout.ts's drawableRect and constants at 93e79f0f6 (before the EBATT-808 Sprint 3
// edits); it imports only the unchanged live placeViews/GUTTER_PT and the pure row model. Relative imports only.
import { GUTTER_PT, MM_TO_PT, placeViews, type DrawableRect } from '../../sheet-layout';
import { SCHEDULE_CONTENT_WIDTH_PT, tableHeightPt } from '../../schedule-pagination';
import { BOM_TABLE_TITLE } from '../../sheet-table';
import type { DrawingSheet, SheetTableRow } from '../../sheet-model';

// sheet-layout.ts at 93e79f0f6, frozen as the same mm-to-pt arithmetic (so the reverted placements stay
// bit-identical to the pre-P05 composition; decimal literals differ in the last ulp).
const A3_WIDTH_PT = 420 * MM_TO_PT;
const A3_HEIGHT_PT = 297 * MM_TO_PT;
const FRAME_INSET_PT = 10 * MM_TO_PT;
const VIEW_PAD_PT = 5 * MM_TO_PT;
const TITLE_STRIP_HEIGHT_PT = 190;
const SCHEDULE_COLUMN_INSET_PT = 6;
const SCHEDULE_COLUMN_WIDTH_PT = 230;
const SCHEDULE_COLUMN_LEFT_PT =
  A3_WIDTH_PT - FRAME_INSET_PT - SCHEDULE_COLUMN_INSET_PT - SCHEDULE_COLUMN_WIDTH_PT;

/** The pre-P05 schedules-column height (pt): A3 − frame − the 190 pt strip − (frame + column inset). */
export const PRE_P05_SCHEDULE_COLUMN_HEIGHT_PT = 589.1968503937008;

/** sheet-layout.ts's drawableRect(scheduleColumn) frozen at 93e79f0f6, before EBATT-808 Sprint 3. */
export function preP05DrawableRect(scheduled: boolean): DrawableRect {
  const inset = FRAME_INSET_PT + VIEW_PAD_PT;
  const right = scheduled ? SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT : A3_WIDTH_PT - inset;
  return {
    x: inset,
    y: inset,
    widthPt: right - inset,
    heightPt: A3_HEIGHT_PT - FRAME_INSET_PT - TITLE_STRIP_HEIGHT_PT - VIEW_PAD_PT - inset,
  };
}

/** sheet-composer.ts's overflow note (unchanged by EBATT-808 Sprint 3). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

/** One sheet re-placed in the frozen pre-P05 drawable, its scaleNotation and overflow note recomputed the way
 *  makeDraft did: the drawableRect(true) re-place on overflow, 'NTS' kept where the sheet has it. This is the
 *  forward-assertion helper the EBATT-808 Sprint 4 plan asks for (`placeViewsPreP05`/`revertE808View`): probes and
 *  tests use it to prove every moved scale still recovers its pre-P05 value. */
export function revertE808Sheet(sheet: DrawingSheet): DrawingSheet {
  const views = structuredClone(sheet.views);
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  const rows = (sheet.bom?.length ?? 0) + (sheet.electrical?.length ?? 0) + notes.length + sheet.revisions.length;
  const scheduled = views.length > 0 && rows > 0;
  let placed = placeViews(views, preP05DrawableRect(scheduled));
  if (views.length > 0 && !scheduled && placed.anyOverflow) placed = placeViews(views, preP05DrawableRect(true));
  const { anyOverflow, denominators } = placed;
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = sheet.titleBlock.scaleNotation === 'NTS' || denominators.length === 0
    ? 'NTS'
    : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  return { ...sheet, scaleDenominator: denominators[0] ?? 0, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** True when `title` is a continuation page's title (`<draft title> (continued)`). */
const isContinuation = (title: string): boolean => title.endsWith(' (continued)');

/** Drop a continuation page's repeated table header (`paginateSchedule`'s repeatFirstRow); keep every row when the
 *  parent page carried none of that table. */
const joinTable = (parent: SheetTableRow[] | undefined, continuation: SheetTableRow[] | undefined): SheetTableRow[] | undefined => {
  if (!continuation) return parent;
  if (!parent) return continuation;
  return [...parent, ...continuation.slice(1)];
};

/** Merge one continuation page back into the draft it continues, in the renderer's block order. */
function mergeContinuation(parent: DrawingSheet, continuation: DrawingSheet): DrawingSheet {
  return {
    ...parent,
    bom: joinTable(parent.bom, continuation.bom),
    electrical: joinTable(parent.electrical, continuation.electrical),
    notes: [...parent.notes, ...continuation.notes],
    revisions: [...parent.revisions, ...continuation.revisions],
  };
}

/** The merged schedule's modelled height and a guard that the pre-P05 column always held one page per draft. */
function assertFitsPreP05(sheet: DrawingSheet): void {
  const revisions = sheet.revisions.map((r) => ({ cells: [r.letter, r.date, r.description, r.by] }));
  const height = tableHeightPt(sheet.bomTitle ?? BOM_TABLE_TITLE, sheet.bom ?? [], SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Electrical', sheet.electrical ?? [], SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Notes', sheet.notes.map((n) => ({ cells: [n] })), SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Revisions', revisions, SCHEDULE_CONTENT_WIDTH_PT);
  if (height > PRE_P05_SCHEDULE_COLUMN_HEIGHT_PT + 1e-9) {
    throw new Error(`${sheet.sheetNo} (${sheet.title}) needs ${height.toFixed(1)} pt, over the pre-P05 ${PRE_P05_SCHEDULE_COLUMN_HEIGHT_PT.toFixed(1)} pt column`);
  }
}

/** Re-number a merged group from `S`/`E`/`3D` and stamp the final sheet index/count. */
function renumber(sheet: DrawingSheet, index: number, count: number): DrawingSheet {
  const prefix = sheet.sheetNo.replace(/-\d+$/, '');
  return {
    ...sheet,
    sheetNo: `${prefix}-${String(index).padStart(2, '0')}`,
    titleBlock: { ...sheet.titleBlock, drawingTitle: sheet.title, sheetIndex: index, sheetCount: count },
  };
}

/** Merge one document's continuation pages back and re-place every sheet in the pre-P05 drawable. */
function revertDocument(sheets: DrawingSheet[]): DrawingSheet[] {
  const merged: DrawingSheet[] = [];
  for (const sheet of sheets) {
    if (isContinuation(sheet.title) && merged.length > 0) {
      merged[merged.length - 1] = mergeContinuation(merged[merged.length - 1], sheet);
    } else {
      merged.push(sheet);
    }
  }
  const count = merged.length;
  return merged.map((sheet, i) => {
    const reverted = revertE808Sheet(sheet);
    assertFitsPreP05(reverted);
    return renumber(reverted, i + 1, count);
  });
}

/** The pre-P05 composition: merge every "<title> (continued)" page back into the page it continues (dropping a
 *  repeated table header row), renumber the group as pre-P05 did, then re-place each sheet. Throws if a merged
 *  schedule does not fit PRE_P05_SCHEDULE_COLUMN_HEIGHT_PT, because the pre-P05 column always held one page. */
export function revertE808Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): T {
  return {
    ...set,
    floor: revertDocument(set.floor),
    elevation: revertDocument(set.elevation),
    floor3d: revertDocument(set.floor3d),
  };
}
