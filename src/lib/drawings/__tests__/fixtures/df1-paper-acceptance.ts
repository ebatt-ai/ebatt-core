// df1-paper-acceptance.ts — EBATT-751 (DF-1) Sprint 2
// Paper-space acceptance geometry shared by dimension-layout.test.ts and the Sprint 3 §8.A probe
// (scripts/verify-ebatt-751-dim-margins.ts). Relative imports only: the probe imports this file under tsx.
// EBATT-752 (DF-4) adds the extension-line and 45° tick boxes from paperDimTerminators to sheetViolations.
// EBATT-753 adds the 5 mm view pad (sheetZonesPt.padded) to sheetViolations.
import { layoutViewDimensions, paperDimTerminators, type PaperDim, type PtRect } from '../../dimension-layout';
import type { DimTerminators, Segment } from '../../dimension-terminators';
import { makeViewTransform } from '../../scale';
import {
  A3_HEIGHT_PT, A3_WIDTH_PT, FRAME_INSET_PT, GUTTER_PT, SCHEDULE_COLUMN_HEIGHT_PT, SCHEDULE_COLUMN_LEFT_PT,
  SCHEDULE_COLUMN_TOP_PT, SCHEDULE_COLUMN_WIDTH_PT, TITLE_BLOCK_HEIGHT_PT, TITLE_BLOCK_TOP_PT,
  VIEW_PAD_PT,
} from '../../sheet-layout';
import { ventTriangleMm } from '../../vent-symbol';
import type { DrawingSheet, DrawingView, Point2 } from '../../sheet-model';

/** Renderer sizes (DrawingSheetPDF svgText): labels 6 pt, datum '+' 7 pt; 0.6 em per character, 0.25 em descent. */
const LABEL_PT = 6;
const DATUM_PT = 7;
const EM_W = 0.6;
const DESCENT = 0.25;

export interface Obstacle { what: string; box: PtRect }

/** The paper geometry a sheet is judged in: live by default, pre-806 for a reverted sheet (EBATT-806 A5). */
export interface PaperGeometry {
  dims(view: DrawingView): PaperDim[];
  terminators(view: DrawingView): DimTerminators;
}
const LIVE_GEOMETRY: PaperGeometry = { dims: layoutViewDimensions, terminators: paperDimTerminators };

const boxOf = (pts: Point2[]): PtRect => {
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
};
const textBox = (at: Point2, text: string, anchor: 'start' | 'middle' | 'end', size: number): PtRect => {
  const w = text.length * EM_W * size;
  const x = anchor === 'start' ? at.x : anchor === 'end' ? at.x - w : at.x - w / 2;
  return { x, y: at.y - size, w, h: size * (1 + DESCENT) };
};
/** Closed overlap: touching counts, so a line lying ON an edge is caught as collinear. */
export const touches = (a: PtRect, b: PtRect): boolean =>
  a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
/** Open overlap: shared edges allowed. */
export const overlaps = (a: PtRect, b: PtRect): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const lineBox = (d: PaperDim): PtRect => boxOf([d.a, d.b]);
/** Containment slack (pt). A view placed for its margin or overhang puts its outermost line or figure exactly
 *  on the frame line, which floating point can miss by an ulp (EBATT-751 Sprint 3, plan F11). */
const INSIDE_EPS_PT = 1e-9;
/** Pad containment slack (pt): a view's outermost figure or top tick lies exactly on the padded rect's edge
 *  (EBATT-753, plan P05 "less 1e-6"). */
const PAD_EPS_PT = 1e-6;
/** Closed containment: `inner` holds `box` entirely (shared edges allowed, to `eps`). */
const inside = (box: PtRect, inner: PtRect, eps = INSIDE_EPS_PT): boolean =>
  box.x >= inner.x - eps && box.y >= inner.y - eps
  && box.x + box.w <= inner.x + inner.w + eps && box.y + box.h <= inner.y + inner.h + eps;
const dimName = (d: PaperDim): string => `dim ${d.axis} t${d.tier} "${d.text}"`;
const segBox = (s: Segment): PtRect => boxOf([s.a, s.b]);
/** A tick is centred on a PaperDim end point (dimension-terminators tickAt); match tolerance (pt). */
const TICK_AT_END_EPS_PT = 1e-9;
const near = (p: Point2, q: Point2): boolean =>
  Math.abs(p.x - q.x) < TICK_AT_END_EPS_PT && Math.abs(p.y - q.y) < TICK_AT_END_EPS_PT;

interface PaperTick { what: string; dim: PaperDim | undefined; box: PtRect }

