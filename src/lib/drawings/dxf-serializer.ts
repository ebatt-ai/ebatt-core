// dxf-serializer.ts — EBATT-312 Sprints 1–2, EBATT-752, EBATT-760
// Pure R12 (AC1009) ASCII DXF serializer for layer-tagged DrawingViews.
// Dependency-free: no Node builtins, no Date.now()/Math.random() — the same
// view serializes to byte-identical output. R12 has no LWPOLYLINE/HATCH/
// DIMENSION entities, so hatches explode to LINE strokes and dimensions to
// LINE + seated TEXT + extension lines + 45° ticks (EBATT-752, OD-B). A figure
// too long for its span is seated outside it by OD-3 via dimension-seat.ts (EBATT-760).
// EBATT-803 (PRD S4-4): $EXTMIN/$EXTMAX enclose the emitted ENTITIES coordinates (dxf-extents.ts).
// `roomPlanToDxf` is the route's single entry point.
import type { DrawingSymbol, DrawingView, Hatch, Point2, Rect } from './sheet-model';
import { entityBoundsMm } from './dxf-extents';
import { DXF_DIM_DRAFTING, dimensionTerminators, placeDimsMm, type PlacedDim } from './dimension-terminators';
import { seatFigures, segmentBox, type Seat, type SeatBox, type SeatRequest, type SeatSizes } from './dimension-seat';
import { projectRoomPlan, type RoomPlanInputs } from './project-room-plan';
import { ventTriangleMm } from './vent-symbol';

/** R12 layer table rows. Colors: ACI indices. */
export const DXF_LAYERS: ReadonlyArray<{ name: string; color: number; linetype: 'CONTINUOUS' | 'DASHED' }> = [
  { name: 'ROOM', color: 7, linetype: 'CONTINUOUS' },
  { name: 'EQUIPMENT', color: 5, linetype: 'CONTINUOUS' },
  { name: 'CLEARANCE', color: 8, linetype: 'DASHED' },
  { name: 'DIM', color: 1, linetype: 'CONTINUOUS' },
  { name: 'VENT', color: 3, linetype: 'CONTINUOUS' },
];

/** TEXT height for labels (model mm). */
export const DXF_TEXT_HEIGHT_MM = 200;
/** TEXT height for dimension values (model mm). */
export const DXF_DIM_TEXT_HEIGHT_MM = 150;
/** Envelope width per figure character (mm): 0.6 × the 150 mm height, the RA-E figureBox rule
 *  (scripts/lib/dxf-dim-entities.ts). */
export const DXF_DIM_CHAR_MM = 0.6 * DXF_DIM_TEXT_HEIGHT_MM;
/** Clear gap (mm) a DXF figure keeps beyond a tick's reach (EBATT-760): the PDF's 0.5 pt at 30 mm per pt. */
export const DXF_DIM_SEAT_CLEAR_MM = 15;
/** Outward offset per dimension tier, stacked from the view's `extentsMm` edge (EBATT-752; the PDF rule since
 *  EBATT-751). */
export const DXF_DIM_TIER_OFFSET_MM = 300;
/** Datum cross-mark total length (mm), centred on the symbol point. */
export const DATUM_MARK_MM = 400;
/** Vent-port triangle circumradius (mm): owned by vent-symbol.ts (EBATT-750), re-exported here. */
export { VENT_TRIANGLE_RADIUS_MM } from './vent-symbol';

/** DASHED LTYPE pattern (mm): group 40 total, 49 dash, 49 gap (negative = pen up). */
const DASH_TOTAL_MM = 750;
const DASH_ON_MM = 500;
const DASH_OFF_MM = -250;
/** R12 LTYPE alignment code (group 72): 65 = 'A', the only valid value. */
const LTYPE_ALIGN_A = 65;

/** One DXF tag pair: group code line + value line. */
function tag(code: number, value: string | number): string {
  return `${code}\n${typeof value === 'number' ? formatNum(value) : value}`;
}

/** Deterministic number formatting: integers bare, else one decimal. */
function formatNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

/** @internal Closed POLYLINE (flag 70=1): per-vertex layer + SEQEND. */
export function emitClosedPolyline(points: Point2[], layer: string, linetype?: string): string {
  const head = [tag(0, 'POLYLINE'), tag(8, layer), ...(linetype ? [tag(6, linetype)] : []), tag(66, 1), tag(70, 1)];
  const verts = points.map((p) => [tag(0, 'VERTEX'), tag(8, layer), tag(10, p.x), tag(20, p.y)].join('\n'));
  return [...head, ...verts, tag(0, 'SEQEND')].join('\n');
}

