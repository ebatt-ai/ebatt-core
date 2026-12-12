// EBATT-806 test helper: the pre-806 dimension geometry (5 pt figures, 10 pt tiers, 8 pt base gap, 1.5 pt figure gap,
// 3 pt character width, 0.5 pt seat clearance) and the pre-806 placement (the EBATT-780 reserve loop before the A2
// left/bottom reserve). Applying it to a post-change sheet must restore the pre-change bytes; that proves the derived
// figure font, the grown tier and the A2 shift are the only delta. A FROZEN copy of dimension-layout.ts's paper/seat
// geometry and of sheet-layout.ts's placeViews (git show HEAD:src/lib/drawings/sheet-layout.ts) taken BEFORE the
// EBATT-806 edits. It never imports dimension-layout.ts, so a later edit there cannot follow it here. It does import
// the unchanged helpers live: seatFigures/segmentBox (dimension-seat.ts), dimensionTerminators/PDF_DIM_DRAFTING
// (dimension-terminators.ts), makeViewTransform/fitToSheet (scale.ts) and GUTTER_PT (sheet-layout.ts). It freezes its
// own pre-P05 drawable (EBATT-808 Sprint 3), so a later sheet-layout edit cannot follow it here. Relative imports only.
import { seatFigures, segmentBox, type SeatKind, type SeatRequest, type SeatSizes } from '../../dimension-seat';
import {
  dimensionTerminators, DIM_TICK_REACH_PT, PDF_DIM_DRAFTING, type DimTerminators, type PlacedDim,
} from '../../dimension-terminators';
import { fitToSheet, makeViewTransform } from '../../scale';
import { GUTTER_PT, MM_TO_PT, type DrawableRect } from '../../sheet-layout';
import type { DimLine, DrawingSheet, DrawingView, Point2 } from '../../sheet-model';

// dimension-layout.ts constants at 66d88d695 (pre-806), verbatim.
const DIM_BASE_GAP_PT = 8;
const DIM_TIER_PT = 10;
const DIM_FIGURE_FONT_PT = 5;
const DIM_FIGURE_HEIGHT_PT = DIM_FIGURE_FONT_PT;
const DIM_FIGURE_CHAR_PT = 0.6 * DIM_FIGURE_FONT_PT;
const DIM_FIGURE_GAP_PT = 1.5;
const DIM_SEAT_CLEAR_PT = 0.5;
const PDF_SEAT: SeatSizes = { reach: DIM_TICK_REACH_PT, clear: DIM_SEAT_CLEAR_PT };

/** Sheet-space rectangle (pt, y down), the shape of dimension-layout.ts's PtRect. */
export interface PtRect { x: number; y: number; w: number; h: number }

/** A margin (pt) a view's dimensions need on its left and below it. */
export interface DimMarginsPt806 { leftPt: number; bottomPt: number }

const tierOffsetPt = (tier: number): number => DIM_BASE_GAP_PT + tier * DIM_TIER_PT;

/** dimensionMarginsPt at the pre-806 constants (dimension-layout.ts:55-69 at 66d88d695). */
export function dimensionMarginsPtPre806(dimLines: DimLine[]): DimMarginsPt806 {
  const highest = (axis: DimLine['axis']): number =>
    dimLines.reduce((m, d) => (d.axis === axis ? Math.max(m, d.tier) : m), 0);
  const marginFor = (maxTier: number): number =>
    (maxTier > 0 ? tierOffsetPt(maxTier) + DIM_FIGURE_GAP_PT + DIM_FIGURE_HEIGHT_PT : 0);
  return { leftPt: marginFor(highest('vertical')), bottomPt: marginFor(highest('horizontal')) };
}

/** dimensionOverhangMm (dimension-layout.ts:72-84 at 66d88d695), frozen so this module imports nothing from the
 *  module EBATT-806 changes. */
function dimensionOverhangMmPre806(view: Pick<DrawingView, 'extentsMm' | 'dimLines'>): { topMm: number; rightMm: number } {
  const top = view.extentsMm.y + view.extentsMm.h;
  const right = view.extentsMm.x + view.extentsMm.w;
  let topMm = 0;
  let rightMm = 0;
  for (const d of view.dimLines) {
    if (d.axis === 'vertical') topMm = Math.max(topMm, d.from.y - top, d.to.y - top);
    else rightMm = Math.max(rightMm, d.from.x - right, d.to.x - right);
  }
  return { topMm, rightMm };
}

interface PaperLine { d: DimLine; a: Point2; b: Point2; featureAt: number }