/** Every tick of a placed view with the PaperDim whose end point is its midpoint. On paper (y down) a
 *  horizontal dimension's tick runs a.x < b.x and a vertical one's a.x > b.x, which gives the axis. */
function paperTicks(view: DrawingView, dims: PaperDim[], geom: PaperGeometry = LIVE_GEOMETRY): PaperTick[] {
  return geom.terminators(view).ticks.map((s, i): PaperTick => {
    const axis: PaperDim['axis'] = s.a.x < s.b.x ? 'horizontal' : 'vertical';
    const mid = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const dim = dims.find((d) => d.axis === axis && (near(mid, d.a) || near(mid, d.b)));
    return { what: `tick[${i}] (${axis}, t${dim?.tier ?? '?'})`, dim, box: segBox(s) };
  });
}

/** Ticks vs the view's primitives (closed); every tick and every extension line vs every figure, the own tier
 *  included (open, EBATT-760: OD-3 seats a short span's figure clear of its own terminators). Extension lines are
 *  still not checked against the primitives: they legitimately cross the vent overhang zone. `dims` defaults to
 *  the layout; a negative control passes a figure forced back to its centred box (EBATT-760 case 13). */
export function terminatorViolations(
  view: DrawingView, dims: PaperDim[] = LIVE_GEOMETRY.dims(view), geom: PaperGeometry = LIVE_GEOMETRY,
): string[] {
  const obs = obstaclesPt(view);
  const out: string[] = [];
  for (const k of paperTicks(view, dims, geom)) {
    if (!k.dim) {
      out.push(`${k.what} is not centred on a dimension line end`);
      continue;
    }
    for (const o of obs) if (touches(k.box, o.box)) out.push(`${k.what} touches ${o.what}`);
    for (const d of dims) if (overlaps(k.box, d.figureBox)) out.push(`${k.what} overlaps ${dimName(d)} figure`);
  }
  geom.terminators(view).extensionLines.forEach((s, i) => {
    for (const d of dims) if (overlaps(segBox(s), d.figureBox)) out.push(`ext[${i}] overlaps ${dimName(d)} figure`);
  });
  return out;
}

/** Every non-dimension primitive of a placed view as a sheet-space box. */
export function obstaclesPt(view: DrawingView): Obstacle[] {
  const t = makeViewTransform(view);
  const out: Obstacle[] = [];
  view.rects.forEach((r, i) => {
    out.push({ what: `rect[${i}]`, box: boxOf([t({ x: r.x, y: r.y }), t({ x: r.x + r.w, y: r.y + r.h })]) });
  });
  view.hatches.forEach((hc, i) => {
    const r = hc.region;
    out.push({ what: `hatch[${i}]`, box: boxOf([t({ x: r.x, y: r.y }), t({ x: r.x + r.w, y: r.y + r.h })]) });
  });
  view.polylines.forEach((pl, i) => {
    if (pl.points.length >= 2) out.push({ what: `polyline[${i}]`, box: boxOf(pl.points.map(t)) });
  });
  for (const lb of view.labels) {
    out.push({ what: `label "${lb.text}"`, box: textBox(t(lb.at), lb.text, lb.anchor ?? 'start', LABEL_PT) });
  }
  for (const s of view.symbols) {
    if (s.kind === 'projection-3rd-angle') continue; // the renderer draws it once as the fixed corner mark
    if (s.kind === 'inlet' || s.kind === 'outlet') {
      out.push({ what: `vent ${s.kind} triangle at (${s.at.x}, ${s.at.y})`, box: boxOf(ventTriangleMm(s).map(t)) });
    } else {
      out.push({ what: 'datum', box: textBox(t(s.at), '+', 'middle', DATUM_PT) });
    }
  }
  return out;
}

/** Per axis: every tier-(t+1) line strictly further from the extents edge than every tier-t line. */
function tierOrderViolations(dims: PaperDim[]): string[] {
  const out: string[] = [];
  for (const p of dims) {
    for (const q of dims) {
      if (q.axis !== p.axis || q.tier !== p.tier + 1) continue;
      const further = p.axis === 'horizontal' ? q.a.y > p.a.y : q.a.x < p.a.x;
      if (!further) out.push(`${dimName(q)} not further out than ${dimName(p)}`);
    }
  }
  return out;
}