/** @internal Open POLYLINE (flag 70=0), optional linetype (group 6). */
export function emitOpenPolyline(points: Point2[], layer: string, linetype?: string): string {
  const head = [tag(0, 'POLYLINE'), tag(8, layer), ...(linetype ? [tag(6, linetype)] : []), tag(66, 1), tag(70, 0)];
  const verts = points.map((p) => [tag(0, 'VERTEX'), tag(8, layer), tag(10, p.x), tag(20, p.y)].join('\n'));
  return [...head, ...verts, tag(0, 'SEQEND')].join('\n');
}

/** @internal Single LINE from→to (z = 0). */
export function emitLine(from: Point2, to: Point2, layer: string, linetype?: string): string {
  const parts = [tag(0, 'LINE'), tag(8, layer), ...(linetype ? [tag(6, linetype)] : [])];
  parts.push(tag(10, from.x), tag(20, from.y), tag(30, 0), tag(11, to.x), tag(21, to.y), tag(31, 0));
  return parts.join('\n');
}

/** @internal TEXT at a point; horizontal justification (group 72) per anchor, and a rotation (group 50, degrees
 *  counter-clockwise) only when non-zero, so labels stay byte-identical —
 *  middle/end carry an alignment point (11/21/31) duplicating the insertion point. */
export function emitText(
  at: Point2, text: string, layer: string, heightMm: number,
  anchor: 'start' | 'middle' | 'end' = 'start', rotationDeg = 0,
): string {
  const parts = [tag(0, 'TEXT'), tag(8, layer), tag(10, at.x), tag(20, at.y), tag(30, 0), tag(40, heightMm), tag(1, text)];
  if (rotationDeg !== 0) parts.push(tag(50, rotationDeg));
  parts.push(tag(72, anchor === 'start' ? 0 : anchor === 'middle' ? 1 : 2));
  if (anchor !== 'start') parts.push(tag(11, at.x), tag(21, at.y), tag(31, 0));
  return parts.join('\n');
}

/** Rect corners in pinned CCW order: (x,y) → (x+w,y) → (x+w,y+h) → (x,y+h). */
function rectCorners(r: Rect): Point2[] {
  return [
    { x: r.x, y: r.y },
    { x: r.x + r.w, y: r.y },
    { x: r.x + r.w, y: r.y + r.h },
    { x: r.x, y: r.y + r.h },
  ];
}

/** @internal Hatch explode (R12 has no HATCH entity): one closed DASHED
 *  boundary POLYLINE + slope-+1 LINE strokes clipped to the region; pattern
 *  `cross` adds the mirrored slope-−1 set. Formula pinned by spec §4.3 — the
 *  Sprint-5 CI probe mirrors it: Δc = spacing·√2, N = max(0, ceil((w+h)/Δc)−1).
 *  Strokes carry no linetype (CONTINUOUS by omission), matching the PDF hatch. */
export function emitHatch(h: Hatch): string {
  const layer = h.layer ?? 'CLEARANCE';
  const { x: x0, y: y0, w, h: hh } = h.region;
  const dc = h.spacingMm * Math.SQRT2;
  const n = Math.max(0, Math.ceil((w + hh) / dc) - 1);
  const parts = [emitClosedPolyline(rectCorners(h.region), layer, 'DASHED')];
  for (let k = 1; k <= n; k++) {
    const c = x0 - y0 - hh + k * dc; // line x − y = c
    const xa = Math.max(x0, y0 + c);
    const xb = Math.min(x0 + w, y0 + hh + c);
    if (xa < xb) parts.push(emitLine({ x: xa, y: xa - c }, { x: xb, y: xb - c }, layer));
  }
  if (h.pattern === 'cross') {
    for (let k = 1; k <= n; k++) {
      const c = x0 + y0 + k * dc; // line x + y = c
      const xa = Math.max(x0, c - y0 - hh);
      const xb = Math.min(x0 + w, c - y0);
      if (xa < xb) parts.push(emitLine({ x: xa, y: c - xa }, { x: xb, y: c - xb }, layer));
    }
  }
  return parts.join('\n');
}

/** Vertical DXF figures read from the right: TEXT group 50 = 90 (counter-clockwise). */
const VERTICAL_FIGURE_DEG = 90;
const DXF_SEAT: SeatSizes = { reach: DXF_DIM_DRAFTING.tick / (2 * Math.SQRT2), clear: DXF_DIM_SEAT_CLEAR_MM };

