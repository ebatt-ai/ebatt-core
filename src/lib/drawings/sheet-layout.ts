// sheet-layout.ts — EBATT-751 (DF-1), EBATT-808 (full view height)
// A3 sheet layout shared by the composer (placement) and, from Sprint 4, the PDF renderer: frame inset,
// gutters, the schedules column, and `placeViews`. Placement reserves each view's dimension margins and
// overhang and, on a sheet that schedules anything, the schedules column; placement keeps a 5 mm pad
// (VIEW_PAD_PT) inside the frame line on every side (EBATT-753). Each view is fitted with no blanket reserve
// (VIEW_FIT_RESERVE, EBATT-BUGFIX-2366): every clearance above is reserved explicitly. Placement also reserves a
// dimension figure seated outside its span (OD-3) past the extents' top or the column's right edge, so the figure
// stays inside the 5 mm view pad (EBATT-780). Pure: no react-pdf import, relative imports only (the §8.A probe
// imports this module under tsx).
import { fitToSheet } from './scale';
import { dimensionMarginsPt, dimensionOverhangMm, layoutViewDimensions } from './dimension-layout';
import { DIM_TICK_REACH_PT } from './dimension-terminators';
import type { DrawingView } from './sheet-model';

const A3_WIDTH_MM = 420;
const A3_HEIGHT_MM = 297;
const FRAME_MM = 10; // ISO 5457 border inset, all sides
const GUTTER_MM = 5; // inter-view gutter when packing left-to-right
const VIEW_PAD_MM = 5; // clearance between view content and the frame line, the title strip and the column

/** Millimetres → PDF points. */
export const MM_TO_PT = 72 / 25.4;
export const A3_WIDTH_PT = A3_WIDTH_MM * MM_TO_PT;
export const A3_HEIGHT_PT = A3_HEIGHT_MM * MM_TO_PT;
/** Frame inset (pt), all four sides: 10 mm. */
export const FRAME_INSET_PT = FRAME_MM * MM_TO_PT;
/** Inter-view gutter (pt) when packing left-to-right. */
export const GUTTER_PT = GUTTER_MM * MM_TO_PT;
/** Clearance (pt) between every view's content (dimensions, extension lines and ticks included) and the frame
 *  line and the schedules column: 5 mm (EBATT-753). Beside the column, the one-gutter clearance is the pad. */
export const VIEW_PAD_PT = VIEW_PAD_MM * MM_TO_PT;
/** Schedules column (DrawingSheetPDF Schedules) width and its inset from the frame line, top and right. */
export const SCHEDULE_COLUMN_WIDTH_PT = 230;
export const SCHEDULE_COLUMN_INSET_PT = 6;
/** Left edge (pt) of the schedules column: ≈ 926.20 with the 10 mm frame. */
export const SCHEDULE_COLUMN_LEFT_PT =
  A3_WIDTH_PT - FRAME_INSET_PT - SCHEDULE_COLUMN_INSET_PT - SCHEDULE_COLUMN_WIDTH_PT;
/** Rendered content height (pt) of the stacked title block: the three field groups, the project/title/notes
 *  group and the 144 pt seal box with its 16/8 pt margins, plus the block's 1 pt border and 6 pt padding.
 *  This is the tallest content the composer produces — the distribution SLD continuation's two-line drawing
 *  title (`DC Distribution — Single-Line Diagram (continued)`), measured with pdf.js over the composed S-04
 *  (DrawingSheetPDF-dimensions.test.tsx, EBATT-808 A2/A5). Every one-line title measures 337.2 pt. */
export const TITLE_BLOCK_CONTENT_HEIGHT_PT = 348.2;
/** Title block height (pt): the measured worst-case content plus 2.8 pt (A2 allows at most 8). The column this
 *  leaves (SCHEDULE_COLUMN_HEIGHT_PT) still holds an ordinary fixture's 421.6 pt schedules page, so the A5
 *  guard keeps its no-continuation result for the six ordinary fixtures. */
export const TITLE_BLOCK_HEIGHT_PT = 351;
/** Top edge (pt) of the schedules column: between the frame's top inset and the title block. */
export const SCHEDULE_COLUMN_TOP_PT = FRAME_INSET_PT + SCHEDULE_COLUMN_INSET_PT;
/** Usable height (pt) of the schedules column above the title block. */
export const SCHEDULE_COLUMN_HEIGHT_PT =
  A3_HEIGHT_PT - FRAME_INSET_PT - TITLE_BLOCK_HEIGHT_PT - SCHEDULE_COLUMN_TOP_PT;
/** Top edge of the title block (pt): its foot sits on the frame line. */
export const TITLE_BLOCK_TOP_PT = A3_HEIGHT_PT - FRAME_INSET_PT - TITLE_BLOCK_HEIGHT_PT;
/** Usable height (pt) of the schedules column above the title block. */
export function scheduleColumnHeightPt(): number {
  return SCHEDULE_COLUMN_HEIGHT_PT;
}
/** fitToSheet margin fraction for placed views: 0, because placement reserves the dimension margins, overhang,
 *  view pad, gutters and tick reach explicitly (EBATT-BUGFIX-2366). */
export const VIEW_FIT_RESERVE = 0;
/** Placement passes allowed while reserving a dimension figure seated outside its span (EBATT-780, OD-3). Each pass
 *  only grows a reservation or the scale denominator, so 2 suffice for every fixture; the bound terminates a view
 *  whose figures cannot fit, leaving `fit.overflow` set. */
