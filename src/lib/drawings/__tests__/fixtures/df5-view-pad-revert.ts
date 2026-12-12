// EBATT-753 test helper: the pre-change drawable and placement. Applying it to a post-change sheet must restore
// the pre-change bytes; that proves the 5 mm view pad (VIEW_PAD_PT) in drawableRect is the only delta. A FROZEN
// copy of sheet-layout.ts at f30114459: it never imports sheet-layout.ts, so later edits to the layout cannot
// follow it here. Relative imports only. EBATT-BUGFIX-2370: it fits with the frozen pre-1:40 scale list (PRE_SCALES).
// EBATT-806 re-pins: the pre-806 margin function is frozen in e806-figure-size-revert.ts.
import { fitToSheet } from '../../scale';
import { dimensionOverhangMm } from '../../dimension-layout';
import { dimensionMarginsPtPre806 } from './e806-figure-size-revert';
import { DIM_TICK_REACH_PT } from '../../dimension-terminators';
import type { DrawingSheet, DrawingView } from '../../sheet-model';

// Pre-change constants (sheet-layout.ts at f30114459, :12-34), the same float operations.
const A3_WIDTH_MM = 420;
const A3_HEIGHT_MM = 297;
const FRAME_MM = 10;
const GUTTER_MM = 5;
const MM_TO_PT = 72 / 25.4;
const A3_WIDTH_PT = A3_WIDTH_MM * MM_TO_PT;
const A3_HEIGHT_PT = A3_HEIGHT_MM * MM_TO_PT;
const FRAME_INSET_PT = FRAME_MM * MM_TO_PT;
const TITLE_STRIP_HEIGHT_PT = 190;
const GUTTER_PT = GUTTER_MM * MM_TO_PT;
const SCHEDULE_COLUMN_WIDTH_PT = 230;
const SCHEDULE_COLUMN_INSET_PT = 6;
const SCHEDULE_COLUMN_LEFT_PT =
  A3_WIDTH_PT - FRAME_INSET_PT - SCHEDULE_COLUMN_INSET_PT - SCHEDULE_COLUMN_WIDTH_PT;

/** STANDARD_SCALES before EBATT-BUGFIX-2370 added 1:40 (scale.ts:3 at 1dbe32fc6). Frozen: the live list moved on. */
const PRE_SCALES = [5, 10, 20, 25, 50, 100] as const;

/** sheet-composer.ts overflow note (unchanged by EBATT-753). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

interface FrozenDrawable { x: number; y: number; widthPt: number; heightPt: number }

/** Pre-change drawableRect (sheet-layout.ts at f30114459, :51-59), copied verbatim. */
export function prePadDrawableRect(scheduleColumn: boolean): FrozenDrawable {
  const right = scheduleColumn ? SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT : A3_WIDTH_PT - FRAME_INSET_PT;
  return {
    x: FRAME_INSET_PT,
    y: FRAME_INSET_PT,
    widthPt: right - FRAME_INSET_PT,
    heightPt: A3_HEIGHT_PT - 2 * FRAME_INSET_PT - TITLE_STRIP_HEIGHT_PT,
  };
}

/** Pre-change placeViews (sheet-layout.ts at f30114459, :69-94), copied verbatim. Mutates the views. */
function frozenPlaceViews(views: DrawingView[], drawable: FrozenDrawable): { anyOverflow: boolean; denominators: number[] } {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPtPre806(v.dimLines);
    const over = dimensionOverhangMm(v);
    const fit = fitToSheet(
      { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
      { widthPt: columnWidthPt - margin.leftPt, heightPt: drawable.heightPt - margin.bottomPt },
      0.1,
      PRE_SCALES,
    );
    const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator);
    const tickPt = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
    const sheetX = x + margin.leftPt;
    v.viewport = { sheetX, sheetY: drawable.y + tickPt + pt(over.topMm), widthPt: pt(v.extentsMm.w), heightPt: pt(v.extentsMm.h) };
    v.scaleDenominator = fit.scaleDenominator;
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = sheetX + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

/** The sheet re-placed in the pre-change rect, scheduled the way makeSheet decides it (sheet-composer.ts:120-123:
 *  rows before the overflow note, and the drawableRect(true) re-place on overflow), with the scale notation,
 *  sheet scaleDenominator and overflow note recomputed. 'NTS' is kept where the sheet has it. */
export function revertDf5Sheet(sheet: DrawingSheet): DrawingSheet {
  const views = structuredClone(sheet.views);
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  const rows = (sheet.bom?.length ?? 0) + (sheet.electrical?.length ?? 0) + notes.length + sheet.revisions.length;
  const scheduled = views.length > 0 && rows > 0;
  let placed = frozenPlaceViews(views, prePadDrawableRect(scheduled));
  if (views.length > 0 && !scheduled && placed.anyOverflow) placed = frozenPlaceViews(views, prePadDrawableRect(true));
  const { anyOverflow, denominators } = placed;
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = sheet.titleBlock.scaleNotation === 'NTS' || denominators.length === 0
    ? 'NTS'
    : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  return { ...sheet, scaleDenominator: denominators[0] ?? 0, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** revertDf5Sheet applied to every sheet. */
export function revertDf5Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map(revertDf5Sheet);
}

/** revertDf5Sheets applied to each group of a composed set, keys in the composer's order. */
export function revertDf5Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] } {
  return { floor: revertDf5Sheets(set.floor), elevation: revertDf5Sheets(set.elevation), floor3d: revertDf5Sheets(set.floor3d) };
}
