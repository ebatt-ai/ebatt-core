import type { DrawingView, Point2 } from './sheet-model';

/** Standard plan scales, smallest denominator first. 1:40 sits between 1:25 and 1:50 so a room just too big for
 *  1:25 does not drop to half size (EBATT-BUGFIX-2370, owner decision 2026-11-22 "Add 1:40 step"). */
export const STANDARD_SCALES = [5, 10, 20, 25, 40, 50, 100] as const;
export const MM_PER_POINT = 25.4 / 72;

export interface FitResult {
  scaleDenominator: number;
  widthPt: number;
  heightPt: number;
  overflow: boolean;     // true when even 1:100 overflows; caller warns
}

/**
 * Picks the smallest denominator in `scales` at which the extents fit the viewport less `marginFraction`.
 * `scales` exists so the test revert fixtures can reproduce a pre-change list; no production caller passes it.
 */
export function fitToSheet(
  extentsMm: { widthMm: number; heightMm: number },
  viewportPt: { widthPt: number; heightPt: number },
  marginFraction = 0.1,
  scales: readonly number[] = STANDARD_SCALES,
): FitResult {
  const usableW = viewportPt.widthPt * (1 - marginFraction);
  const usableH = viewportPt.heightPt * (1 - marginFraction);
  const ptFor = (mm: number, d: number) => (mm * 72) / (25.4 * d);
  for (const d of scales) {
    const w = ptFor(extentsMm.widthMm, d);
    const h = ptFor(extentsMm.heightMm, d);
    if (w <= usableW && h <= usableH) {
      return { scaleDenominator: d, widthPt: w, heightPt: h, overflow: false };
    }
  }
  const d = scales[scales.length - 1]; // the largest denominator, clamp
  return {
    scaleDenominator: d,
    widthPt: ptFor(extentsMm.widthMm, d),
    heightPt: ptFor(extentsMm.heightMm, d),
    overflow: true,
  };
}

/**
 * Returns a closure mapping model-space mm → sheet points (y-flipped).
 *
 * Requires `view.viewport` and `view.scaleDenominator` (set by P07's sheet
 * composer via fitToSheet); throws if either is absent. The model bbox
 * top-left corner (extentsMm.x, extentsMm.y + extentsMm.h) maps to
 * (viewport.sheetX, viewport.sheetY): model y increases upward, sheet y
 * increases downward (PDF convention).
 */
export function makeViewTransform(view: DrawingView): (p: Point2) => Point2 {
  const { viewport, scaleDenominator, extentsMm } = view;
  if (!viewport || scaleDenominator === undefined) {
    throw new Error(
      `makeViewTransform: view "${view.id}" has no viewport/scaleDenominator — run fitToSheet first`,
    );
  }
  const k = MM_PER_POINT * scaleDenominator;
  return (p: Point2): Point2 => ({
    x: viewport.sheetX + (p.x - extentsMm.x) / k,
    y: viewport.sheetY + (extentsMm.y + extentsMm.h - p.y) / k,
  });
}
