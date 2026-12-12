// EBATT-750 (DF-3, owner ruling OD-A): one vent triangle, apex INTO the room for an inlet and OUT of
// it for an outlet, drawn from the wall's inward unit normal. Spec §5 Sprint 1 test cases 1-6.
import { describe, expect, it } from 'vitest';
import { VENT_TRIANGLE_RADIUS_MM, WALL_INWARD_NORMAL, ventApexDirection, ventTriangleMm } from '../vent-symbol';
import { ventSymbolBoxMm } from '../plan-labels';
import { projectRoomPlan, type PlanVentPort, type RoomPlanInputs } from '../project-room-plan';
import type { DrawingSymbol, Point2 } from '../sheet-model';

const ROOM_L_MM = 8000;
const ROOM_W_MM = 5000;
const R = VENT_TRIANGLE_RADIUS_MM;
/** toBeCloseTo precision (digits): spec case 2. */
const DIGITS = 9;
/** Inclusive box tolerance (mm): the apex sits ON the 150 mm half-side square's edge. */
const BOX_EPS_MM = 1e-9;

type Wall = PlanVentPort['wall'];
type VentKind = 'inlet' | 'outlet';
const WALLS: Wall[] = ['south', 'north', 'west', 'east'];
const KINDS: VentKind[] = ['inlet', 'outlet'];

