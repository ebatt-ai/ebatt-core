// EBATT-800 (PRD S4-3, OD-2) acceptance: projectRoomPlan draws a door only from the project's `doors` input.
// Cases 6–9 of the spec's §5 test list, with operator amendment A1's centre-offset worked values.
import { describe, expect, it } from 'vitest';
import { labelBoxMm } from '../plan-labels';
import { projectRoomPlan, type RoomPlanInputs } from '../project-room-plan';
import type { Rect } from '../sheet-model';
import { PRJ_27569B_SET4_ROOM } from './fixtures/prj-27569b-set4-room';
import { revertE800View } from './fixtures/e800-door-revert';

const CLEARANCE = 'CLEARANCE';
const EAST_DOOR = { wall: 'east', offset: 1.2, width: 0.9 } as const;
const DOORS_FOUR_WALLS = [
  { wall: 'north', offset: 1.2, width: 0.9 },
  { wall: 'south', offset: 1.2, width: 0.9 },
  { wall: 'east', offset: 1.2, width: 0.9 },
  { wall: 'west', offset: 1.2, width: 0.9 },
] as const;

/** The 8 × 4 m fixture of project-room-plan.test.ts / dxf-serializer.test.ts. */
const EIGHT_BY_FOUR: RoomPlanInputs = {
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

const disjoint = (a: Rect, b: Rect): boolean =>
  a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y;
const insideRoom = (r: Rect, lengthMm: number, widthMm: number): boolean =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= lengthMm && r.y + r.h <= widthMm;

describe('projectRoomPlan doors from project data (EBATT-800)', () => {
  it('should draw no door for the PRJ-27569B set-4 room and keep its extents and hatches', () => {
    const { view } = projectRoomPlan(PRJ_27569B_SET4_ROOM);
    expect(view.labels.find((l) => l.text === 'DOOR')).toBeUndefined();
    expect(view.polylines.filter((p) => p.layer === 'ROOM')).toEqual([]);
    // P02 / EBATT-780 pins hold: the room and the vent triangles only, and the eight clipped CLEARANCE pieces.
    expect(view.extentsMm).toEqual({ x: -150, y: -150, w: 6150, h: 6150 });
    expect(view.hatches.filter((h) => h.layer === CLEARANCE)).toHaveLength(8);
    expect(view.labels.map((l) => l.text).sort())
      .toEqual(['C1', 'C2', 'EQ1', 'V1 (inlet, 1938mm)', 'V2 (outlet, 3207mm)', 'V3 (outlet, 2061mm)']);
  });

  it('should draw one leaf, swing and DOOR label for an east door at 1.2 m', () => {
    const input: RoomPlanInputs = { ...PRJ_27569B_SET4_ROOM, doors: [EAST_DOOR] };
    const { view } = projectRoomPlan(input);
    const labels = view.labels.filter((l) => l.text === 'DOOR');
    expect(labels).toHaveLength(1);
    expect(labels[0]).toMatchObject({ at: { x: 5550, y: 1200 }, anchor: 'middle', layer: 'ROOM' });
    expect(insideRoom(labelBoxMm(labels[0]), 6000, 6000)).toBe(true);
    const polys = view.polylines.filter((p) => p.layer === 'ROOM');
    expect(polys).toEqual([
      { points: [{ x: 6000, y: 750 }, { x: 5100, y: 750 }], style: { weight: 'medium' }, layer: 'ROOM' },
      {
        points: [
          { x: 5100, y: 750 }, { x: 5172, y: 1092 }, { x: 5361, y: 1389 }, { x: 5658, y: 1578 }, { x: 6000, y: 1650 },
        ],
        style: { weight: 'thin', dash: 'dashed' },
        layer: 'ROOM',
      },
    ]);
    for (const p of polys) {
      for (const pt of p.points) {
        expect(pt.x).toBeGreaterThanOrEqual(0);
        expect(pt.x).toBeLessThanOrEqual(6000);
        expect(pt.y).toBeGreaterThanOrEqual(0);
        expect(pt.y).toBeLessThanOrEqual(6000);
      }
    }
  });

  it('should draw one DOOR per wall and keep a vent label clear of every door box', () => {
    const input: RoomPlanInputs = {
      roomLengthM: 6,
      roomWidthM: 6,
      cabinets: [],
      ports: [{ id: 'p-s', wall: 'south', offsetM: 1.2, type: 'inlet' }],
      doors: [...DOORS_FOUR_WALLS],
    };
    const { view } = projectRoomPlan(input);
    const doors = view.labels.filter((l) => l.text === 'DOOR');
    expect(doors).toHaveLength(4);
    expect(view.polylines.filter((p) => p.layer === 'ROOM')).toHaveLength(8);
    const boxes = doors.map((l) => labelBoxMm(l));
    for (const b of boxes) expect(insideRoom(b, 6000, 6000)).toBe(true);
    // The DOOR boxes are the four A1 label points; the south vent label is pushed clear of the south door's box.
    expect(doors.map((l) => l.at)).toEqual([
      { x: 1200, y: 5550 }, { x: 1200, y: 450 }, { x: 5550, y: 1200 }, { x: 450, y: 1200 },
    ]);
    const vent = view.labels.find((l) => l.text.startsWith('V1 '));
    expect(vent).toMatchObject({ at: { x: 1556, y: 302 }, anchor: 'start' });
    if (!vent) return;
    const ventBox = labelBoxMm(vent);
    expect(insideRoom(ventBox, 6000, 6000)).toBe(true);
    for (const b of boxes) expect(disjoint(ventBox, b)).toBe(true);
  });

  it('should treat an empty doors list exactly like an absent key', () => {
    expect(JSON.stringify(projectRoomPlan({ ...PRJ_27569B_SET4_ROOM, doors: [] }).view))
      .toBe(JSON.stringify(projectRoomPlan(PRJ_27569B_SET4_ROOM).view));
  });

  it('should restore the invented door through revertE800View for the set-4 and 8 × 4 m rooms', () => {
    for (const input of [PRJ_27569B_SET4_ROOM, EIGHT_BY_FOUR]) {
      const live = projectRoomPlan(input).view;
      const restored = revertE800View(live, input);
      const doors = restored.labels.filter((l) => l.text === 'DOOR');
      expect(doors).toHaveLength(1);
      expect(doors[0]).toMatchObject({ at: { x: 450, y: 225 }, anchor: 'middle', layer: 'ROOM' });
      const roomPolys = restored.polylines.filter((p) => p.layer === 'ROOM');
      expect(roomPolys).toHaveLength(1);
      expect(roomPolys[0].points).toHaveLength(6);
      expect(roomPolys[0].points[0]).toEqual({ x: 0, y: 0 });
      expect(roomPolys[0].style).toEqual({ weight: 'thin', dash: 'dashed' });
    }
  });
});
