// EBATT-752 Sprint 1: DXF dimensions on a room with south and west vents (spec §5 cases 8-11). The entity
// parser is local (scripts/verify-dxf-export-runtime.ts runs main() on import); the RA-D / RA-E predicates come
// from scripts/lib/dxf-dim-entities.ts, the probe's own copy, so these cases also cover the probe's legs.
// EBATT-760 Sprint 2 (DL-4, OD-3): the live room's short-span "100" is seated past its near end, and RA-F's
// segCrossesBox / firstFigureCrossing (any DIM LINE, ticks included) and the probe's LIVE_ROOM copy (cases 1-4).
import { describe, it, expect } from 'vitest';
import {
  coincident, crossesBox, dimEntities, dimNum, figureBox as probeFigureBox, firstFigureCrossing,
  LIVE_ROOM as PROBE_LIVE_ROOM, LIVE_ROOM_SOUTH_WALL as PROBE_LIVE_ROOM_SOUTH_WALL, segCrossesBox, segOf,
} from '../../../../scripts/lib/dxf-dim-entities';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { LIVE_ROOM_SOUTH_WALL } from './fixtures/bf2373-south-wall-rooms';
import { roomPlanToDxf, viewToDxf, DXF_DIM_TEXT_HEIGHT_MM } from '../dxf-serializer';
import { projectRoomPlan, type RoomPlanInputs } from '../project-room-plan';
import type { Point2 } from '../sheet-model';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';

/** Copied from scripts/verify-ebatt-751-dim-margins.ts:59-69 (the four-vent 8 × 5 m room). */
const ventRoom: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 'p-s', wall: 'south', offsetM: 4, type: 'outlet' },
    { id: 'p-w', wall: 'west', offsetM: 2.5, type: 'inlet' },
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};

/** Copied from dxf-serializer.test.ts (north and east vents only). */
const serializerRoom: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 },
    { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
  ],
};

const GLYPH_WIDTH_FACTOR = 0.6;
const FIGURE_GAP_MM = 50;

interface Entity { type: string; tags: Map<number, string> }
interface Seg { a: Point2; b: Point2 }
interface Box { x0: number; x1: number; y0: number; y1: number }

/** Every entity in (code, value) order; the last value per code wins. */
function entities(dxf: string): Entity[] {
  const lines = dxf.split('\n').map((l) => l.trim());
  const out: Entity[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]);
    if (code === 0) out.push({ type: lines[i + 1], tags: new Map() });
    else out[out.length - 1]?.tags.set(code, lines[i + 1]);
  }
  return out;
}

const num = (e: Entity, code: number): number => Number(e.tags.get(code));
const onDim = (e: Entity): boolean => e.tags.get(8) === 'DIM';
const lineOf = (e: Entity): Seg => ({ a: { x: num(e, 10), y: num(e, 20) }, b: { x: num(e, 11), y: num(e, 21) } });

/** Closed polyline edges on `layer` (POLYLINE head, VERTEX run, SEQEND). */
function polylineEdges(all: Entity[], layer: string): Seg[] {
  const edges: Seg[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].type !== 'POLYLINE' || all[i].tags.get(8) !== layer) continue;
    const pts: Point2[] = [];
    for (let j = i + 1; all[j].type === 'VERTEX'; j++) pts.push({ x: num(all[j], 10), y: num(all[j], 20) });
    pts.forEach((p, k) => edges.push({ a: p, b: pts[(k + 1) % pts.length] }));
  }
  return edges;
}

/** Figure box: height 150, width chars × 0.6 × 150, centred on the alignment point; rotated 90 → glyphs toward −x. */
function figureBox(e: Entity): Box {
  const w = (e.tags.get(1) ?? '').length * GLYPH_WIDTH_FACTOR * DXF_DIM_TEXT_HEIGHT_MM;
  const x = num(e, 11);
  const y = num(e, 21);
  return e.tags.get(50) === '90'
    ? { x0: x - DXF_DIM_TEXT_HEIGHT_MM, x1: x, y0: y - w / 2, y1: y + w / 2 }
    : { x0: x - w / 2, x1: x + w / 2, y0: y, y1: y + DXF_DIM_TEXT_HEIGHT_MM };
}

const cross = (o: Point2, p: Point2, q: Point2): number => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
const within = (v: number, a: number, b: number): boolean => v >= Math.min(a, b) && v <= Math.max(a, b);

/** Closed segment–segment intersection. */
function segmentsMeet(s: Seg, t: Seg): boolean {
  const d1 = cross(t.a, t.b, s.a), d2 = cross(t.a, t.b, s.b), d3 = cross(s.a, s.b, t.a), d4 = cross(s.a, s.b, t.b);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const on = (p: Point2, q: Seg, d: number): boolean => d === 0 && within(p.x, q.a.x, q.b.x) && within(p.y, q.a.y, q.b.y);
  return on(s.a, t, d1) || on(s.b, t, d2) || on(t.a, s, d3) || on(t.b, s, d4);
}

