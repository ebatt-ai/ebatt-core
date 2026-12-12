// EBATT-803 (PRD S4-4): the DXF header encloses every emitted entity. The parser below is local (the probe
// modules run main() on import), so the header and the entity coordinates are read independently of
// entityBoundsMm — the same small (code, value) reader dxf-dimensions.test.ts uses.
import { describe, it, expect } from 'vitest';
import { entityBoundsMm } from '../dxf-extents';
import {
  DXF_DIM_TIER_OFFSET_MM, DXF_TEXT_HEIGHT_MM, emitClosedPolyline, emitDimensions, emitHatch, emitOpenPolyline,
  emitSymbol, emitText, roomPlanToDxf, viewToDxf,
} from '../dxf-serializer';
import { projectRoomPlan, type RoomPlanInputs } from '../project-room-plan';
import type { DrawingView, Point2, Rect } from '../sheet-model';
import { PRJ_27569B_SET4_ROOM } from './fixtures/prj-27569b-set4-room';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { eightByFourSouthWall, LIVE_ROOM_SOUTH_WALL } from './fixtures/bf2373-south-wall-rooms';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';
import { revertE800View } from './fixtures/e800-door-revert';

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

/** Copied from scripts/verify-ebatt-751-dim-margins.ts (the four-vent 8 × 5 m room). */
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

interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

const linesOf = (dxf: string): string[] => dxf.split('\n').map((l) => l.trim());

/** The HEADER's $EXTMIN/$EXTMAX 10/20 pair, read independently of the serializer. */
function headerBounds(dxf: string): Bounds {
  const lines = linesOf(dxf);
  const pair = (name: string): Point2 => {
    const i = lines.findIndex((l, k) => l === '9' && lines[k + 1] === name);
    const tags = new Map<string, string>();
    for (let j = i + 2; j + 1 < lines.length && lines[j] !== '9' && lines[j] !== '0'; j += 2) tags.set(lines[j], lines[j + 1]);
    return { x: Number(tags.get('10')), y: Number(tags.get('20')) };
  };
  const lo = pair('$EXTMIN');
  const hi = pair('$EXTMAX');
  return { minX: lo.x, minY: lo.y, maxX: hi.x, maxY: hi.y };
}

/** Every group 10/11 (x) and 20/21 (y) value inside the ENTITIES section. */
function entityCoords(dxf: string): { xs: number[]; ys: number[] } {
  const lines = linesOf(dxf);
  const xs: number[] = [];
  const ys: number[] = [];
  let inside = false;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const [code, value] = [lines[i], lines[i + 1]];
    if (code === '0' && value === 'SECTION' && lines[i + 2] === '2' && lines[i + 3] === 'ENTITIES') { inside = true; continue; }
    if (inside && code === '0' && value === 'ENDSEC') break;
    if (!inside) continue;
    if (code === '10' || code === '11') xs.push(Number(value));
    else if (code === '20' || code === '21') ys.push(Number(value));
  }
  return { xs, ys };
}

/** Enclosure on every side and tightness: each header bound is within 1 mm of the entity extreme. */
function expectEnclosesAndTight(dxf: string): void {
  const header = headerBounds(dxf);
  const { xs, ys } = entityCoords(dxf);
  expect(xs.length).toBeGreaterThan(0);
  expect(ys.length).toBeGreaterThan(0);
  expect(header.minX).toBeLessThanOrEqual(Math.min(...xs));
  expect(header.minY).toBeLessThanOrEqual(Math.min(...ys));
  expect(header.maxX).toBeGreaterThanOrEqual(Math.max(...xs));
  expect(header.maxY).toBeGreaterThanOrEqual(Math.max(...ys));
  expect(Math.abs(header.minX - Math.min(...xs))).toBeLessThanOrEqual(1);
  expect(Math.abs(header.minY - Math.min(...ys))).toBeLessThanOrEqual(1);
  expect(Math.abs(header.maxX - Math.max(...xs))).toBeLessThanOrEqual(1);
  expect(Math.abs(header.maxY - Math.max(...ys))).toBeLessThanOrEqual(1);
}

/** rectCorners (not exported) in the pinned CCW order. */
const rectCorners = (r: Rect): Point2[] => [
  { x: r.x, y: r.y }, { x: r.x + r.w, y: r.y }, { x: r.x + r.w, y: r.y + r.h }, { x: r.x, y: r.y + r.h },
];

const viewWith = (over: Partial<DrawingView>): DrawingView => ({
  id: 'hand', extentsMm: { x: 0, y: 0, w: 1000, h: 500 },
  polylines: [], rects: [], hatches: [], dimLines: [], labels: [], symbols: [], ...over,
});

describe('entityBoundsMm', () => {
  it('should read groups 10/11 and 20/21 from a hand-built LINE body and return null for an empty body', () => {
    const line = '0\nLINE\n8\n0\n10\n-10\n20\n-5\n30\n0\n11\n7\n21\n3\n31\n0';
    expect(entityBoundsMm(line)).toEqual({ minX: -10, minY: -5, maxX: 7, maxY: 3 });
    expect(entityBoundsMm('')).toBeNull();
  });

  it('should ignore 30/31/40/50 and skip a non-numeric value instead of emitting NaN', () => {
    const text = '0\nTEXT\n8\n0\n10\n25\n20\n-3\n30\n0\n40\n150\n50\n90\n11\n25\n21\n-3\n31\n0';
    expect(entityBoundsMm(text)).toEqual({ minX: 25, minY: -3, maxX: 25, maxY: -3 });
    const junk = '0\nLINE\n10\nnot-a-number\n20\n4\n11\n8\n21\n9';
    expect(entityBoundsMm(junk)).toEqual({ minX: 8, minY: 4, maxX: 8, maxY: 9 });
  });
});