/** TEXT insertion point (10/20, 'middle') of a figure centred at `along`: horizontal DXF_DIM_DRAFTING.gap above the
 *  line, vertical that far on its −x side; `raised` adds one figure height away from the line (OD-3). */
function figureAnchor(p: PlacedDim, along: number, raised: boolean): Point2 {
  const off = DXF_DIM_DRAFTING.gap + (raised ? DXF_DIM_TEXT_HEIGHT_MM : 0);
  return p.axis === 'horizontal' ? { x: along, y: p.a.y + off } : { x: p.a.x - off, y: along };
}

/** The figure's box (model mm, y up), as scripts/lib/dxf-dim-entities.ts figureBox reads it back. */
function figureBoxMm(p: PlacedDim, text: string, along: number, raised: boolean): SeatBox {
  const at = figureAnchor(p, along, raised);
  const w = text.length * DXF_DIM_CHAR_MM;
  const h = DXF_DIM_TEXT_HEIGHT_MM;
  return p.axis === 'horizontal' ? { x: at.x - w / 2, y: at.y, w, h } : { x: at.x - h, y: at.y - w / 2, w: h, h: w };
}

/** @internal One dimension LINE and its figure, DXF_DIM_DRAFTING.gap off the line: horizontal figures above it
 *  (toward the view), vertical figures turned 90° on its outer (−x) side. The figure sits centred on its span when
 *  it fits, else at its OD-3 seat (`seat`, from seatFigures), clear of the view's DIM lines unless OD-3's raised
 *  fallback is taken (returned even when taken; spec §7 limit 1). */
function emitPlacedDim(p: PlacedDim, valueMm: number, layer: string, seat: Seat): string {
  const at = figureAnchor(p, seat.along, seat.kind === 'raised');
  const text = String(valueMm);
  const figure = p.axis === 'horizontal'
    ? emitText(at, text, layer, DXF_DIM_TEXT_HEIGHT_MM, 'middle')
    : emitText(at, text, layer, DXF_DIM_TEXT_HEIGHT_MM, 'middle', VERTICAL_FIGURE_DEG);
  return [emitLine(p.a, p.b, layer), figure].join('\n');
}

/** @internal A view's dimensions (replaces the per-dimension emitDimLine): per DimLine, in order, one LINE at its
 *  extents-stacked tier plus its figure, seated once by OD-3 against the view's ticks, extension and dimension
 *  lines; then one extension line per (axis, point) and one tick per (axis, point, tier) from
 *  dimensionTerminators. Returns [] for a view without dimensions. */
export function emitDimensions(view: Pick<DrawingView, 'extentsMm' | 'dimLines'>): string[] {
  if (view.dimLines.length === 0) return [];
  const placed = placeDimsMm(view, DXF_DIM_TIER_OFFSET_MM);
  const layerOf = (i: number): string => view.dimLines[i].layer ?? 'DIM';
  const { extensionLines, ticks } = dimensionTerminators(placed, DXF_DIM_DRAFTING, true);
  const reqs = placed.map((p, i): SeatRequest => {
    const text = String(view.dimLines[i].valueMm);
    const h = p.axis === 'horizontal';
    return {
      from: h ? p.a.x : p.a.y, to: h ? p.b.x : p.b.y, length: text.length * DXF_DIM_CHAR_MM,
      boxAt: (along, raised) => figureBoxMm(p, text, along, raised),
    };
  });
  const seats = seatFigures(reqs, DXF_SEAT, [...ticks, ...extensionLines, ...placed].map(segmentBox));
  // Terminators belong to the view's dimension set; projectRoomPlan tags every DimLine 'DIM'.
  const terminatorLayer = layerOf(0);
  return [
    ...placed.map((p, i) => emitPlacedDim(p, view.dimLines[i].valueMm, layerOf(i), seats[i])),
    ...[...extensionLines, ...ticks].map((s) => emitLine(s.a, s.b, terminatorLayer)),
  ];
}

/** @internal Symbol explode: `datum` → two crossing axis-aligned LINEs;
 *  `inlet`/`outlet` → one closed triangle POLYLINE from ventTriangleMm, apex into the room for an
 *  inlet and out of it for an outlet (EBATT-750, OD-A; reverses EBATT-312 D6, apex +y);
 *  `projection-3rd-angle` (or any future kind) → nothing — the DrawingSheetPDF renderView precedent. */
