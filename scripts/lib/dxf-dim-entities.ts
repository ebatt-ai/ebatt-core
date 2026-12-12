/**
 * EBATT-752 (DF-4, OD-B): the DIM-layer parser and the two geometric predicates behind
 * scripts/verify-dxf-export-runtime.ts's RA-D and RA-E legs, split out to keep that probe under the
 * 300-line cap. Like the probe it imports nothing from `src/`: it reads the DXF bytes the Worker
 * returned, as a receiving engineer's CAD would.
 *
 * EBATT-760 (DL-4, OD-3): RA-F's predicates, segCrossesBox (any DIM LINE, 45° ticks included) and
 * firstFigureCrossing, plus LIVE_ROOM, the live project's room, which sits here so the probe stays
 * under 300 lines and still imports nothing from `src/`.
 */

export interface DimEntity { type: string; tags: Map<number, string> }
export interface Pt { x: number; y: number }
export interface Seg { a: Pt; b: Pt }
export interface Box { x0: number; x1: number; y0: number; y1: number }

/** LINE and TEXT entities on layer DIM: (code, value) pairs from each group 0; the last value per code wins. */
export function dimEntities(text: string): DimEntity[] {
  const lines = text.split("\n").map((l) => l.trim());
  const all: DimEntity[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (Number(lines[i]) === 0) all.push({ type: lines[i + 1], tags: new Map() });
    else all[all.length - 1]?.tags.set(Number(lines[i]), lines[i + 1]);
  }
  return all.filter((e) => (e.type === "LINE" || e.type === "TEXT") && e.tags.get(8) === "DIM");
}

/** Group `code` of `e` as a number (NaN when absent). */
export const dimNum = (e: DimEntity, code: number): number => Number(e.tags.get(code));
/** A LINE entity's 10/20 → 11/21 segment. */
export const segOf = (e: DimEntity): Seg => ({ a: { x: dimNum(e, 10), y: dimNum(e, 20) }, b: { x: dimNum(e, 11), y: dimNum(e, 21) } });
/** `(x,y)->(x,y)` for a FAIL detail. */
export const fmtSeg = (s: Seg): string => `(${s.a.x},${s.a.y})->(${s.b.x},${s.b.y})`;

const COLLINEAR_EPS = 1e-6;
const OVERLAP_MIN_MM = 1;

/** RA-D: `t`'s endpoints both lie on `s`'s infinite line and the two share more than OVERLAP_MIN_MM of it. */
export function coincident(s: Seg, t: Seg): boolean {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  const len = Math.hypot(dx, dy);
  if (len === 0) return false;
  const off = (p: Pt): number => Math.abs(dx * (p.y - s.a.y) - dy * (p.x - s.a.x)) / len;
  if (off(t.a) >= COLLINEAR_EPS * len || off(t.b) >= COLLINEAR_EPS * len) return false;
  const proj = (p: Pt): number => ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / len;
  const lo = Math.max(0, Math.min(proj(t.a), proj(t.b)));
  const hi = Math.min(len, Math.max(proj(t.a), proj(t.b)));
  return hi - lo > OVERLAP_MIN_MM;
}

const FIGURE_HEIGHT_MM = 150;
const GLYPH_WIDTH_FACTOR = 0.6;
const AXIS_EPS = 1e-6;

/** RA-E: a DIM figure's box, 150 high and chars × 0.6 × 150 wide, centred on its alignment point along the
 *  baseline (11/21, else 10/20); turned 90° (group 50) the glyphs extend toward −x. */
export function figureBox(t: DimEntity): Box {
  const w = (t.tags.get(1) ?? "").length * GLYPH_WIDTH_FACTOR * FIGURE_HEIGHT_MM;
  const x = t.tags.has(11) ? dimNum(t, 11) : dimNum(t, 10);
  const y = t.tags.has(21) ? dimNum(t, 21) : dimNum(t, 20);
  return t.tags.get(50) === "90"
    ? { x0: x - FIGURE_HEIGHT_MM, x1: x, y0: y - w / 2, y1: y + w / 2 }
    : { x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + FIGURE_HEIGHT_MM };
}

