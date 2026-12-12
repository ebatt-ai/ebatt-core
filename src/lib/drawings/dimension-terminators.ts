// dimension-terminators.ts — EBATT-752 (DF-4, owner ruling OD-B)
// Extension lines and 45° oblique ticks for a view's dimensions in ONE output's units: the DXF passes model mm
// (y up), the PDF passes sheet points (y down), so both outputs draw the same drafting from one function.
// One extension line per (axis, measured point) and one tick per (axis, measured point, tier): adjacent spans
// share a tick and the overall span shares its end points, so no entity is drawn twice (AutoCAD OVERKILL).
// Pure: no @react-pdf import, no clock, no random; relative imports only (the §8.A probes import it under tsx).
// paperDimTerminators (the PDF's terminators on its paper lines) lives in dimension-layout.ts since EBATT-760.
import type { DrawingView, Point2 } from './sheet-model';

/** Drafting sizes in one output's units. */
export interface DimDrafting {
  /** Visible gap between the measured feature and the start of its extension line. */
  gap: number;
  /** How far an extension line runs past the outermost dimension line that uses its point. */
  overshoot: number;
  /** Length of a 45° tick, centred on the extension line / dimension line intersection. */
  tick: number;
}

/** PDF sizes (pt). Overshoot 3: the next tier's horizontal figure starts 3.5 pt past a line (10 − 1.5 − 5). */
export const PDF_DIM_DRAFTING: DimDrafting = { gap: 4, overshoot: 3, tick: 7 };
/** DXF sizes (model mm), proportioned to the 150 mm figure and the 300 mm tier. Overshoot 75: the next
 *  tier's figure starts 100 mm past a line (300 − 50 − 150). */
export const DXF_DIM_DRAFTING: DimDrafting = { gap: 50, overshoot: 75, tick: 150 };
/** How far a PDF tick reaches past its centre on each axis (pt): (7 / 2) × cos 45° ≈ 2.475. */
export const DIM_TICK_REACH_PT = PDF_DIM_DRAFTING.tick / (2 * Math.SQRT2);

/** One dimension line placed in an output's coordinates. */
export interface PlacedDim {
  axis: 'horizontal' | 'vertical';
  tier: number;
  a: Point2;
  b: Point2;
  /** Perpendicular coordinate of the measured feature: y for a horizontal dimension, x for a vertical one. */
  featureAt: number;
}

/** A straight stroke in the caller's units. */
export interface Segment { a: Point2; b: Point2 }

/** A view's terminators, each list in first-seen order (DimLine order, `a` before `b`). */
export interface DimTerminators { extensionLines: Segment[]; ticks: Segment[] }

interface MeasuredPoint { axis: PlacedDim['axis']; along: number; featureAt: number; outer: number }

/** Dimension lines in model mm, stacked from the view's extents (operator ruling 2026-11-20): horizontal tier t
 *  at extentsMm.y − t × tierMm, vertical tier t at extentsMm.x − t × tierMm. The DimLine's perpendicular
 *  coordinate (the producer's alongMm) is the measured feature. */
export function placeDimsMm(view: Pick<DrawingView, 'extentsMm' | 'dimLines'>, tierMm: number): PlacedDim[] {
  const e = view.extentsMm;
  return view.dimLines.map((d): PlacedDim => {
    if (d.axis === 'horizontal') {
      const y = e.y - d.tier * tierMm;
      return { axis: d.axis, tier: d.tier, a: { x: d.from.x, y }, b: { x: d.to.x, y }, featureAt: d.from.y };
    }
    const x = e.x - d.tier * tierMm;
    return { axis: d.axis, tier: d.tier, a: { x, y: d.from.y }, b: { x, y: d.to.y }, featureAt: d.from.x };
  });
}

/** A 45° tick of length `tick` centred on `c`. Read from the bottom (horizontal) or from the right (vertical)
 *  every tick runs lower-left to upper-right: direction (1, 1) / (−1, 1) with y up; y down negates y. */
function tickAt(c: Point2, axis: PlacedDim['axis'], tick: number, yUp: boolean): Segment {
  const h = tick / (2 * Math.SQRT2);
  const ux = axis === 'horizontal' ? 1 : -1;
  const uy = yUp ? 1 : -1;
  return { a: { x: c.x - h * ux, y: c.y - h * uy }, b: { x: c.x + h * ux, y: c.y + h * uy } };
}

/** From `gap` off the feature to `overshoot` past the outermost dimension line that uses the point. */
function extensionLine(p: MeasuredPoint, k: DimDrafting): Segment {
  const s = Math.sign(p.outer - p.featureAt);
  const from = p.featureAt + s * k.gap;
  const to = p.outer + s * k.overshoot;
  return p.axis === 'horizontal'
    ? { a: { x: p.along, y: from }, b: { x: p.along, y: to } }
    : { a: { x: from, y: p.along }, b: { x: to, y: p.along } };
}

/** Extension lines and 45° ticks for `dims`. `yUp`: true for model mm (DXF), false for sheet pt (PDF). */
export function dimensionTerminators(dims: PlacedDim[], k: DimDrafting, yUp: boolean): DimTerminators {
  const points = new Map<string, MeasuredPoint>();
  const ticks = new Map<string, Segment>();
  for (const d of dims) {
    for (const end of [d.a, d.b]) {
      const along = d.axis === 'horizontal' ? end.x : end.y;
      const line = d.axis === 'horizontal' ? end.y : end.x;
      const key = `${d.axis}:${along}`;
      const seen = points.get(key);
      if (!seen) points.set(key, { axis: d.axis, along, featureAt: d.featureAt, outer: line });
      else if (Math.abs(line - seen.featureAt) > Math.abs(seen.outer - seen.featureAt)) seen.outer = line;
      const tickKey = `${key}:${d.tier}`;
      if (!ticks.has(tickKey)) ticks.set(tickKey, tickAt(end, d.axis, k.tick, yUp));
    }
  }
  return { extensionLines: [...points.values()].map((p) => extensionLine(p, k)), ticks: [...ticks.values()] };
}
