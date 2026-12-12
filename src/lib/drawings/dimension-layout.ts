// dimension-layout.ts — EBATT-751 (DF-1), EBATT-760 (DL-4, owner ruling OD-3), EBATT-806 (OD-6)
// Paper-space placement of a placed view's dimension lines and figures. Chains stack outward from the
// view's bounding box (extentsMm), never from the DimLine's own coordinate (operator ruling 2026-11-20):
// horizontal tier t sits tierOffsetPt(t) below the extents' bottom edge, vertical tier t the same distance
// left of the left edge. EBATT-760: a seat pass (dimension-seat.ts) keeps a figure that fits centred on its span
// and seats one that does not past its far tick, else its near one, else raised; paperDimTerminators lives here
// on the same paper lines. EBATT-806: the figure font is derived from the ISO 3098-1 2.5 mm capital height, the
// tier spacing from the figure it must hold, and a raised figure on tier t pushes every outer tier of its axis
// out by one figure height (two-pass resolution). The composer reserves the margins; DrawingSheetPDF draws the
// result. Pure: no @react-pdf import, no clock, no random.
import { makeViewTransform, MM_PER_POINT } from './scale';
import type { DimLine, DrawingView, Point2 } from './sheet-model';
import {
  dimensionTerminators, DIM_TICK_REACH_PT, PDF_DIM_DRAFTING, type DimTerminators, type PlacedDim,
} from './dimension-terminators';
import { seatFigures, segmentBox, type SeatKind, type SeatRequest, type SeatSizes } from './dimension-seat';

/** ISO 3098-1 capital height of a drawing figure (mm), the owner's OD-6 ruling (2026-11-23). */
export const DIM_FIGURE_CAPITAL_MM = 2.5;
/** Helvetica's AFM CapHeight as a fraction of the em (Adobe standard-14 Helvetica, 718/1000). */
const HELVETICA_CAP_HEIGHT_EM = 0.718;
/** Figure font size (pt): the capital height in points over the cap-height fraction — 9.869936 pt for 2.5 mm. */
export const DIM_FIGURE_FONT_PT = DIM_FIGURE_CAPITAL_MM / (MM_PER_POINT * HELVETICA_CAP_HEIGHT_EM);
/** Figure box height (pt): the font size, an envelope over Helvetica's digit height. */
export const DIM_FIGURE_HEIGHT_PT = DIM_FIGURE_FONT_PT;
/** Figure box width per character (pt): 0.6 em, above Helvetica's 0.556 em digit advance. */
export const DIM_FIGURE_CHAR_PT = 0.6 * DIM_FIGURE_FONT_PT;
/** Gap (pt) between a dimension line and its figure. */
export const DIM_FIGURE_GAP_PT = 1.5;
/** Clear gap (pt) between a tier's figure and the inner tier's extension-line overshoot. */
export const DIM_TIER_LINE_CLEAR_PT = 0.5;
/** Spacing (pt) between tiers: the figure gap, the figure, the inner tier's extension-line overshoot and a clear
 *  gap — exactly 10 pt at the pre-806 5 pt figure (A1) and 14.869936 pt at 2.5 mm figures. */
export const DIM_TIER_PT =
  DIM_FIGURE_GAP_PT + DIM_FIGURE_HEIGHT_PT + PDF_DIM_DRAFTING.overshoot + DIM_TIER_LINE_CLEAR_PT;
/** Gap (pt) between the view's extents edge and tier 0. Unchanged: the derivation does not need it to grow. */
export const DIM_BASE_GAP_PT = 8;
/** Clear gap (pt) a figure keeps beyond a tick's reach (EBATT-760, OD-3). 0.5 is unchanged by EBATT-806: at
 *  9.8699 pt a two-digit figure is 2 × 0.6 × 9.8699 = 11.84 pt wide plus 2 × (DIM_TICK_REACH_PT 2.475 + 0.5) =
 *  5.95 pt, 17.79 pt, over a 1:10 rack unit's 12.60 pt span, so per-slot figures seat outside until programme item
 *  P06 (OD-5) merges contiguous runs. */
export const DIM_SEAT_CLEAR_PT = 0.5;
const PDF_SEAT: SeatSizes = { reach: DIM_TICK_REACH_PT, clear: DIM_SEAT_CLEAR_PT };