/** Closed box–segment intersection. */
function boxMeets(b: Box, s: Seg): boolean {
  const inside = (p: Point2): boolean => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1;
  if (inside(s.a) || inside(s.b)) return true;
  const c = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
  return c.some((p, i) => segmentsMeet(s, { a: p, b: c[(i + 1) % 4] }));
}

describe('DXF dimensions on a south/west vent room (EBATT-752)', () => {
  const view = projectRoomPlan(ventRoom).view;
  const all = entities(roomPlanToDxf(ventRoom));
  const dimLines = all.filter((e) => e.type === 'LINE' && onDim(e)).map(lineOf);
  const dimTexts = all.filter((e) => e.type === 'TEXT' && onDim(e));
  const e = view.extentsMm;
  const horizontalDims = dimLines.filter((s) => s.a.y === s.b.y && s.a.y < e.y);
  const verticalDims = dimLines.filter((s) => s.a.x === s.b.x && s.a.x < e.x);

  it('should stack tiers from extentsMm (−75, −150), not the wall (case 8)', () => {
    expect(e).toMatchObject({ x: -75, y: -150 });
    expect(new Set(horizontalDims.map((s) => s.a.y))).toEqual(new Set([-450, -750]));
    expect(new Set(verticalDims.map((s) => s.a.x))).toEqual(new Set([-375, -675]));
    expect(horizontalDims.length + verticalDims.length).toBe(view.dimLines.length);
  });

  it('should keep every dimension line and figure clear of the VENT and CLEARANCE outlines (case 9)', () => {
    const obstacles = [...polylineEdges(all, 'VENT'), ...polylineEdges(all, 'CLEARANCE')];
    expect(polylineEdges(all, 'VENT').length).toBe(4 * 3);
    // Pre-EBATT-780 (revertE780View): one unclipped boundary, 4 edges. EBATT-780: R1 keeps all four arms, 16 edges.
    expect(polylineEdges(entities(viewToDxf(revertE780View(view, ventRoom))), 'CLEARANCE').length).toBe(4);
    expect(polylineEdges(all, 'CLEARANCE').length).toBe(16);
    const boxes = dimTexts.map(figureBox);
    for (const o of obstacles) {
      for (const s of [...horizontalDims, ...verticalDims]) expect(segmentsMeet(s, o)).toBe(false);
      for (const b of boxes) expect(boxMeets(b, o)).toBe(false);
    }
  });

  it('should seat vertical figures turned 90° at line − 50 and horizontal ones unturned at line + 50 (case 11)', () => {
    const dimEntities = all.filter((x) => (x.type === 'LINE' || x.type === 'TEXT') && onDim(x));
    view.dimLines.forEach((d, i) => {
      const line = lineOf(dimEntities[2 * i]);
      const text = dimEntities[2 * i + 1];
      expect(dimEntities[2 * i].type).toBe('LINE');
      expect(text.type).toBe('TEXT');
      expect(text.tags.get(1)).toBe(String(d.valueMm));
      if (d.axis === 'vertical') {
        expect(text.tags.get(50)).toBe('90');
        expect(num(text, 10)).toBe(line.a.x - FIGURE_GAP_MM);
      } else {
        expect(text.tags.has(50)).toBe(false);
        expect(num(text, 20)).toBe(line.a.y + FIGURE_GAP_MM);
      }
    });
  });
});

describe('DIM LINE coincidence (RA-D predicate, case 10)', () => {
  it.each([
    ['the south/west vent room', ventRoom],
    ['the dxf-serializer fixture', serializerRoom],
  ])('should emit no coincident or collinear-overlapping DIM LINEs on %s', (_name, room) => {
    const lines = entities(roomPlanToDxf(room)).filter((x) => x.type === 'LINE' && onDim(x)).map(lineOf);
    expect(lines.length).toBeGreaterThan(0);
    const pairs: string[] = [];
    lines.forEach((s, i) => lines.slice(i + 1).forEach((t) => {
      if (coincident(s, t)) pairs.push(JSON.stringify([s, t]));
    }));
    expect(pairs).toEqual([]);
  });

  it('should detect a duplicated LINE (the predicate can fail)', () => {
    const s: Seg = { a: { x: 0, y: -300 }, b: { x: 1000, y: -300 } };
    expect(coincident(s, { a: { x: 500, y: -300 }, b: { x: 2000, y: -300 } })).toBe(true);
    expect(coincident(s, { a: { x: 1000, y: -300 }, b: { x: 2000, y: -300 } })).toBe(false);
  });
});