/** Dimension lines/figures vs every other primitive, figure vs figure, line vs other figures, tier order. */
export function viewDimViolations(view: DrawingView, geom: PaperGeometry = LIVE_GEOMETRY): string[] {
  const dims = geom.dims(view);
  const obs = obstaclesPt(view);
  const lineHits: string[] = [];
  const figureHits: string[] = [];
  const lineFigure: string[] = [];
  const figureFigure: string[] = [];
  dims.forEach((d, i) => {
    for (const o of obs) {
      if (touches(lineBox(d), o.box)) lineHits.push(`${dimName(d)} line touches ${o.what}`);
      if (touches(d.figureBox, o.box)) figureHits.push(`${dimName(d)} figure touches ${o.what}`);
    }
    dims.forEach((e, j) => {
      if (j !== i && touches(lineBox(d), e.figureBox)) lineFigure.push(`${dimName(d)} line touches ${dimName(e)} figure`);
      if (j > i && overlaps(d.figureBox, e.figureBox)) figureFigure.push(`${dimName(d)} figure overlaps ${dimName(e)} figure`);
    });
  });
  return [...lineHits, ...figureHits, ...lineFigure, ...figureFigure, ...tierOrderViolations(dims)];
}

/** Frame interior, the title block at the column's foot, the schedules column above it (on every sheet) and the
 *  padded rect every view box must stay in (EBATT-753): VIEW_PAD_PT inside the frame line on every side; beside the
 *  column, one gutter left of it. In pt. Derived from the layout constants, never from drawableRect.
 *  EBATT-808 Sprint 3: the strip is gone and the column is on every sheet. Sprint 4: views get the full height, so
 *  the padded rect runs to the frame's bottom pad. */
export function sheetZonesPt(_sheet: DrawingSheet): { inner: PtRect; titleBlock: PtRect; column: PtRect; padded: PtRect } {
  const inner = { x: FRAME_INSET_PT, y: FRAME_INSET_PT, w: A3_WIDTH_PT - 2 * FRAME_INSET_PT, h: A3_HEIGHT_PT - 2 * FRAME_INSET_PT };
  const titleBlock = { x: SCHEDULE_COLUMN_LEFT_PT, y: TITLE_BLOCK_TOP_PT, w: SCHEDULE_COLUMN_WIDTH_PT, h: TITLE_BLOCK_HEIGHT_PT };
  const column = { x: SCHEDULE_COLUMN_LEFT_PT, y: SCHEDULE_COLUMN_TOP_PT, w: SCHEDULE_COLUMN_WIDTH_PT, h: SCHEDULE_COLUMN_HEIGHT_PT };
  const padEdge = FRAME_INSET_PT + VIEW_PAD_PT;
  const right = SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT;
  // EBATT-808 Sprint 4: the strip is gone and views get the full height, so the padded rect runs to the frame's
  // bottom pad.
  const bottom = A3_HEIGHT_PT - FRAME_INSET_PT - VIEW_PAD_PT; // 799.3701
  const padded = { x: padEdge, y: padEdge, w: right - padEdge, h: bottom - padEdge }; // h 756.8504
  return { inner, titleBlock, column, padded };
}

/** Every box of every view (primitives, dimension lines, figures, extension lines, ticks) inside the frame
 *  and the view pad and clear of the title block and the column, plus viewDimViolations and terminatorViolations for
 *  each view. Empty array = acceptance holds. */
export function sheetViolations(sheet: DrawingSheet, geom: PaperGeometry = LIVE_GEOMETRY): string[] {
  const { inner, titleBlock, column, padded } = sheetZonesPt(sheet);
  const out: string[] = [];
  for (const view of sheet.views) {
    const dims = geom.dims(view);
    const boxes: Obstacle[] = [
      ...obstaclesPt(view),
      ...dims.flatMap((d) => [
        { what: `${dimName(d)} line`, box: lineBox(d) },
        { what: `${dimName(d)} figure`, box: d.figureBox },
      ]),
      ...geom.terminators(view).extensionLines.map((s, i) => ({ what: `ext[${i}]`, box: segBox(s) })),
      ...paperTicks(view, dims, geom).map((k) => ({ what: k.what, box: k.box })),
    ];
    for (const b of boxes) {
      if (!inside(b.box, inner)) out.push(`${view.id}: ${b.what} outside the frame`);
      if (overlaps(b.box, titleBlock)) out.push(`${view.id}: ${b.what} overlaps the title block`);
      if (overlaps(b.box, column)) out.push(`${view.id}: ${b.what} overlaps the schedules column`);
      if (!inside(b.box, padded, PAD_EPS_PT)) out.push(`${view.id}: ${b.what} inside the view pad`);
    }
    out.push(...viewDimViolations(view, geom).map((v) => `${view.id}: ${v}`));
    out.push(...terminatorViolations(view, dims, geom).map((v) => `${view.id}: ${v}`));
  }
  return out;
}