const FIGURE_RESERVE_MAX_PASSES = 8;
/** Slack (pt): a figure box lying exactly on the padded drawable's edge is inside it (EBATT-753's 5 mm pad). */
const FIGURE_RESERVE_EPS_PT = 1e-9;

/** Sheet-space rectangle (pt) views are packed into. */
export interface DrawableRect {
  x: number;
  y: number;
  widthPt: number;
  heightPt: number;
}

export interface PlacementResult {
  anyOverflow: boolean;
  denominators: number[];
}

/** The rectangle views are placed in: VIEW_PAD_PT inside the frame line on every side (the frame's bottom pad
 *  included), and one gutter left of the schedules column (the gutter is the pad there). The schedules column is on
 *  every sheet, so nothing is reserved for a title strip (EBATT-808 Sprint 4, A1). */
export function drawableRect(): DrawableRect {
  const inset = FRAME_INSET_PT + VIEW_PAD_PT;
  return {
    x: inset,
    y: inset,
    widthPt: SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT - inset,
    heightPt: A3_HEIGHT_PT - 2 * inset,
  };
}

/**
 * Pack `views` left-to-right across `drawable` with fixed gutters. Each view is fitted to its column less
 * its left and bottom dimension margins (dimensionMarginsPt) and including its dimension overhang
 * (dimensionOverhangMm), then placed right of its own left margin and below its own top overhang. This is
 * the ONLY place `viewport` + `scaleDenominator` are set (makeViewTransform's precondition). Mutates the views.
 * A view with vertical dimensions is placed a further DIM_TICK_REACH_PT down so its top tick stays inside the
 * padded drawable (EBATT-752); the fit height excludes that tick reach, and the fit uses VIEW_FIT_RESERVE, no
 * blanket reserve (EBATT-BUGFIX-2366). EBATT-780: a figure seated outside its span (OD-3) past the extents' top or
 * the column's right edge is reserved too, so it stays inside the 5 mm view pad. EBATT-806 (A2): a raised figure
 * pushes the outer tiers of its axis out by one figure height, growing the view's left (vertical) or bottom
 * (horizontal) extent, so the left and bottom reservations grow the same way.
 */
export function placeViews(views: DrawingView[], drawable: DrawableRect): PlacementResult {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPt(v.dimLines);
    const over = dimensionOverhangMm(v);
    // EBATT-752: a 45° tick reaches DIM_TICK_REACH_PT past the top end of a vertical chain; drop the view by that
    // much. EBATT-BUGFIX-2366: the tick reach is subtracted from the fit height, so the drop stays inside the
    // drawable with no fitToSheet slack to spend.
    const tickPt = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
    // EBATT-780: a figure seated past its far tick (OD-3) can lie above the extents' top, outside the 5 mm view pad.
    // Reserve that overhang per pass: the top excess drops the view and comes off the fit height, the right excess
    // comes off the fit width, until no figure box crosses the padded drawable. EBATT-806 (A2): the same loop also
    // grows the left and bottom reservations, because a raised figure shifts the outer tiers outward on the vertical
    // (left) or horizontal (bottom) axis. A view whose figures stay inside is placed exactly as before.
    let reserveLeftPt = margin.leftPt;
    let reserveBottomPt = margin.bottomPt;
    let extraTopPt = 0;
    let extraRightPt = 0;
    let pass = 0;
    let fit: ReturnType<typeof fitToSheet>;
    do {
      fit = fitToSheet(
        { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
        {
          widthPt: columnWidthPt - reserveLeftPt - extraRightPt,
          heightPt: drawable.heightPt - reserveBottomPt - tickPt - extraTopPt,
        },
        VIEW_FIT_RESERVE,
      );
      const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator); // fitToSheet's mm → pt
      const viewport = {
        sheetX: x + reserveLeftPt,
        sheetY: drawable.y + tickPt + extraTopPt + pt(over.topMm),
        widthPt: pt(v.extentsMm.w),
        heightPt: pt(v.extentsMm.h),
      };
      v.viewport = viewport;
      v.scaleDenominator = fit.scaleDenominator;
      // `reduce` with a 0 seed: a view with no dimension figure measures 0 on all four sides.
      const boxes = layoutViewDimensions(v).map((d) => d.figureBox);
      const top = boxes.reduce((m, b) => Math.max(m, drawable.y - b.y), 0);
      const right = boxes.reduce((m, b) => Math.max(m, b.x + b.w - (x + columnWidthPt)), 0);
      const measuredLeft = boxes.reduce((m, b) => Math.max(m, viewport.sheetX - b.x), 0);
      const measuredBottom = boxes.reduce((m, b) => Math.max(m, b.y + b.h - (viewport.sheetY + viewport.heightPt)), 0);
      const nextLeft = Math.max(reserveLeftPt, measuredLeft);
      const nextBottom = Math.max(reserveBottomPt, measuredBottom);
      if (top <= FIGURE_RESERVE_EPS_PT && right <= FIGURE_RESERVE_EPS_PT
        && nextLeft <= reserveLeftPt && nextBottom <= reserveBottomPt) break;
      extraTopPt += Math.max(0, top);
      extraRightPt += Math.max(0, right);
      reserveLeftPt = nextLeft;
      reserveBottomPt = nextBottom;
      pass += 1;
    } while (pass < FIGURE_RESERVE_MAX_PASSES);
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = x + reserveLeftPt + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}
