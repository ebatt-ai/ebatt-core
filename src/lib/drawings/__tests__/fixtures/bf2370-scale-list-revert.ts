// EBATT-BUGFIX-2370 test helper: every sheet re-placed with the pre-1:40 scale list. Applying it to a post-change
// set must restore the pre-change bytes; that proves the 1:40 step in STANDARD_SCALES is the only delta. A FROZEN
// copy of sheet-layout.ts's drawableRect and placeViews at 1dbe32fc6: it never imports sheet-layout.ts, so later
// edits to the layout cannot follow it here. Relative imports only.
// EBATT-806 re-pins: the pre-806 margin function is frozen in e806-figure-size-revert.ts.
import { fitToSheet } from '../../scale';
import { dimensionOverhangMm } from '../../dimension-layout';
import { dimensionMarginsPtPre806 } from './e806-figure-size-revert';
import { DIM_TICK_REACH_PT } from '../../dimension-terminators';
import type { DrawingSheet, DrawingView } from '../../sheet-model';

/** STANDARD_SCALES before EBATT-BUGFIX-2370 added 1:40 (scale.ts:3 at 1dbe32fc6). */
export const PRE_EBATT_BUGFIX_2370_SCALES = [5, 10, 20, 25, 50, 100] as const;

// Pre-change constants (sheet-layout.ts at 1dbe32fc6, :14-44), the same float operations.
const MM_TO_PT = 72 / 25.4;
const A3_WIDTH_PT = 420 * MM_TO_PT;
const A3_HEIGHT_PT = 297 * MM_TO_PT;
const FRAME_INSET_PT = 10 * MM_TO_PT;
const GUTTER_PT = 5 * MM_TO_PT;
const VIEW_PAD_PT = 5 * MM_TO_PT;
const TITLE_STRIP_HEIGHT_PT = 190;
const SCHEDULE_COLUMN_LEFT_PT = A3_WIDTH_PT - FRAME_INSET_PT - 6 - 230;
const VIEW_FIT_RESERVE = 0;

/** sheet-composer.ts overflow note (unchanged by EBATT-BUGFIX-2370). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

interface FrozenDrawable { x: number; y: number; widthPt: number; heightPt: number }

/** drawableRect (sheet-layout.ts at 1dbe32fc6, :62-71), copied verbatim. */
function frozenDrawableRect(scheduleColumn: boolean): FrozenDrawable {
  const inset = FRAME_INSET_PT + VIEW_PAD_PT;
  const right = scheduleColumn ? SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT : A3_WIDTH_PT - inset;
  return {
    x: inset,
    y: inset,
    widthPt: right - inset,
    heightPt: A3_HEIGHT_PT - FRAME_INSET_PT - TITLE_STRIP_HEIGHT_PT - VIEW_PAD_PT - inset,
  };
}

/** placeViews (sheet-layout.ts at 1dbe32fc6, :82-109), copied verbatim except that it fits with the pre-1:40 list.
 *  Mutates the views. */
function frozenPlaceViews(views: DrawingView[], drawable: FrozenDrawable): { anyOverflow: boolean; denominators: number[] } {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPtPre806(v.dimLines);
    const over = dimensionOverhangMm(v);
    const tickPt = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
    const fit = fitToSheet(
      { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
      { widthPt: columnWidthPt - margin.leftPt, heightPt: drawable.heightPt - margin.bottomPt - tickPt },
      VIEW_FIT_RESERVE,
      PRE_EBATT_BUGFIX_2370_SCALES,
    );
    const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator);
    const sheetX = x + margin.leftPt;
    v.viewport = { sheetX, sheetY: drawable.y + tickPt + pt(over.topMm), widthPt: pt(v.extentsMm.w), heightPt: pt(v.extentsMm.h) };
    v.scaleDenominator = fit.scaleDenominator;
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = sheetX + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

/** The sheet re-placed with the pre-1:40 list, scheduled the way makeSheet decides it (sheet-composer.ts:129-132:
 *  rows before the overflow note, and the drawableRect(true) re-place on overflow), with the scale notation,
 *  sheet scaleDenominator and overflow note recomputed. 'NTS' is kept where the sheet has it. */
export function revertBf2370Sheet(sheet: DrawingSheet): DrawingSheet {
  const views = structuredClone(sheet.views);
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  const rows = (sheet.bom?.length ?? 0) + (sheet.electrical?.length ?? 0) + notes.length + sheet.revisions.length;
  const scheduled = views.length > 0 && rows > 0;
  let placed = frozenPlaceViews(views, frozenDrawableRect(scheduled));
  if (views.length > 0 && !scheduled && placed.anyOverflow) placed = frozenPlaceViews(views, frozenDrawableRect(true));
  const { anyOverflow, denominators } = placed;
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = sheet.titleBlock.scaleNotation === 'NTS' || denominators.length === 0
    ? 'NTS'
    : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  return { ...sheet, scaleDenominator: denominators[0] ?? 0, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** revertBf2370Sheet applied to every sheet. */
export function revertBf2370Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map(revertBf2370Sheet);
}

/** revertBf2370Sheets applied to each group of a composed set; the set's own type is kept, so the other revert
 *  fixtures can wrap it. */
export function revertBf2370Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): T {
  return { ...set, floor: revertBf2370Sheets(set.floor), elevation: revertBf2370Sheets(set.elevation), floor3d: revertBf2370Sheets(set.floor3d) };
}