/** Sheet-space rectangle (pt, y down). */
export interface PtRect { x: number; y: number; w: number; h: number }

/** One dimension line and its figure, laid out in sheet points. */
export interface PaperDim {
  axis: DimLine['axis'];
  tier: number;
  text: string;          // `${valueMm}`
  a: Point2;             // line endpoints, sheet pt
  b: Point2;
  figureAt: Point2;      // anchor point of the figure (textAnchor 'middle', baseline)
  rotateDeg: 0 | -90;    // -90: a vertical figure, read from the right
  figureBox: PtRect;
  seat: SeatKind;        // EBATT-760: 'inside' unless the span is too short for the figure (OD-3)
}

/** Paper margin (pt) a view's dimensions need on its left and below it. */
export interface DimMarginsPt { leftPt: number; bottomPt: number }
/** How far (model mm) a view's dimension lines run past its extents' top and right edges. */
export interface DimOverhangMm { topMm: number; rightMm: number }

/** Distance (pt) of tier `tier` from the view's extents edge. */
export function tierOffsetPt(tier: number): number {
  return DIM_BASE_GAP_PT + tier * DIM_TIER_PT;
}

/** Margin (pt) that holds every tier up to `maxTier` plus the outermost figure; 0 when the axis has none. */
function marginFor(maxTier: number): number {
  return maxTier > 0 ? tierOffsetPt(maxTier) + DIM_FIGURE_GAP_PT + DIM_FIGURE_HEIGHT_PT : 0;
}

/** Left margin from the highest vertical tier, bottom margin from the highest horizontal tier. */
export function dimensionMarginsPt(dimLines: DimLine[]): DimMarginsPt {
  const highest = (axis: DimLine['axis']): number =>
    dimLines.reduce((m, d) => (d.axis === axis ? Math.max(m, d.tier) : m), 0);
  return { leftPt: marginFor(highest('vertical')), bottomPt: marginFor(highest('horizontal')) };
}

/** How far the dimension lines run past the extents (model mm): vertical lines above the top, horizontal
 *  lines past the right edge. A producer may tick past its own geometry (the optimal cabinet ticks to
 *  666 mm in a 600 mm front view); the composer reserves this so the lines stay inside the frame. */
