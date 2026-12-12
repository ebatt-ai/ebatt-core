// EBATT-780 (PRD S4-2, OD-4) spec §5 Sprint 2 tests 1-6: every CLEARANCE hatch is the unit's zone clipped to the room
// less every footprint, one region per remaining rectangle, and the extents grow only by what is emitted. The oracle
// zone is built here from IEEE_484 and frontBand (as enclosed-room-plan.test.ts builds openRackRegion), never from
// clearance-region.ts or rect-difference.ts, and the overlap arithmetic is this file's own min/max.
import { describe, expect, it } from 'vitest';
import { IEEE_484 } from '../../spatial/constants';
import { frontBand } from '../../spatial/enclosed-rules';
import { projectRoomPlan, ROOM_PLAN_LAYERS, type PlanCabinet, type RoomPlanInputs } from '../project-room-plan';
import type { DrawingView, Rect } from '../sheet-model';
import { ventTriangleMm } from '../vent-symbol';
import { eightByFourSouthWall, LIVE_ROOM_SOUTH_WALL, MIXED_SOUTH_WALL, reflectCabinets } from './fixtures/bf2373-south-wall-rooms';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';
import { PRJ_27569B_6X6_ROOM } from './fixtures/prj-27569b-6x6-room';
import { PRJ_27569B_SET4_ROOM } from './fixtures/prj-27569b-set4-room';

const MM = 1000;
const WORKING_MM = IEEE_484.WORKING_SPACE * MM;
const MAINT_MM = IEEE_484.MAINTENANCE_ACCESS * MM;
const AREA_TOL_MM2 = 1e-6;
const TOL_MM = 0.001;
const ROLE_ORDER: Readonly<Record<PlanCabinet['role'], number>> = { charger: 0, battery: 1, equipment: 2 };

const FIXTURES: [string, RoomPlanInputs][] = [
  ['PRJ_27569B_SET4_ROOM', PRJ_27569B_SET4_ROOM],
  ['PRJ_27569B_6X6_ROOM', PRJ_27569B_6X6_ROOM],
  ['LIVE_ROOM', LIVE_ROOM],
  ['LIVE_ROOM_SOUTH_WALL', LIVE_ROOM_SOUTH_WALL],
  ['MIXED_SOUTH_WALL', MIXED_SOUTH_WALL],
  ['reflectCabinets(MIXED_SOUTH_WALL)', reflectCabinets(MIXED_SOUTH_WALL)],
  ['eightByFourSouthWall(0.4)', eightByFourSouthWall(0.4)],
  ['eightByFourSouthWall(0.8)', eightByFourSouthWall(0.8)],
  ['reflectCabinets(eightByFourSouthWall(0.4))', reflectCabinets(eightByFourSouthWall(0.4))],
  ['reflectCabinets(eightByFourSouthWall(0.8))', reflectCabinets(eightByFourSouthWall(0.8))],
];

const area = (r: Rect): number => r.w * r.h;

/** Overlap area of two rects (0 when they are apart or only touch). */
function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return Math.max(0, w) * Math.max(0, h);
}

/** The overlap of two rects, or null when it has no area. */
function overlapRect(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const w = Math.min(a.x + a.w, b.x + b.w) - x;
  const h = Math.min(a.y + a.h, b.y + b.h) - y;
  return w > 0 && h > 0 ? { x, y, w, h } : null;
}

const inside = (r: Rect, b: Rect): boolean =>
  r.x >= b.x - TOL_MM && r.y >= b.y - TOL_MM && r.x + r.w <= b.x + b.w + TOL_MM && r.y + r.h <= b.y + b.h + TOL_MM;

const roomRect = (input: RoomPlanInputs): Rect => ({ x: 0, y: 0, w: input.roomLengthM * MM, h: input.roomWidthM * MM });

/** Input frame (y from the north wall) → drawn frame (+y north), as projectRoomPlan mirrors (#2373). */
const drawn = (r: Rect, input: RoomPlanInputs): Rect => ({ ...r, y: input.roomWidthM * MM - r.y - r.h });