/** RA-E: an axis-aligned segment crossing the box's open interior; a diagonal segment (a tick) never counts. */
export function crossesBox(s: Seg, b: Box): boolean {
  if (Math.abs(s.a.x - s.b.x) < AXIS_EPS) {
    const [ya, yb] = [Math.min(s.a.y, s.b.y), Math.max(s.a.y, s.b.y)];
    return b.x0 < s.a.x && s.a.x < b.x1 && Math.max(ya, b.y0) < Math.min(yb, b.y1);
  }
  if (Math.abs(s.a.y - s.b.y) < AXIS_EPS) {
    const [xa, xb] = [Math.min(s.a.x, s.b.x), Math.max(s.a.x, s.b.x)];
    return b.y0 < s.a.y && s.a.y < b.y1 && Math.max(xa, b.x0) < Math.min(xb, b.x1);
  }
  return false;
}

/** RA-F: any segment (axis-aligned or a 45° tick) passing through the box's open interior. Liang–Barsky clip to
 *  the closed box, then the clipped piece's midpoint must lie strictly inside; edge or corner contact is clear. */
export function segCrossesBox(s: Seg, b: Box): boolean {
  const dx = s.b.x - s.a.x;
  const dy = s.b.y - s.a.y;
  let t0 = 0;
  let t1 = 1;
  const sides: [number, number][] = [[-dx, s.a.x - b.x0], [dx, b.x1 - s.a.x], [-dy, s.a.y - b.y0], [dy, b.y1 - s.a.y]];
  for (const [p, q] of sides) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const r = q / p;
    if (p < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return false;
  }
  const tm = (t0 + t1) / 2;
  const x = s.a.x + tm * dx;
  const y = s.a.y + tm * dy;
  return b.x0 < x && x < b.x1 && b.y0 < y && y < b.y1;
}

/** RA-F: the first DIM LINE that crosses a DIM TEXT's figureBox, as a FAIL detail in RA-E's form
 *  (`LINE (x,y)->(x,y) crosses TEXT '100' at (x,y)`); "" when there is none, and a FAIL detail when no TEXT parsed. */
export function firstFigureCrossing(dxf: string): string {
  const ents = dimEntities(dxf);
  const segs = ents.filter((e) => e.type === "LINE").map(segOf);
  const texts = ents.filter((e) => e.type === "TEXT");
  if (texts.length === 0) return "no DIM TEXT parsed";
  for (const t of texts) {
    const s = segs.find((x) => segCrossesBox(x, figureBox(t)));
    if (s) return `LINE ${fmtSeg(s)} crosses TEXT '${t.tags.get(1)}' at (${dimNum(t, 10)},${dimNum(t, 20)})`;
  }
  return "";
}

/** The posted room shape RA-C2 needs (roomSchema mirror, no src imports). */
export interface LiveRoom {
  roomLengthM: number;
  roomWidthM: number;
  cabinets: { rackId: string; role: "battery" | "charger" | "equipment"; xM: number; yM: number; widthM: number; depthM: number }[];
  ports: { id: string; wall: string; offsetM: number; type: string }[];
}

/** EBATT-760: the live project PRJ-27569B's room, a copy of src/lib/drawings/__tests__/fixtures/dl4-live-room.ts
 *  (the probe imports nothing from src/; dxf-dimensions.test.ts pins the two equal). */
export const LIVE_ROOM: LiveRoom = {
  roomLengthM: 5,
  roomWidthM: 4,
  cabinets: [
    { rackId: "C1", role: "battery", xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C2", role: "battery", xM: 3.1, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "C3", role: "battery", xM: 3.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: "EQ1", role: "equipment", xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.5 },
  ],
  ports: [
    { id: "V1", wall: "west", offsetM: 1.938, type: "inlet" },
    { id: "V2", wall: "west", offsetM: 3.207, type: "outlet" },
    { id: "V3", wall: "south", offsetM: 2.061, type: "outlet" },
  ],
};

/** EBATT-BUGFIX-2373: LIVE_ROOM with every cabinet reflected in the input frame (yM' = W − yM − depthM), a copy of
 *  src/lib/drawings/__tests__/fixtures/bf2373-south-wall-rooms.ts LIVE_ROOM_SOUTH_WALL (dxf-dimensions.test.ts pins
 *  the two equal). Drawn north-up it puts the cabinets beside V3 on the south wall, where the pre-#2373 sheet drew
 *  LIVE_ROOM's, so RA-761b/d and RA-2366c keep their displaced-V3 scenario. */
export const LIVE_ROOM_SOUTH_WALL: LiveRoom = {
  ...LIVE_ROOM,
  cabinets: [
    { rackId: "C1", role: "battery", xM: 2.5, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: "C2", role: "battery", xM: 3.1, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: "C3", role: "battery", xM: 3.7, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: "EQ1", role: "equipment", xM: 0.914, yM: 2.586, widthM: 0.6, depthM: 0.5 },
  ],
};