export function dimensionOverhangMm(view: Pick<DrawingView, 'extentsMm' | 'dimLines'>): DimOverhangMm {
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

/** One dimension line on paper before its figure is seated; featureAt as dimension-terminators PlacedDim. */
interface PaperLine { d: DimLine; a: Point2; b: Point2; featureAt: number }

/** Per-axis extra offset (pt) added to `tierOffsetPt(tier)`; EBATT-806 A2 grows the outer tiers only. */
export interface TierShift { horizontal: number[]; vertical: number[] }

const shiftAt = (shift: TierShift, axis: DimLine['axis'], tier: number): number => shift[axis][tier] ?? 0;

/** Horizontal tier t at the extents' bottom edge + tierOffsetPt(t), vertical tier t left of the left edge by it.
 *  Throws via makeViewTransform when the view has no viewport. */
function paperLines(view: DrawingView, shift: TierShift): PaperLine[] {
  const t = makeViewTransform(view);
  const corner = t({ x: view.extentsMm.x, y: view.extentsMm.y }); // extents' bottom-left on paper
  return view.dimLines.map((d): PaperLine => {
    const f = t(d.from);
    const g = t(d.to);
    const offset = tierOffsetPt(d.tier) + shiftAt(shift, d.axis, d.tier);
    if (d.axis === 'horizontal') {
      const y = corner.y + offset;
      return { d, a: { x: f.x, y }, b: { x: g.x, y }, featureAt: f.y };
    }
    const x = corner.x - offset;
    return { d, a: { x, y: f.y }, b: { x, y: g.y }, featureAt: f.x };
  });
}

const placedOf = (l: PaperLine): PlacedDim =>
  ({ axis: l.d.axis, tier: l.d.tier, a: l.a, b: l.b, featureAt: l.featureAt });

/** Highest tier of `axis` in `view` (0 when the axis carries none). */
function maxTierOf(view: DrawingView, axis: DimLine['axis']): number {
  return view.dimLines.reduce((m, d) => (d.axis === axis ? Math.max(m, d.tier) : m), 0);
}

/** Zero shift arrays sized to each axis' highest tier, so every tier an A2 shift can reach has an entry. */
function zeroShift(view: DrawingView): TierShift {
  return {
    horizontal: new Array<number>(maxTierOf(view, 'horizontal') + 1).fill(0),
    vertical: new Array<number>(maxTierOf(view, 'vertical') + 1).fill(0),
  };
}

/** One layout pass: lines, their terminators and the seated figures at `shift`. */
function layoutAt(view: DrawingView, shift: TierShift): { lines: PaperLine[]; dims: PaperDim[] } {
  const lines = paperLines(view, shift);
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
  const dims = lines.map((l, i): PaperDim => ({
    axis: l.d.axis, tier: l.d.tier, text: `${l.d.valueMm}`, a: l.a, b: l.b,
    rotateDeg: l.d.axis === 'horizontal' ? 0 : -90, seat: seats[i].kind,
    ...seatGeometry(l, `${l.d.valueMm}`, seats[i].along, seats[i].kind === 'raised'),
  }));
  return { lines, dims };
}

/** Belt-and-braces bound on the A2 passes: each raised (axis, tier) source is applied at most once, so the loop
 *  is bounded by the tier count; hitting this bound returns the last layout and leaves the acceptance tests as the
 *  arbiter. */
const MAX_TIER_SHIFT_PASSES = 4;

/** Lines and figures of a placed view, with EBATT-806 A2's raised-figure tier shift resolved. A raised figure on
 *  tier t sits one figure height further from its line than the tier allows, so every tier > t on that axis moves
 *  out by DIM_FIGURE_HEIGHT_PT (lines, ticks, extension lines and figures together) and the pass re-seats. With no
 *  raised seat the result is the single base pass. Throws via makeViewTransform when the view has no viewport. */
function resolveView(view: DrawingView): { lines: PaperLine[]; dims: PaperDim[] } {
  const shift = zeroShift(view);
  let out = layoutAt(view, shift);
  const applied = new Set<string>();
  for (let pass = 0; pass < MAX_TIER_SHIFT_PASSES; pass += 1) {
    const sources = new Map<string, { axis: DimLine['axis']; tier: number }>();
    for (const d of out.dims) {
      const key = `${d.axis}:${d.tier}`;
      if (d.seat === 'raised' && !applied.has(key)) sources.set(key, { axis: d.axis, tier: d.tier });
    }
    if (sources.size === 0) break;
    for (const [key, source] of sources) {
      applied.add(key);
      const offsets = shift[source.axis];
      for (let tier = source.tier + 1; tier < offsets.length; tier += 1) {
        offsets[tier] += DIM_FIGURE_HEIGHT_PT;
      }
    }
    out = layoutAt(view, shift);
  }
  return out;
}

/** A placed view's PDF terminators (sheet pt) on the lines layoutViewDimensions draws (moved here from
 *  dimension-terminators.ts by EBATT-760 to break the import cycle); throws for an unplaced view. */
export function paperDimTerminators(view: DrawingView): DimTerminators {
  return dimensionTerminators(resolveView(view).lines.map(placedOf), PDF_DIM_DRAFTING, false);
}

/** Figure anchor and box centred at `along`: horizontal figures DIM_FIGURE_GAP_PT above the line, vertical ones
 *  turned -90° that far on its outer side; `raised` adds one figure height away from the line (OD-3). */
function seatGeometry(
  l: PaperLine, text: string, along: number, raised: boolean,
): Pick<PaperDim, 'figureAt' | 'figureBox'> {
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

/** Lines and figures of a composer-placed view, in sheet points; each figure seated by OD-3 (dimension-seat.ts)
 *  and, since EBATT-806, the outer tiers shifted clear of a raised figure. Throws via makeViewTransform when the
 *  view has no viewport. Offsets are measured from extentsMm.y (horizontal) and extentsMm.x (vertical). */
export function layoutViewDimensions(view: DrawingView): PaperDim[] {
  return resolveView(view).dims;
}
