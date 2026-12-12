// EBATT-800 (PRD S4-3, OD-2 + operator amendment A1): pure drawing-frame door geometry.
// A1: `offset` is the door's CENTRE along its wall (doorMarker's convention), so the hinge is offset − width/2.
// Worked values are the spec's A1 table for a 6 × 6 m room and a door of offset 1.2 m, width 0.9 m.
import { describe, expect, it } from 'vitest';
import { doorGeometryMm, type PlanDoor } from '../door-geometry';
import type { Point2 } from '../sheet-model';

const ROOM = 6000;
const DOOR: Omit<PlanDoor, 'wall'> = { offset: 1.2, width: 0.9 };

const near = (p: Point2, x: number, y: number): void => {
  expect(p.x).toBeCloseTo(x, 9);
  expect(p.y).toBeCloseTo(y, 9);
};

describe('doorGeometryMm (EBATT-800 A1)', () => {
  it('should place all four walls at the A1 worked values', () => {
    expect(doorGeometryMm({ wall: 'east', ...DOOR }, ROOM, ROOM)).toMatchObject({
      opening: { from: { x: 6000, y: 750 }, to: { x: 6000, y: 1650 } },
      leaf: [{ x: 6000, y: 750 }, { x: 5100, y: 750 }],
      swing: [
        { x: 5100, y: 750 }, { x: 5172, y: 1092 }, { x: 5361, y: 1389 }, { x: 5658, y: 1578 }, { x: 6000, y: 1650 },
      ],
      labelAt: { x: 5550, y: 1200 },
    });
    expect(doorGeometryMm({ wall: 'north', ...DOOR }, ROOM, ROOM)).toMatchObject({
      opening: { from: { x: 750, y: 6000 }, to: { x: 1650, y: 6000 } },
      leaf: [{ x: 750, y: 6000 }, { x: 750, y: 5100 }],
      labelAt: { x: 1200, y: 5550 },
    });
    expect(doorGeometryMm({ wall: 'south', ...DOOR }, ROOM, ROOM)).toMatchObject({
      opening: { from: { x: 750, y: 0 }, to: { x: 1650, y: 0 } },
      leaf: [{ x: 750, y: 0 }, { x: 750, y: 900 }],
      labelAt: { x: 1200, y: 450 },
    });
    expect(doorGeometryMm({ wall: 'west', ...DOOR }, ROOM, ROOM)).toMatchObject({
      opening: { from: { x: 0, y: 750 }, to: { x: 0, y: 1650 } },
      leaf: [{ x: 0, y: 750 }, { x: 900, y: 750 }],
      labelAt: { x: 450, y: 1200 },
    });
  });

  it('should keep the swing a quarter arc inside the room for every wall', () => {
    for (const wall of ['north', 'south', 'east', 'west'] as const) {
      const g = doorGeometryMm({ wall, ...DOOR }, ROOM, ROOM);
      expect(g).not.toBeNull();
      if (!g) continue;
      expect(g.swing).toHaveLength(5);
      for (const p of g.swing) {
        expect(p.x).toBeGreaterThanOrEqual(0);
        expect(p.x).toBeLessThanOrEqual(ROOM);
        expect(p.y).toBeGreaterThanOrEqual(0);
        expect(p.y).toBeLessThanOrEqual(ROOM);
      }
      // The interior chord points lie on the door-width-radius quarter circle (fractions 0.38/0.92 and 0.71/0.71
      // give radii 0.9954 w and 1.0041 w, so 1 % is the fixed-fraction bound).
      for (const p of g.swing.slice(1, 4)) {
        const radius = Math.hypot(p.x - g.opening.from.x, p.y - g.opening.from.y);
        expect(Math.abs(radius - DOOR.width * 1000) / (DOOR.width * 1000)).toBeLessThan(0.01);
      }
      // The swing ends at the far jamb.
      near(g.swing[g.swing.length - 1], g.opening.to.x, g.opening.to.y);
    }
  });

  it('should draw the south door at offset 0.45 exactly as the invented door did', () => {
    const g = doorGeometryMm({ wall: 'south', offset: 0.45, width: 0.9 }, ROOM, ROOM);
    expect(g).toMatchObject({
      opening: { from: { x: 0, y: 0 }, to: { x: 900, y: 0 } },
      leaf: [{ x: 0, y: 0 }, { x: 0, y: 900 }],
      swing: [
        { x: 0, y: 900 }, { x: 342, y: 828 }, { x: 639, y: 639 }, { x: 828, y: 342 }, { x: 900, y: 0 },
      ],
      labelAt: { x: 450, y: 450 },
    });
  });

  it('should return null for a door whose opening does not fit its wall, never clamp it', () => {
    const east = (offset: number, width = 0.9): ReturnType<typeof doorGeometryMm> =>
      doorGeometryMm({ wall: 'east', offset, width }, ROOM, ROOM);
    expect(east(5.6)).toBeNull(); // spans 5.15–6.05 m: past the east wall
    expect(east(0.4)).toBeNull(); // spans −0.05–0.85 m: off the south end
    expect(east(1.2, 0)).toBeNull(); // zero width
    expect(east(5.55)).not.toBeNull(); // spans 5.10–6.00 m: the shared boundary is inclusive
    expect(east(0.45)).not.toBeNull(); // spans 0.00–0.90 m
  });

  it('should be deterministic and emit only finite numbers', () => {
    const a = doorGeometryMm({ wall: 'east', ...DOOR }, ROOM, ROOM);
    const b = doorGeometryMm({ wall: 'east', ...DOOR }, ROOM, ROOM);
    expect(a).toEqual(b);
    expect(a).not.toBeNull();
    if (!a) return;
    const nums = [
      a.opening.from.x, a.opening.from.y, a.opening.to.x, a.opening.to.y,
      a.leaf[0].x, a.leaf[0].y, a.leaf[1].x, a.leaf[1].y,
      ...a.swing.flatMap((p) => [p.x, p.y]),
      a.labelAt.x, a.labelAt.y,
    ];
    expect(nums.every((n) => Number.isFinite(n))).toBe(true);
  });
});
