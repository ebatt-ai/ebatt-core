// EBATT-751 (DF-1) Sprint 3: projectRoomPlan's extents hold every vent triangle, so the dimension chains the
// composer stacks from the extents clear the symbols (spec §5 Sprint 3, test cases 1 and 2).
import { describe, expect, it } from 'vitest';
import { projectRoomPlan, type PlanCabinet, type PlanVentPort, type RoomPlanInputs } from '../project-room-plan';
import type { Rect } from '../sheet-model';
import { ventTriangleMm } from '../vent-symbol';
import { revertE780View } from './fixtures/e780-hatch-clip-revert';

/** 4 × 3 m room with no cabinets and one port. */
function oneVentRoom(port: PlanVentPort, cabinets: PlanCabinet[] = []): RoomPlanInputs {
  return { roomLengthM: 4, roomWidthM: 3, cabinets, ports: [port] };
}

const port = (wall: PlanVentPort['wall'], type: PlanVentPort['type'], offsetM = 1.5): PlanVentPort =>
  ({ id: `${wall}-${type}`, wall, offsetM, type });

const extentsOf = (input: RoomPlanInputs): Rect => projectRoomPlan(input).view.extentsMm;

describe('projectRoomPlan extents and vent triangles', () => {
  it('should grow the extents to an outlet apex 150 mm and an inlet base 75 mm outside the wall', () => {
    expect(extentsOf(oneVentRoom(port('south', 'outlet'))).y).toBe(-150);
    expect(extentsOf(oneVentRoom(port('south', 'inlet'))).y).toBe(-75);
    expect(extentsOf(oneVentRoom(port('west', 'outlet'))).x).toBe(-150);
    const north = extentsOf(oneVentRoom(port('north', 'inlet')));
    expect(north.y + north.h).toBe(3075);
    const east = extentsOf(oneVentRoom(port('east', 'outlet')));
    expect(east.x + east.w).toBe(4150);
  });

  const cases = (['south', 'north', 'west', 'east'] as const).flatMap((wall) =>
    (['inlet', 'outlet'] as const).map((type) => [wall, type] as const));

  it.each(cases)('should hold every %s %s triangle vertex inside the extents', (wall, type) => {
    const { view } = projectRoomPlan(oneVentRoom(port(wall, type)));
    const e = view.extentsMm;
    const vents = view.symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
    expect(vents).toHaveLength(1);
    for (const v of ventTriangleMm(vents[0])) {
      expect(v.x).toBeGreaterThanOrEqual(e.x);
      expect(v.y).toBeGreaterThanOrEqual(e.y);
      expect(v.x).toBeLessThanOrEqual(e.x + e.w);
      expect(v.y).toBeLessThanOrEqual(e.y + e.h);
    }
  });

  it('should keep a clearance hatch reaching past the wall when it overhangs further than the vent', () => {
    // Pre-EBATT-780 (revertE780View): the unclipped hatch overhung the west wall and the extents followed it.
    const cabinet: PlanCabinet = { rackId: 'R1', role: 'battery', xM: 0.1, yM: 1, widthM: 0.6, depthM: 0.4 };
    const input = oneVentRoom(port('west', 'outlet'), [cabinet]);
    const legacy = revertE780View(projectRoomPlan(input).view, input);
    expect(legacy.hatches[0].region.x).toBe(-510);
    expect(legacy.extentsMm.x).toBe(-510);
  });

  it('should clip the west maintenance arm at the wall so the extents end at the vent apex (EBATT-780)', () => {
    const cabinet: PlanCabinet = { rackId: 'R1', role: 'battery', xM: 0.1, yM: 1, widthM: 0.6, depthM: 0.4 };
    const { view } = projectRoomPlan(oneVentRoom(port('west', 'outlet'), [cabinet]));
    expect(view.hatches.every((h) => h.region.x >= 0)).toBe(true);
    // Arm order: front, rear, west, east; the west arm x −510..100 is clipped to x 0..100.
    expect(view.hatches[2].region).toMatchObject({ x: 0, w: 100 });
    expect(view.extentsMm.x).toBe(-150);
  });
});
