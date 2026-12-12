// EBATT-751 (DF-1) test helper: the pre-change extents and placement. Applying it to a post-change sheet
// must restore the pre-change bytes; that proves the vent bbox growth and the margin-, overhang-, strip-
// and column-aware placement are the only delta. A FROZEN copy: it never imports sheet-layout.ts, so later
// edits to the layout cannot follow it here. Relative imports only.
import { fitToSheet } from '../../scale';
import type { DrawingSheet, DrawingView } from '../../sheet-model';

// Pre-change constants (sheet-layout.ts at 98e48daec, :9-16).
const A3_WIDTH_MM = 420;
const A3_HEIGHT_MM = 297;
const FRAME_MM = 10;
const TITLEBLOCK_MM = 30;
const GUTTER_MM = 5;
const MM_TO_PT = 72 / 25.4;
const GUTTER_PT = GUTTER_MM * MM_TO_PT;

/** sheet-composer.ts overflow note (unchanged by EBATT-751). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';
/** The GA plan view id (project-room-plan.ts). */
const GA_PLAN_VIEW_ID = 'ga-plan';

interface OldDrawable { x: number; y: number; widthPt: number; heightPt: number }

/** Pre-change DRAWABLE (sheet-layout.ts at 98e48daec, :46-51), copied verbatim. */
const OLD_DRAWABLE: OldDrawable = {
  x: FRAME_MM * MM_TO_PT,
  y: FRAME_MM * MM_TO_PT,
  widthPt: (A3_WIDTH_MM - 2 * FRAME_MM) * MM_TO_PT,
  heightPt: (A3_HEIGHT_MM - 2 * FRAME_MM - TITLEBLOCK_MM) * MM_TO_PT,
};

/** Pre-change placeViews (sheet-layout.ts at 98e48daec, :59-78), copied verbatim. Mutates the views. */
function oldPlaceViews(views: DrawingView[], drawable: OldDrawable): { anyOverflow: boolean; denominators: number[] } {
  const n = views.length;
  const columnWidthPt =
    n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const fit = fitToSheet(
      { widthMm: v.extentsMm.w, heightMm: v.extentsMm.h },
      { widthPt: columnWidthPt, heightPt: drawable.heightPt },
    );
    v.viewport = { sheetX: x, sheetY: drawable.y, widthPt: fit.widthPt, heightPt: fit.heightPt };
    v.scaleDenominator = fit.scaleDenominator;
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x += fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

/** The GA plan's pre-change extents: the room rect ∪ every hatch region (vent triangles excluded). */
export function revertDf1Extents(view: DrawingView): DrawingView {
  if (view.id !== GA_PLAN_VIEW_ID) return view;
  let minX = 0;
  let minY = 0;
  let maxX = view.rects[0].w;
  let maxY = view.rects[0].h;
  for (const { region } of view.hatches) {
    minX = Math.min(minX, region.x);
    minY = Math.min(minY, region.y);
    maxX = Math.max(maxX, region.x + region.w);
    maxY = Math.max(maxY, region.y + region.h);
  }
  return { ...view, extentsMm: { x: minX, y: minY, w: maxX - minX, h: maxY - minY } };
}

/** The sheet re-placed as before EBATT-751: old extents, old drawable, scale notation and overflow note. */
export function revertDf1Sheet(sheet: DrawingSheet): DrawingSheet {
  const views = structuredClone(sheet.views).map(revertDf1Extents);
  const { anyOverflow, denominators } = oldPlaceViews(views, OLD_DRAWABLE);
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = sheet.titleBlock.scaleNotation === 'NTS' || denominators.length === 0
    ? 'NTS'
    : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  const scaleDenominator = denominators[0] ?? 0;
  return { ...sheet, scaleDenominator, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** revertDf1Sheet applied to every sheet. */
export function revertDf1Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map(revertDf1Sheet);
}

/** revertDf1Sheets applied to each group of a composed set, keys in the composer's order. */
export function revertDf1Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] } {
  return { floor: revertDf1Sheets(set.floor), elevation: revertDf1Sheets(set.elevation), floor3d: revertDf1Sheets(set.floor3d) };
}
