/**
 * EBATT-623 (ENCLSRV, D3/DP3): the equipment cabinet's keep-out zone. The enclosures are placed around it,
 * never inside it. A floor cabinet's front is the validator's own rule (DP3: its largest wall clearance), not a
 * re-implementation of it. Pure: no D1, no KV.
 */
import { computeWallClearances, sortedDirections, type Direction } from "./clearance-validator";
import { IEEE_484 } from "./constants";
import { WALL_CABINET_SIDE_CLEARANCE_M, wallUnitWorkingSpaceM, type WallUnitFront } from "./wall-mount-rules";
import type { BatteryPlacement } from "./schemas";
import type { ObstacleRect } from "./obstacle-placement";

const OPPOSITE: Record<Direction, Direction> = { north: "south", south: "north", east: "west", west: "east" };

/**
 * A floor unit's front, as checkPlacementIEEE484 picks it: the direction of its largest wall clearance.
 * @param p - The floor unit's placement
 * @param room - Room extent: length along x, width along y (m)
 */
export function floorUnitFront(p: BatteryPlacement, room: { length: number; width: number }): Direction {
  return sortedDirections(computeWallClearances(p, room.length, room.width))[0].dir;
}

/**
 * D3: the cabinet's keep-out zone, which includes its footprint, clamped to the room.
 * @param cabinet - The equipment cabinet's placement
 * @param room - Room extent: length along x, width along y (m)
 * @param systemVoltage - System DC voltage (V); sets the front working space
 * @param wallFront - The wall cabinet's front, or null for a floor cabinet
 */
export function equipmentKeepOut(
  cabinet: BatteryPlacement, room: { length: number; width: number }, systemVoltage: number,
  wallFront: WallUnitFront | null,
): ObstacleRect {
  const front = wallFront ?? floorUnitFront(cabinet, room);
  const side = wallFront ? WALL_CABINET_SIDE_CLEARANCE_M : IEEE_484.MAINTENANCE_ACCESS;
  const m: Record<Direction, number> = { north: side, south: side, east: side, west: side };
  m[OPPOSITE[front]] = wallFront ? 0 : IEEE_484.MAINTENANCE_ACCESS; // a wall cabinet's rear is on the wall
  m[front] = wallUnitWorkingSpaceM(systemVoltage);                   // max(IEEE 484 914 mm, NEC 480 band)
  const x0 = Math.max(0, cabinet.x - m.west);
  const x1 = Math.min(room.length, cabinet.x + cabinet.width + m.east);
  const y0 = Math.max(0, cabinet.y - m.south);
  const y1 = Math.min(room.width, cabinet.y + cabinet.depth + m.north);
  return { x: x0, y: y0, width: x1 - x0, depth: y1 - y0 };
}