export function emitSymbol(s: DrawingSymbol): string[] {
  const layer = s.layer ?? '0';
  const { x, y } = s.at;
  if (s.kind === 'datum') {
    const r = DATUM_MARK_MM / 2;
    return [
      emitLine({ x: x - r, y }, { x: x + r, y }, layer),
      emitLine({ x, y: y - r }, { x, y: y + r }, layer),
    ];
  }
  if (s.kind === 'inlet' || s.kind === 'outlet') return [emitClosedPolyline(ventTriangleMm(s), layer)];
  return [];
}

/** Serialize a (layer-tagged) DrawingView to R12 ASCII DXF.
 *  Deterministic: the same view yields byte-identical output. */
export function viewToDxf(view: DrawingView): string {
  const e = view.extentsMm;
  // ENTITIES — DrawingView field order, mirroring DrawingSheetPDF renderView:
  // polylines → rects → hatches → dimLines → labels → symbols.
  const entities = [
    ...view.polylines.map((p) =>
      emitOpenPolyline(
        p.points,
        p.layer ?? '0',
        p.style?.dash === 'dashed' || p.style?.dash === 'centre' ? 'DASHED' : undefined
      )
    ),
    ...view.rects.map((r) => emitClosedPolyline(rectCorners(r), r.layer ?? '0')),
    ...view.hatches.map((h) => emitHatch(h)),
    ...emitDimensions(view),
    ...view.labels.map((lb) => emitText(lb.at, lb.text, lb.layer ?? '0', DXF_TEXT_HEIGHT_MM, lb.anchor ?? 'start')),
    ...view.symbols.flatMap((s) => emitSymbol(s)),
  ].join('\n');
  // EBATT-803 (PRD S4-4): the header encloses what is emitted, not the drawing bbox — the dimension chains stack
  // outside `extentsMm` (a 300 mm tier per step, 75 mm overshoot, seated figures), which is how the set-4 DXF's
  // (-150,-150) header cut its entity minimum (-800,-803) off. An empty ENTITIES body keeps the bbox fallback.
  const b = entityBoundsMm(entities) ?? { minX: e.x, minY: e.y, maxX: e.x + e.w, maxY: e.y + e.h };
  const parts = [
    tag(999, 'eBatt.ai floor plan (EBATT-312)'),
    // HEADER — version + model-space extents (mm), computed from the emitted entities.
    tag(0, 'SECTION'), tag(2, 'HEADER'),
    tag(9, '$ACADVER'), tag(1, 'AC1009'),
    tag(9, '$EXTMIN'), tag(10, b.minX), tag(20, b.minY), tag(30, 0),
    tag(9, '$EXTMAX'), tag(10, b.maxX), tag(20, b.maxY), tag(30, 0),
    tag(0, 'ENDSEC'),
    // TABLES — LTYPE (CONTINUOUS, DASHED) then LAYER (the 5 pinned rows).
    tag(0, 'SECTION'), tag(2, 'TABLES'),
    tag(0, 'TABLE'), tag(2, 'LTYPE'), tag(70, 2),
    tag(0, 'LTYPE'), tag(2, 'CONTINUOUS'), tag(70, 0), tag(3, 'Solid line'),
    tag(72, LTYPE_ALIGN_A), tag(73, 0), tag(40, 0),
    tag(0, 'LTYPE'), tag(2, 'DASHED'), tag(70, 0), tag(3, 'Dashed line'),
    tag(72, LTYPE_ALIGN_A), tag(73, 2), tag(40, DASH_TOTAL_MM), tag(49, DASH_ON_MM), tag(49, DASH_OFF_MM),
    tag(0, 'ENDTAB'),
    tag(0, 'TABLE'), tag(2, 'LAYER'), tag(70, DXF_LAYERS.length),
    ...DXF_LAYERS.map((l) => [tag(0, 'LAYER'), tag(2, l.name), tag(70, 0), tag(62, l.color), tag(6, l.linetype)].join('\n')),
    tag(0, 'ENDTAB'),
    tag(0, 'ENDSEC'),
    tag(0, 'SECTION'), tag(2, 'ENTITIES'),
    ...(entities ? [entities] : []),
    tag(0, 'ENDSEC'),
    tag(0, 'EOF'),
  ];
  return parts.join('\n');
}

/** Convenience: projectRoomPlan(input) → viewToDxf. The route's single entry point. */
export function roomPlanToDxf(input: RoomPlanInputs): string {
  return viewToDxf(projectRoomPlan(input).view);
}