/** Oracle zone (drawn frame): enclosed, the front band frontBand checks; open rule, four arms, corners out. */
function oracleZone(input: RoomPlanInputs, c: PlanCabinet): Rect[] {
  const [x, y, w, d] = [c.xM * MM, c.yM * MM, c.widthM * MM, c.depthM * MM];
  if (c.enclosedFront) {
    const ef = c.enclosedFront;
    const band = frontBand({ length: input.roomLengthM, width: input.roomWidthM },
      { x: c.xM, y: c.yM, width: c.widthM, depth: c.depthM, height: 0 }, ef.facing === '+y' ? 'north' : 'east');
    const front = ef.facing === '+y'
      ? { x: band.a0 * MM, y: y + d, w: (band.a1 - band.a0) * MM, h: ef.depthM * MM }
      : { x: x + w, y: band.a0 * MM, w: ef.depthM * MM, h: (band.a1 - band.a0) * MM };
    return [drawn(front, input)];
  }
  const arms = c.front === '+x'
    ? [{ x: x + w, y, w: WORKING_MM, h: d }, { x: x - MAINT_MM, y, w: MAINT_MM, h: d },
      { x, y: y - MAINT_MM, w, h: MAINT_MM }, { x, y: y + d, w, h: MAINT_MM }]
    : [{ x, y: y + d, w, h: WORKING_MM }, { x, y: y - MAINT_MM, w, h: MAINT_MM },
      { x: x - MAINT_MM, y, w: MAINT_MM, h: d }, { x: x + w, y, w: MAINT_MM, h: d }];
  return arms.map((r) => drawn(r, input));
}

const tagOrder = (input: RoomPlanInputs): PlanCabinet[] =>
  [...input.cabinets].sort((a, b) => ROLE_ORDER[a.role] - ROLE_ORDER[b.role] || a.rackId.localeCompare(b.rackId));

const regionsOf = (view: DrawingView): Rect[] =>
  view.hatches.filter((h) => h.layer === ROOM_PLAN_LAYERS.clearance).map((h) => h.region);
const footprintsOf = (view: DrawingView): Rect[] => view.rects.filter((r) => r.layer === ROOM_PLAN_LAYERS.equipment);

