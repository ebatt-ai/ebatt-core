// prj-27569b-6x6-room.ts — EBATT-BUGFIX-2370
// A 6 × 6 m approximation of PRJ-27569B's room after the owner grew it to nine battery cabinets and EQ1. It is read
// from the issued sheet FLOOR-004's dimension chains (914 · 1586 · 600 × 4 · 1100 and 100 · 814 · 600 · 4486), not
// from D1. UNVERIFIED: the stored room lives in production D1, which no test or worker can read. Its ga-plan extents
// are 6260 × 6660 mm (EBATT-BUGFIX-2373, drawn north-up): 755.1 pt tall at 1:25 against the 529.9 pt S-01 fit height,
// 443.6 × 472.0 pt at 1:40. Values are input-frame (y from the north wall; the owner's GLB, #2373).
// Relative imports only, like dl4-live-room.ts.
import type { RoomPlanInputs } from '../../project-room-plan';
import { LIVE_ROOM } from './dl4-live-room';

export const PRJ_27569B_6X6_ROOM: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 6,
  cabinets: [
    { rackId: 'C2', role: 'battery', xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C3', role: 'battery', xM: 3.1, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C4', role: 'battery', xM: 3.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C5', role: 'battery', xM: 4.3, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C6', role: 'battery', xM: 4.9, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C7', role: 'battery', xM: 2.5, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C8', role: 'battery', xM: 3.1, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C9', role: 'battery', xM: 3.7, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C1', role: 'battery', xM: 4.3, yM: 1.514, widthM: 0.6, depthM: 0.5 },
    { rackId: 'EQ1', role: 'equipment', xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.5 },
  ],
  ports: LIVE_ROOM.ports,
};