/** 8 × 5 m room, one port per wall in S, N, W, E order. */
const FOUR_WALL_ROOM: RoomPlanInputs = {
  roomLengthM: ROOM_L_MM / 1000,
  roomWidthM: ROOM_W_MM / 1000,
  cabinets: [],
  ports: [
    { id: 's', wall: 'south', offsetM: 4, type: 'inlet' },
    { id: 'n', wall: 'north', offsetM: 5.5, type: 'outlet' },
    { id: 'w', wall: 'west', offsetM: 3.5, type: 'inlet' },
    { id: 'e', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};

/** The producer's vent symbols (portPoint is module-private, so read the wall points from its output). */
function ventSymbols(input: RoomPlanInputs): DrawingSymbol[] {
  return projectRoomPlan(input).view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
}

/** Wall point of FOUR_WALL_ROOM's port on `wall`, as projectRoomPlan places it. */
function wallPoint(wall: Wall): Point2 {
  const i = FOUR_WALL_ROOM.ports.findIndex((p) => p.wall === wall);
  return ventSymbols(FOUR_WALL_ROOM)[i].at;
}

const dist = (a: Point2, b: Point2): number => Math.hypot(a.x - b.x, a.y - b.y);

const CASES: [Wall, VentKind][] = WALLS.flatMap((w) => KINDS.map((k): [Wall, VentKind] => [w, k]));

describe('vent-symbol — WALL_INWARD_NORMAL (case 1)', () => {
  it.each(WALLS)('should give the %s wall a unit normal pointing into the room', (wall) => {
    const n = WALL_INWARD_NORMAL[wall];
    expect(Math.hypot(n.x, n.y)).toBe(1);
    const at = wallPoint(wall);
    const inside = { x: at.x + n.x, y: at.y + n.y };
    expect(inside.x).toBeGreaterThan(0);
    expect(inside.x).toBeLessThan(ROOM_L_MM);
    expect(inside.y).toBeGreaterThan(0);
    expect(inside.y).toBeLessThan(ROOM_W_MM);
  });
});

describe('vent-symbol — ventTriangleMm geometry (case 2)', () => {
  it.each(CASES)('should draw a %s %s as an equilateral 150 mm triangle with its apex on the wall normal', (wall, kind) => {
    const at = wallPoint(wall);
    const n = WALL_INWARD_NORMAL[wall];
    const sign = kind === 'inlet' ? 1 : -1;
    const verts = ventTriangleMm({ at, kind, inwardNormal: n });
    expect(verts[0].x).toBeCloseTo(at.x + sign * R * n.x, DIGITS);
    expect(verts[0].y).toBeCloseTo(at.y + sign * R * n.y, DIGITS);
    for (const v of verts) expect(dist(v, at)).toBeCloseTo(R, DIGITS);
    for (let i = 0; i < 3; i++) expect(dist(verts[i], verts[(i + 1) % 3])).toBeCloseTo(R * Math.sqrt(3), DIGITS);
    expect((verts[0].x + verts[1].x + verts[2].x) / 3).toBeCloseTo(at.x, DIGITS);
    expect((verts[0].y + verts[1].y + verts[2].y) / 3).toBeCloseTo(at.y, DIGITS);
  });
});

describe('vent-symbol — inlet vs outlet (case 3)', () => {
  it.each(WALLS)('should point an inlet and an outlet at the same %s point to opposite sides', (wall) => {
    const at = wallPoint(wall);
    const n = WALL_INWARD_NORMAL[wall];
    expect(ventTriangleMm({ at, kind: 'inlet', inwardNormal: n })).not.toEqual(
      ventTriangleMm({ at, kind: 'outlet', inwardNormal: n }),
    );
    const a = ventApexDirection({ kind: 'inlet', inwardNormal: n });
    const b = ventApexDirection({ kind: 'outlet', inwardNormal: n });
    expect(a.x * b.x + a.y * b.y).toBe(-1);
  });
});

describe('vent-symbol — no inwardNormal (case 4)', () => {
  const at: Point2 = { x: 1234.5, y: 678 };
  const halfBase = (R * Math.sqrt(3)) / 2;

  it('should draw an inlet without a normal as the pre-EBATT-750 DXF triangle, in its order', () => {
    expect(ventTriangleMm({ at, kind: 'inlet' })).toEqual([
      { x: at.x, y: at.y + R },
      { x: at.x - halfBase, y: at.y - R / 2 },
      { x: at.x + halfBase, y: at.y - R / 2 },
    ]);
  });

  it('should put the apex of an outlet without a normal 150 mm below its point', () => {
    const [apex] = ventTriangleMm({ at, kind: 'outlet' });
    expect(apex.x).toBeCloseTo(at.x, DIGITS);
    expect(apex.y).toBeCloseTo(at.y - R, DIGITS);
  });
});

describe('vent-symbol — EBATT-749 symbol square (case 5)', () => {
  const symbols: Pick<DrawingSymbol, 'at' | 'kind' | 'inwardNormal'>[] = [
    ...CASES.map(([wall, kind]) => ({ at: wallPoint(wall), kind, inwardNormal: WALL_INWARD_NORMAL[wall] })),
    { at: { x: 1234.5, y: 678 }, kind: 'inlet' },
    { at: { x: 1234.5, y: 678 }, kind: 'outlet' },
  ];

  it.each(symbols)('should keep every vertex of $kind at $at inside ventSymbolBoxMm', (s) => {
    const box = ventSymbolBoxMm(s.at);
    for (const v of ventTriangleMm(s)) {
      expect(v.x).toBeGreaterThanOrEqual(box.x - BOX_EPS_MM);
      expect(v.x).toBeLessThanOrEqual(box.x + box.w + BOX_EPS_MM);
      expect(v.y).toBeGreaterThanOrEqual(box.y - BOX_EPS_MM);
      expect(v.y).toBeLessThanOrEqual(box.y + box.h + BOX_EPS_MM);
    }
  });
});

describe('projectRoomPlan — vent symbols carry inwardNormal (case 6)', () => {
  it('should set each vent symbol to its wall normal in port order', () => {
    expect(ventSymbols(FOUR_WALL_ROOM).map((s) => s.inwardNormal)).toEqual([
      { x: 0, y: 1 },
      { x: 0, y: -1 },
      { x: 1, y: 0 },
      { x: -1, y: 0 },
    ]);
  });

  it('should leave the datum without an inwardNormal key and add the key last on vent symbols', () => {
    const symbols = projectRoomPlan(FOUR_WALL_ROOM).view.symbols;
    const datum = symbols.find((s) => s.kind === 'datum');
    expect(datum).toBeDefined();
    expect('inwardNormal' in (datum as DrawingSymbol)).toBe(false);
    for (const s of ventSymbols(FOUR_WALL_ROOM)) expect(Object.keys(s)).toEqual(['at', 'kind', 'layer', 'inwardNormal']);
  });

  it('should compose byte-identical output on two calls', () => {
    expect(JSON.stringify(projectRoomPlan(FOUR_WALL_ROOM))).toBe(JSON.stringify(projectRoomPlan(FOUR_WALL_ROOM)));
  });
});