describe('viewToDxf header from the emitted entities', () => {
  it('should write $EXTMIN/$EXTMAX equal to the parsed coordinate bounds of a hand-built view', () => {
    const dxf = viewToDxf(viewWith({
      polylines: [{ points: [{ x: -10, y: -5 }, { x: 7, y: 3 }], layer: '0' }],
      labels: [{ at: { x: 2, y: 40 }, text: 'A', anchor: 'middle', layer: '0' }],
    }));
    expect(headerBounds(dxf)).toEqual({ minX: -10, minY: -5, maxX: 7, maxY: 40 });
    expectEnclosesAndTight(dxf);
  });

  it('should keep the extentsMm fallback for a view that emits no coordinate pair', () => {
    const dxf = viewToDxf(viewWith({ extentsMm: { x: 1, y: 2, w: 30, h: 40 } }));
    expect(headerBounds(dxf)).toEqual({ minX: 1, minY: 2, maxX: 31, maxY: 42 });
  });
});

describe('the header encloses and is tight to every fixture view', () => {
  const cases: Array<[string, string]> = [
    ['serializerRoom', roomPlanToDxf(serializerRoom)],
    ['ventRoom', roomPlanToDxf(ventRoom)],
    ['LIVE_ROOM', roomPlanToDxf(LIVE_ROOM)],
    ['LIVE_ROOM_SOUTH_WALL', roomPlanToDxf(LIVE_ROOM_SOUTH_WALL)],
    ['eightByFourSouthWall(0.8)', roomPlanToDxf(eightByFourSouthWall(0.8))],
    ['PRJ_27569B_SET4_ROOM', roomPlanToDxf(PRJ_27569B_SET4_ROOM)],
    ['empty room', roomPlanToDxf({ roomLengthM: 4, roomWidthM: 3, cabinets: [], ports: [] })],
    ['revertE780View(LIVE_ROOM)', viewToDxf(revertE780View(projectRoomPlan(LIVE_ROOM).view, LIVE_ROOM))],
    ['revertE800View(PRJ_27569B_SET4_ROOM)', viewToDxf(revertE800View(projectRoomPlan(PRJ_27569B_SET4_ROOM).view, PRJ_27569B_SET4_ROOM))],
  ];

  it.each(cases)('%s', (_name, dxf) => {
    expectEnclosesAndTight(dxf);
  });
});

describe('the reproduction room (PRD S4-4)', () => {
  const view = projectRoomPlan(PRJ_27569B_SET4_ROOM).view;
  const dxf = roomPlanToDxf(PRJ_27569B_SET4_ROOM);
  const header = headerBounds(dxf);
  const { xs, ys } = entityCoords(dxf);

  it('should put the dimension stack inside the header, more than one tier outside extentsMm', () => {
    expect(header.minX).toBeLessThanOrEqual(view.extentsMm.x - DXF_DIM_TIER_OFFSET_MM);
    expect(header.minY).toBeLessThanOrEqual(view.extentsMm.y - DXF_DIM_TIER_OFFSET_MM);
    expect(header.maxX).toBeGreaterThanOrEqual(view.extentsMm.x + view.extentsMm.w);
    expect(header.maxY).toBeGreaterThanOrEqual(view.extentsMm.y + view.extentsMm.h);
  });

  it('should fail the old extentsMm header against the same emitted coordinates (negative control)', () => {
    expect(view.extentsMm.x).toBeGreaterThan(Math.min(...xs));
    expect(view.extentsMm.y).toBeGreaterThan(Math.min(...ys));
  });
});

describe('the fix changes only the header', () => {
  const view = projectRoomPlan(PRJ_27569B_SET4_ROOM).view;
  const dxf = roomPlanToDxf(PRJ_27569B_SET4_ROOM);

  it('should leave the ENTITIES body equal to the same emitters rebuilt in order', () => {
    const body = [
      ...view.polylines.map((p) => emitOpenPolyline(
        p.points, p.layer ?? '0',
        p.style?.dash === 'dashed' || p.style?.dash === 'centre' ? 'DASHED' : undefined)),
      ...view.rects.map((r) => emitClosedPolyline(rectCorners(r), r.layer ?? '0')),
      ...view.hatches.map((h) => emitHatch(h)),
      ...emitDimensions(view),
      ...view.labels.map((lb) => emitText(lb.at, lb.text, lb.layer ?? '0', DXF_TEXT_HEIGHT_MM, lb.anchor ?? 'start')),
      ...view.symbols.flatMap((s) => emitSymbol(s)),
    ].join('\n');
    const rebuilt = ['0', 'SECTION', '2', 'ENTITIES', body, '0', 'ENDSEC', '0', 'EOF'].join('\n');
    expect(dxf.slice(dxf.indexOf('0\nSECTION\n2\nENTITIES'))).toBe(rebuilt);
    expect(roomPlanToDxf(PRJ_27569B_SET4_ROOM)).toBe(dxf);
  });

  it('should contain the seated "100" figure of LIVE_ROOM (EBATT-760)', () => {
    const liveHeader = headerBounds(roomPlanToDxf(LIVE_ROOM));
    expect(liveHeader.maxX).toBeGreaterThanOrEqual(-500);
    expect(liveHeader.maxY).toBeGreaterThanOrEqual(4203.0);
  });
});
