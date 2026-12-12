// bf2373-south-wall-rooms.ts — EBATT-BUGFIX-2373 scenario fixtures.
// Since #2373 the GA plan draws input y north-up, so a source room's cabinets no longer sit beside its south and east
// vents on the sheet, and the vent-label scenarios pinned on it (a label displaced past equipment, with a VENT
// leader) stop arising there. Each room below is its source room with every cabinet reflected in the input frame,
// yM' = W − yM − depthM, and nothing else changed: drawn north-up, it puts its cabinets exactly where the source room's
// pre-#2373 sheet drew them, against the south wall. The source rooms keep their values (input-frame data). Tests
// that use a room here also assert it equals reflectCabinets(source). Relative type import only.
import type { RoomPlanInputs } from '../../project-room-plan';

const MM = 1000;

/** `room` with every cabinet reflected about y = W/2 in the input frame (rounded to the millimetre, which every
 *  fixture position is). Ports and every other field are unchanged. */
export function reflectCabinets(room: RoomPlanInputs): RoomPlanInputs {
  return {
    ...room,
    cabinets: room.cabinets.map((c) => ({ ...c, yM: Math.round((room.roomWidthM - c.yM - c.depthM) * MM) / MM })),
  };
}

/** LIVE_ROOM (dl4-live-room.ts) reflected: C1–C3 100 mm off the south wall, EQ1 914 mm off it, beside V3. */
export const LIVE_ROOM_SOUTH_WALL: RoomPlanInputs = {
  roomLengthM: 5,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'C1', role: 'battery', xM: 2.5, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C2', role: 'battery', xM: 3.1, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: 'C3', role: 'battery', xM: 3.7, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: 'EQ1', role: 'equipment', xM: 0.914, yM: 2.586, widthM: 0.6, depthM: 0.5 },
  ],
  ports: [
    { id: 'V1', wall: 'west', offsetM: 1.938, type: 'inlet' },
    { id: 'V2', wall: 'west', offsetM: 3.207, type: 'outlet' },
    { id: 'V3', wall: 'south', offsetM: 2.061, type: 'outlet' },
  ],
};

/** The MIXED room (enclosed-room-plan.test.ts, vent-label-clear.test.ts) reflected: units 100 mm off the south wall. */
export const MIXED_SOUTH_WALL: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'rack-1', role: 'battery', xM: 0.5, yM: 3.3, widthM: 0.6, depthM: 0.6 },
    { rackId: 'chg-1', role: 'charger', xM: 1.2, yM: 3.4, widthM: 0.6, depthM: 0.5 },
    { rackId: 'eq-1', role: 'equipment', xM: 3.0, yM: 2.9, widthM: 0.6, depthM: 1.0 },
  ],
  ports: [{ id: 'v1', wall: 'north', offsetM: 1, type: 'inlet' }],
};

/** The 8 × 4 m 0250 / compose ROOM shape (project-room-plan.test.ts, dxf-serializer.test.ts, vent-label-clear.test.ts
 *  roomShape) reflected at a battery depth: R1/R2 at yM 3 − depth, INV1 at 2.4, each 1 m off the south wall. */
export function eightByFourSouthWall(batteryDepthM: number): RoomPlanInputs {
  const batteryYM = Math.round((3 - batteryDepthM) * MM) / MM;
  return {
    roomLengthM: 8,
    roomWidthM: 4,
    cabinets: [
      { rackId: 'R2', role: 'battery', xM: 3, yM: batteryYM, widthM: 0.6, depthM: batteryDepthM },
      { rackId: 'R1', role: 'battery', xM: 1, yM: batteryYM, widthM: 0.6, depthM: batteryDepthM },
      { rackId: 'INV1', role: 'charger', xM: 5, yM: 2.4, widthM: 0.8, depthM: 0.6 },
    ],
    ports: [
      { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
      { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
    ],
  };
}
