// prj-27569b-set4-room.ts — EBATT-767
// The reproduction room of docs/prds/EBATT-DRAWING-SET4-FIXES-PRD-2026-11-23.md S4-1: PRJ-27569B's drawing set 4, a
// 6 × 6 m room with C1 enclosed (+y, 1.067 m working space), C2 and EQ1 under the open rule, and three vents. The
// rackIds and ports are PLAN_ROOM's in scripts/verify-ebatt-bugfix-2373-plan-north.ts; every unit is keyed with its
// front, '+y' (rotation 0). Values are input-frame (y from the north wall, EBATT-BUGFIX-2373).
// Relative imports only, like prj-27569b-6x6-room.ts.
import type { RoomPlanInputs } from '../../project-room-plan';

export const PRJ_27569B_SET4_ROOM: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 6,
  cabinets: [
    {
      rackId: 'C1', role: 'battery', xM: 2.5, yM: 0.1, widthM: 0.8, depthM: 0.6,
      enclosedFront: { facing: '+y', depthM: 1.067 }, front: '+y',
    },
    { rackId: 'C2', role: 'battery', xM: 3.3, yM: 0.1, widthM: 0.8, depthM: 0.6, front: '+y' },
    { rackId: 'EQ1', role: 'equipment', xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.7, front: '+y' },
  ],
  ports: [
    { id: 'V1', wall: 'west', offsetM: 1.938, type: 'inlet' },
    { id: 'V2', wall: 'west', offsetM: 3.207, type: 'outlet' },
    { id: 'V3', wall: 'south', offsetM: 2.061, type: 'outlet' },
  ],
};