/** paperLines (dimension-layout.ts:86-104 at 66d88d695) with the frozen tier offset, no A2 shift. */
function paperLines(view: DrawingView): PaperLine[] {
  const t = makeViewTransform(view);
  const corner = t({ x: view.extentsMm.x, y: view.extentsMm.y });
  return view.dimLines.map((d): PaperLine => {
    const f = t(d.from);
    const g = t(d.to);
    if (d.axis === 'horizontal') {
      const y = corner.y + tierOffsetPt(d.tier);
      return { d, a: { x: f.x, y }, b: { x: g.x, y }, featureAt: f.y };
    }
    const x = corner.x - tierOffsetPt(d.tier);
    return { d, a: { x, y: f.y }, b: { x, y: g.y }, featureAt: f.x };
  });
}

const placedOf = (l: PaperLine): PlacedDim =>
  ({ axis: l.d.axis, tier: l.d.tier, a: l.a, b: l.b, featureAt: l.featureAt });

/** seatGeometry (dimension-layout.ts:115-134 at 66d88d695). */
function seatGeometry(
  l: PaperLine, text: string, along: number, raised: boolean,
): { figureAt: Point2; figureBox: PtRect } {
  const w = text.length * DIM_FIGURE_CHAR_PT;
  const lift = DIM_FIGURE_GAP_PT + (raised ? DIM_FIGURE_HEIGHT_PT : 0);
  if (l.d.axis === 'horizontal') {
    const base = l.a.y - lift;
    return {
      figureAt: { x: along, y: base },
      figureBox: { x: along - w / 2, y: base - DIM_FIGURE_HEIGHT_PT, w, h: DIM_FIGURE_HEIGHT_PT },
    };
  }
  const base = l.a.x - lift;
  return {
    figureAt: { x: base, y: along },
    figureBox: { x: base - DIM_FIGURE_HEIGHT_PT, y: along - w / 2, w: DIM_FIGURE_HEIGHT_PT, h: w },
  };
}

interface Pre806Dim {
  axis: DimLine['axis'];
  tier: number;
  text: string;
  a: Point2;
  b: Point2;
  figureAt: Point2;
  rotateDeg: 0 | -90;
  figureBox: PtRect;
  seat: SeatKind;
}

/** layoutViewDimensions (dimension-layout.ts:139-156 at 66d88d695): the pre-806 figure boxes and seats. */
function layoutPre806(view: DrawingView): Pre806Dim[] {
  const lines = paperLines(view);
  const term = dimensionTerminators(lines.map(placedOf), PDF_DIM_DRAFTING, false);
  const reqs = lines.map((l): SeatRequest => {
    const text = `${l.d.valueMm}`;
    const h = l.d.axis === 'horizontal';
    return {
      from: h ? l.a.x : l.a.y, to: h ? l.b.x : l.b.y, length: text.length * DIM_FIGURE_CHAR_PT,
      boxAt: (along, raised) => seatGeometry(l, text, along, raised).figureBox,
    };
  });
  const seats = seatFigures(reqs, PDF_SEAT, [...term.ticks, ...term.extensionLines, ...lines].map(segmentBox));
  return lines.map((l, i): Pre806Dim => ({
    axis: l.d.axis, tier: l.d.tier, text: `${l.d.valueMm}`, a: l.a, b: l.b,
    rotateDeg: l.d.axis === 'horizontal' ? 0 : -90, seat: seats[i].kind,
    ...seatGeometry(l, `${l.d.valueMm}`, seats[i].along, seats[i].kind === 'raised'),
  }));
}

/** layoutViewDimensions at the pre-806 constants: the figure boxes and seats of a pre-806 sheet. */
export function pre806Dims(view: DrawingView): Pre806Dim[] {
  return layoutPre806(view);
}

/** paperDimTerminators at the pre-806 constants (tier 10, no A2 shift): ticks and extension lines as drawn. */
export function pre806Terminators(view: DrawingView): DimTerminators {
  return dimensionTerminators(paperLines(view).map(placedOf), PDF_DIM_DRAFTING, false);
}

/** The pre-806 paper geometry, for checking a reverted sheet with the era that drew it (EBATT-806 A5). */
export const PRE806_GEOMETRY = { dims: pre806Dims, terminators: pre806Terminators } as const;

/** The pre-806 figure boxes of a placed view, for the reserve loop. */
export function pre806FigureBoxes(view: DrawingView): PtRect[] {
  return layoutPre806(view).map((d) => d.figureBox);
}

// sheet-layout.ts at 66d88d695 (pre-806; the same drawable EBATT-808 Sprint 3 replaces), frozen as the same
// mm-to-pt arithmetic so a reverted placement stays bit-identical.
const PRE_FRAME_INSET_PT = 10 * MM_TO_PT;
const PRE_VIEW_PAD_PT = 5 * MM_TO_PT;
const PRE_TITLE_STRIP_HEIGHT_PT = 190;
const PRE_A3_WIDTH_PT = 420 * MM_TO_PT;
const PRE_A3_HEIGHT_PT = 297 * MM_TO_PT;
const PRE_SCHEDULE_COLUMN_LEFT_PT = PRE_A3_WIDTH_PT - PRE_FRAME_INSET_PT - 6 - 230;