/** Room ∪ every vent triangle vertex ∪ `extra` rects, as min/max (the bbox projectRoomPlan builds). */
function bboxOf(view: DrawingView, input: RoomPlanInputs, extra: Rect[]): Rect {
  const room = roomRect(input);
  let [x0, y0, x1, y1] = [room.x, room.y, room.x + room.w, room.y + room.h];
  for (const r of extra) [x0, y0, x1, y1] = [Math.min(x0, r.x), Math.min(y0, r.y), Math.max(x1, r.x + r.w), Math.max(y1, r.y + r.h)];
  for (const s of view.symbols.filter((sym) => sym.kind === 'inlet' || sym.kind === 'outlet')) {
    for (const v of ventTriangleMm(s)) [x0, y0, x1, y1] = [Math.min(x0, v.x), Math.min(y0, v.y), Math.max(x1, v.x), Math.max(y1, v.y)];
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

function expectRect(r: Rect, want: Rect): void {
  for (const k of ['x', 'y', 'w', 'h'] as const) expect(Math.abs(r[k] - want[k]), `${k} of ${JSON.stringify(r)}`).toBeLessThanOrEqual(TOL_MM);
}

describe('EBATT-780: CLEARANCE hatches clipped to the room, less every footprint', () => {
  it.each(FIXTURES)('should keep every hatch off every footprint and inside the room: %s (test 1)', (_name, input) => {
    const view = projectRoomPlan(input).view;
    const room = roomRect(input);
    const regions = regionsOf(view);
    expect(regions.length).toBeGreaterThan(0);
    for (const r of regions) {
      expect(inside(r, room), JSON.stringify(r)).toBe(true);
      for (const f of footprintsOf(view)) expect(overlapArea(r, f)).toBeLessThanOrEqual(AREA_TOL_MM2);
    }
  });

  it.each(FIXTURES)('should hatch exactly each unit\'s zone ∩ room less footprints: %s (test 2)', (_name, input) => {
    const view = projectRoomPlan(input).view;
    const room = roomRect(input);
    const footprints = footprintsOf(view);
    // The area identity below needs disjoint footprints.
    footprints.forEach((a, i) => footprints.slice(i + 1).forEach((b) => expect(overlapArea(a, b)).toBe(0)));
    const pieces = regionsOf(view);
    // Pieces are emitted unit by unit in tag order: consume each unit's pieces until its oracle area is reached.
    let next = 0;
    for (const cab of tagOrder(input)) {
      const arms = oracleZone(input, cab).map((r) => overlapRect(r, room)).filter((r): r is Rect => r !== null);
      const want = arms.reduce((sum, arm) => sum + area(arm) - footprints.reduce((s, f) => s + overlapArea(arm, f), 0), 0);
      let got = 0;
      const start = next;
      while (next < pieces.length && got < want - AREA_TOL_MM2) {
        const piece = pieces[next];
        expect(arms.some((arm) => inside(piece, arm)), `${cab.rackId} piece ${JSON.stringify(piece)}`).toBe(true);
        got += area(piece);
        next += 1;
      }
      expect(Math.abs(got - want), cab.rackId).toBeLessThanOrEqual(AREA_TOL_MM2 * Math.max(1, arms.length * footprints.length));
      // One unit's pieces are pairwise disjoint (two units' zones may overlap each other).
      const own = pieces.slice(start, next);
      own.forEach((a, i) => own.slice(i + 1).forEach((b) => expect(overlapArea(a, b)).toBeLessThanOrEqual(AREA_TOL_MM2)));
    }
    expect(next).toBe(pieces.length);
  });

  it('should emit the set-4 room\'s eight pieces in order, C1 unchanged (test 3)', () => {
    const view = projectRoomPlan(PRJ_27569B_SET4_ROOM).view;
    const regions = regionsOf(view);
    const want: Rect[] = [
      { x: 2500, y: 4233, w: 800, h: 1067 },
      { x: 3300, y: 4386, w: 800, h: 914 }, { x: 3300, y: 5900, w: 800, h: 100 }, { x: 4100, y: 5300, w: 610, h: 600 },
      { x: 914, y: 3472, w: 600, h: 914 }, { x: 914, y: 5086, w: 600, h: 610 },
      { x: 304, y: 4386, w: 610, h: 700 }, { x: 1514, y: 4386, w: 610, h: 700 },
    ];
    expect(regions).toHaveLength(want.length);
    regions.forEach((r, i) => expectRect(r, want[i]));
    expect(regions[0]).toEqual(revertE780View(view, PRJ_27569B_SET4_ROOM).hatches[0].region);
    expect(Math.abs(regions.reduce((s, r) => s + area(r), 0) - 3_799_200)).toBeLessThanOrEqual(1e-3);
  });

  it('should emit no hatch for an arm clipped to nothing (test 4)', () => {
    const input: RoomPlanInputs = {
      roomLengthM: 6, roomWidthM: 6, ports: [],
      cabinets: [{ rackId: 'W1', role: 'battery', xM: 2, yM: 0, widthM: 0.8, depthM: 0.6, front: '+y' }],
    };
    const regions = regionsOf(projectRoomPlan(input).view);
    const want: Rect[] = [{ x: 2000, y: 4486, w: 800, h: 914 }, { x: 1390, y: 5400, w: 610, h: 600 }, { x: 2800, y: 5400, w: 610, h: 600 }];
    expect(regions).toHaveLength(3);
    regions.forEach((r, i) => expectRect(r, want[i]));
    for (const r of regions) expect(Math.min(r.w, r.h)).toBeGreaterThan(1e-6);
  });

  it.each(FIXTURES)('should grow the extents only by emitted geometry: %s (test 5)', (_name, input) => {
    const view = projectRoomPlan(input).view;
    expect(view.extentsMm).toEqual(bboxOf(view, input, []));
    const legacy = revertE780View(view, input);
    expect(legacy.extentsMm).toEqual(bboxOf(view, input, regionsOf(legacy)));
  });

  it('should put a quarter-turned unit\'s 914 mm arm east and 610 mm arms west, north and south (test 6)', () => {
    const input: RoomPlanInputs = {
      roomLengthM: 6, roomWidthM: 6, ports: [],
      cabinets: [{ rackId: 'C2', role: 'battery', xM: 3.0, yM: 2.0, widthM: 0.6, depthM: 0.8, front: '+x' }],
    };
    const regions = regionsOf(projectRoomPlan(input).view);
    expect(regions).toHaveLength(4);
    const [east, west, north, south] = regions;
    expect(east).toMatchObject({ x: 3600, w: WORKING_MM });
    expect(west).toMatchObject({ x: 2390, w: MAINT_MM });
    expect(north).toMatchObject({ y: 4000, h: MAINT_MM });
    expect(south).toMatchObject({ y: 2590, h: MAINT_MM });
    // Leg 3170's TURNED_BOX (scripts/verify-ebatt-767-turned-front.ts): x 2390-4514, y 2590-4610.
    const x0 = Math.min(...regions.map((r) => r.x));
    const y0 = Math.min(...regions.map((r) => r.y));
    const x1 = Math.max(...regions.map((r) => r.x + r.w));
    const y1 = Math.max(...regions.map((r) => r.y + r.h));
    expectRect({ x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, { x: 2390, y: 2590, w: 2124, h: 2020 });
  });
});