describe('the probe RA-E predicates on the probe room (legs 0250/0260)', () => {
  const ents = dimEntities(roomPlanToDxf(serializerRoom));
  const segs = ents.filter((x) => x.type === 'LINE').map(segOf);
  const texts = ents.filter((x) => x.type === 'TEXT');

  it('should turn every figure left of the room and no other', () => {
    expect(texts).toHaveLength(8);
    for (const t of texts) expect(dimNum(t, 10) < 0 ? t.tags.get(50) === '90' : !t.tags.has(50)).toBe(true);
  });

  it('should find no axis-aligned DIM LINE crossing a figure', () => {
    expect(segs).toHaveLength(28);
    for (const t of texts) expect(segs.some((x) => crossesBox(x, probeFigureBox(t)))).toBe(false);
  });

  it('should flag the pre-EBATT-752 centred vertical figure crossed by its own line (the predicate can fail)', () => {
    const old = dimEntities('0\nLINE\n8\nDIM\n10\n-300\n20\n0\n30\n0\n11\n-300\n21\n1000\n31\n0\n'
      + '0\nTEXT\n8\nDIM\n10\n-300\n20\n500\n30\n0\n40\n150\n1\n1000\n72\n1\n11\n-300\n21\n500\n31\n0\n0\nEOF');
    expect(old.map((x) => x.type)).toEqual(['LINE', 'TEXT']);
    expect(old[1].tags.has(50)).toBe(false);
    expect(crossesBox(segOf(old[0]), probeFigureBox(old[1]))).toBe(true);
  });
});

describe('DXF figures on the live project room (EBATT-760, OD-3)', () => {
  const dxf = roomPlanToDxf(LIVE_ROOM);
  const dims = entities(dxf).filter((x) => (x.type === 'LINE' || x.type === 'TEXT') && onDim(x));
  const view = projectRoomPlan(LIVE_ROOM).view;

  it('should leave no DIM LINE, ticks included, crossing a DIM figure (case 1)', () => {
    expect(firstFigureCrossing(dxf)).toBe('');
  });

  it('should seat the "100" turned 90° past its near end and centre every other figure on its span (case 2)', () => {
    let seated = 0;
    view.dimLines.forEach((d, i) => {
      const line = lineOf(dims[2 * i]);
      const text = dims[2 * i + 1];
      expect(text.tags.get(1)).toBe(String(d.valueMm));
      if (d.axis === 'vertical' && d.valueMm === 100) {
        seated += 1;
        expect(text.tags.get(50)).toBe('90');
        expect(num(text, 11)).toBe(-500);
        // EBATT-BUGFIX-2373: drawn north-up, the 100 mm span is the top one (3900–4000), so its figure is seated past
        // its far end, above the wall, and its box clears that tick's 53.03 mm reach.
        expect(num(text, 21)).toBeCloseTo(4203.0, 1);
        expect(probeFigureBox(text).y0).toBeGreaterThan(4053.03);
      } else if (d.axis === 'vertical') {
        expect(num(text, 21)).toBe((line.a.y + line.b.y) / 2);
      } else {
        expect(num(text, 11)).toBe((line.a.x + line.b.x) / 2);
      }
    });
    expect(seated).toBe(1);
  });

  it('should keep the probe copy of LIVE_ROOM equal to the src fixture (case 4)', () => {
    expect(PROBE_LIVE_ROOM).toEqual(LIVE_ROOM);
    // EBATT-BUGFIX-2373: the probes' reflected live room (RA-761b/d, RA-2366c) is the src scenario fixture.
    expect(PROBE_LIVE_ROOM_SOUTH_WALL).toEqual(LIVE_ROOM_SOUTH_WALL);
  });
});

describe('segCrossesBox, the RA-F predicate (case 3)', () => {
  const box = { x0: 0, x1: 10, y0: 0, y1: 10 };
  const seg = (ax: number, ay: number, bx: number, by: number): Seg => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } });

  it('should flag a 45° segment through the interior and clear one meeting only a corner', () => {
    expect(segCrossesBox(seg(-5, -5, 15, 15), box)).toBe(true);
    expect(segCrossesBox(seg(10, 10, 15, 15), box)).toBe(false);
  });

  it('should clear a segment lying on an edge and flag axis-aligned segments through the interior', () => {
    expect(segCrossesBox(seg(-5, 0, 15, 0), box)).toBe(false);
    expect(segCrossesBox(seg(-5, 5, 15, 5), box)).toBe(true);
    expect(segCrossesBox(seg(5, -5, 5, 15), box)).toBe(true);
  });

  it('should agree with crossesBox on every axis-aligned DIM LINE and figure of the vent room', () => {
    const ents = dimEntities(roomPlanToDxf(ventRoom));
    const segs = ents.filter((x) => x.type === 'LINE').map(segOf).filter((x) => x.a.x === x.b.x || x.a.y === x.b.y);
    const texts = ents.filter((x) => x.type === 'TEXT');
    expect(segs.length).toBeGreaterThan(0);
    expect(texts.length).toBeGreaterThan(0);
    for (const t of texts) {
      for (const x of segs) expect(segCrossesBox(x, probeFigureBox(t))).toBe(crossesBox(x, probeFigureBox(t)));
    }
  });
});
