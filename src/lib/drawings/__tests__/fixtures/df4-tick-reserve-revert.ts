// EBATT-752 (DF-4) test helper: the pre-change top placement. Applying it to a post-change sheet must restore
// the pre-change bytes; that proves the DIM_TICK_REACH_PT drop of views with vertical dimensions is the only
// delta. A FROZEN copy: it never imports sheet-layout.ts, so later edits to the layout cannot follow it here.
// Relative imports only.
import { dimensionOverhangMm } from '../../dimension-layout';
import type { DrawingSheet, DrawingView } from '../../sheet-model';

/** Pre-change frame inset (pt): sheet-layout.ts `:13`, `:17`, `:21` at 8898ebac0, the same float ops as
 *  `FRAME_MM * MM_TO_PT`. drawableRect(…).y was this value for both drawables until EBATT-753. Apply
 *  revertDf5Set/revertDf5Sheets (df5-view-pad-revert.ts) first. */
export const FRAME_INSET_PT_FROZEN = 10 * (72 / 25.4);

/** A placed view with a vertical dimension back at `drawable.y + pt(overhang.top)`; any other view unchanged. */
export function revertDf4View(view: DrawingView): DrawingView {
  const { viewport, scaleDenominator } = view;
  if (!viewport || scaleDenominator === undefined || !view.dimLines.some((d) => d.axis === 'vertical')) return view;
  const sheetY = FRAME_INSET_PT_FROZEN + (dimensionOverhangMm(view).topMm * 72) / (25.4 * scaleDenominator);
  return { ...view, viewport: { ...viewport, sheetY } };
}

/** revertDf4View applied to every view of every sheet. */
export function revertDf4Sheets(sheets: DrawingSheet[]): DrawingSheet[] {
  return sheets.map((s) => ({ ...s, views: s.views.map(revertDf4View) }));
}

/** revertDf4Sheets applied to each group of a composed set, keys in the composer's order. */
export function revertDf4Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] } {
  return { floor: revertDf4Sheets(set.floor), elevation: revertDf4Sheets(set.elevation), floor3d: revertDf4Sheets(set.floor3d) };
}
