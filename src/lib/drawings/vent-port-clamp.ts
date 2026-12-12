/**
 * vent-port-clamp.ts — EBATT-813 (D1)
 * One pure rule keeps a ventilation port inside its wall: at least half a vent symbol
 * (VENT_SYMBOL_HALF_MM, plan-labels.ts) from either end, so the GA-plan triangle never
 * overhangs the room. Applied where the studio commits a port (metres, VentilationPort.offset)
 * and at the drawings request boundary (metres, PlanVentPort.offsetM).
 * Pure: no React, no Three.js, no I/O, no Date.now()/Math.random(), so hashes stay stable.
 */
import type { PlanVentPort } from './project-room-plan';
import { VENT_SYMBOL_HALF_MM } from './plan-labels';

/** Half a vent symbol in mm (150): the minimum gap between a port and either wall end. */
export const PORT_WALL_INSET_MM = VENT_SYMBOL_HALF_MM;
/** The same inset in metres. */
export const PORT_WALL_INSET_M = PORT_WALL_INSET_MM / 1000;

/** The two room extents a port's offset is measured along, in metres. */
export interface PortRoomDims {
  length: number;
  width: number;
}

/** Length (m) of the wall a port sits on: N/S walls run along X (length), E/W along Z (width). */
export function wallLengthM(wall: PlanVentPort['wall'], room: PortRoomDims): number {
  return wall === 'north' || wall === 'south' ? room.length : room.width;
}

/** `offsetM` pulled into [PORT_WALL_INSET_M, wallLength − PORT_WALL_INSET_M]; the wall midpoint when the
 *  wall is shorter than the inset pair (an empty range has no in-range point). */
export function clampPortOffsetM(wall: PlanVentPort['wall'], offsetM: number, room: PortRoomDims): number {
  const lo = PORT_WALL_INSET_M;
  const hi = wallLengthM(wall, room) - PORT_WALL_INSET_M;
  if (lo > hi) return wallLengthM(wall, room) / 2;
  return Math.min(Math.max(offsetM, lo), hi);
}

/** `port` with its offset clamped; the same object when it is already in range (re-clamp is a no-op). */
export function clampPortToRoom(port: PlanVentPort, room: PortRoomDims): PlanVentPort {
  const offsetM = clampPortOffsetM(port.wall, port.offsetM, room);
  return offsetM === port.offsetM ? port : { ...port, offsetM };
}

/** The request-boundary form: every port of a room, clamped against its walls. */
export function clampPlanPortOffsets(ports: readonly PlanVentPort[], room: PortRoomDims): PlanVentPort[] {
  return ports.map((port) => clampPortToRoom(port, room));
}
