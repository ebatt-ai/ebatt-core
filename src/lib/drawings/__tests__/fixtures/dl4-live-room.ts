// dl4-live-room.ts — EBATT-760 (DL-4, owner ruling OD-3)
// The owner's live project PRJ-27569B's room: 5 × 4 m, three battery cabinets 100 mm off the north wall, one
// equipment rack, two vents on the west wall and one on the south wall (PRD
// docs/prds/EBATT-DRAWING-LIVE-FIXES-PRD-2026-11-21.md, "Source"). C1 at 2500–3100 × 100–600 is the PRD's DL-5
// evidence. Every other number is read from the issued S-01 (docs/prds/assets/drawing-live-fixes-2026-11-21/
// live-s01.png): chains 914 · 1586 · 600 · 600 · 1300 (5000) and 100 · 814 · 3086 (4000), every schedule
// footprint 600 × 500, vent labels "V1 (inlet, 1938mm)", "V2 (outlet, 3207mm)" and "V3 (outlet, 2061mm)"; so EQ1
// sits at (914, 914) and C2/C3 at x = 3100/3700. UNVERIFIED: the stored room lives in production D1, which no
// test or worker can read; dimension-layout.test.ts pins this room's figures to the issued sheet's.
// P08 (DL-5) reuses it. Relative type import only: the §8.A probe imports this file under tsx.
// EBATT-BUGFIX-2373: these are input-frame values (y from the NORTH wall, as sceneToRoomPlan gives them). The issued
// sheet they were read from drew input y unmirrored, so it showed the cabinets against the south wall; the owner's
// GLB (#2373) puts them against the north wall. Since #2373 the plan draws them north-up, at drawn y 3400–3900.
import type { RoomPlanInputs } from '../../project-room-plan';

export const LIVE_ROOM: RoomPlanInputs = {
  roomLengthM: 5,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'C1', role: 'battery', xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C2', role: 'battery', xM: 3.1, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C3', role: 'battery', xM: 3.7, yM: 0.1, widthM: 0.6, depthM: 0.5 },
    { rackId: 'EQ1', role: 'equipment', xM: 0.914, yM: 0.914, widthM: 0.6, depthM: 0.5 },
  ],
  ports: [
    { id: 'V1', wall: 'west', offsetM: 1.938, type: 'inlet' },
    { id: 'V2', wall: 'west', offsetM: 3.207, type: 'outlet' },
    { id: 'V3', wall: 'south', offsetM: 2.061, type: 'outlet' },
  ],
};