/** drawableRect(scheduleColumn) frozen at 66d88d695, the pre-806/pre-P05 rect. */
function preP05DrawableRect(scheduled: boolean): DrawableRect {
  const inset = PRE_FRAME_INSET_PT + PRE_VIEW_PAD_PT;
  const right = scheduled ? PRE_SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT : PRE_A3_WIDTH_PT - inset;
  return {
    x: inset,
    y: inset,
    widthPt: right - inset,
    heightPt: PRE_A3_HEIGHT_PT - PRE_FRAME_INSET_PT - PRE_TITLE_STRIP_HEIGHT_PT - PRE_VIEW_PAD_PT - inset,
  };
}

/** Placement passes allowed by EBATT-780's reserve loop (sheet-layout.ts:49 at 66d88d695). */
const FIGURE_RESERVE_MAX_PASSES = 8;
const FIGURE_RESERVE_EPS_PT = 1e-9;

/** placeViews (sheet-layout.ts:90-141 at 66d88d695), verbatim except that it reserves the pre-806 margin and figure
 *  boxes: EBATT-780's top/right reserve only, no A2 left/bottom reserve. Mutates the views. */
export function placeViewsPre806(
  views: DrawingView[], drawable: DrawableRect,
): { anyOverflow: boolean; denominators: number[] } {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPtPre806(v.dimLines);
    const over = dimensionOverhangMmPre806(v);
    const tickPt = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
    let extraTopPt = 0;
    let extraRightPt = 0;
    let pass = 0;
    let fit: ReturnType<typeof fitToSheet>;
    do {
      fit = fitToSheet(
        { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
        {
          widthPt: columnWidthPt - margin.leftPt - extraRightPt,
          heightPt: drawable.heightPt - margin.bottomPt - tickPt - extraTopPt,
        },
        0,
      );
      const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator);
      v.viewport = {
        sheetX: x + margin.leftPt,
        sheetY: drawable.y + tickPt + extraTopPt + pt(over.topMm),
        widthPt: pt(v.extentsMm.w),
        heightPt: pt(v.extentsMm.h),
      };
      v.scaleDenominator = fit.scaleDenominator;
      const boxes = pre806FigureBoxes(v);
      const top = boxes.reduce((m, b) => Math.max(m, drawable.y - b.y), 0);
      const right = boxes.reduce((m, b) => Math.max(m, b.x + b.w - (x + columnWidthPt)), 0);
      if (top <= FIGURE_RESERVE_EPS_PT && right <= FIGURE_RESERVE_EPS_PT) break;
      extraTopPt += Math.max(0, top);
      extraRightPt += Math.max(0, right);
      pass += 1;
    } while (pass < FIGURE_RESERVE_MAX_PASSES);
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = x + margin.leftPt + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

/** sheet-composer.ts's overflow note (unchanged by EBATT-806). */
const OVERFLOW_NOTE = 'One or more views exceed 1:100 at A3 — verify scale or split the sheet.';

/** Every view of a sheet re-placed with placeViewsPre806, the scale notation, sheet scaleDenominator and overflow
 *  note recomputed the way makeDraft decides them (sheet-composer.ts): the drawableRect(true) re-place on
 *  overflow, 'NTS' kept where the sheet has it. EBATT-808 Sprint 3: placed in its own frozen pre-P05 drawable. */
export function revertE806Sheet(sheet: DrawingSheet): DrawingSheet {
  const views = structuredClone(sheet.views);
  const notes = sheet.notes.filter((n) => n !== OVERFLOW_NOTE);
  const rows = (sheet.bom?.length ?? 0) + (sheet.electrical?.length ?? 0) + notes.length + sheet.revisions.length;
  const scheduled = views.length > 0 && rows > 0;
  let placed = placeViewsPre806(views, preP05DrawableRect(scheduled));
  if (views.length > 0 && !scheduled && placed.anyOverflow) placed = placeViewsPre806(views, preP05DrawableRect(true));
  const { anyOverflow, denominators } = placed;
  const uniform = denominators.length > 0 && denominators.every((d) => d === denominators[0]);
  const scaleNotation = sheet.titleBlock.scaleNotation === 'NTS' || denominators.length === 0
    ? 'NTS'
    : uniform ? `1:${denominators[0]} @ A3` : 'As noted';
  if (anyOverflow) notes.push(OVERFLOW_NOTE);
  return { ...sheet, scaleDenominator: denominators[0] ?? 0, views, titleBlock: { ...sheet.titleBlock, scaleNotation }, notes };
}

/** revertE806Sheet applied to each group of a composed set; the set's own type is kept, so the older revert
 *  fixtures can wrap it innermost. */
export function revertE806Set<T extends { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }>(
  set: T,
): T {
  return {
    ...set,
    floor: set.floor.map(revertE806Sheet),
    elevation: set.elevation.map(revertE806Sheet),
    floor3d: set.floor3d.map(revertE806Sheet),
  };
}
