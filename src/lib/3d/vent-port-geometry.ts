/**
 * Pure wall↔world coordinate math for ventilation ports in the 3D design surface.
 *
 * Coordinate contract (EBATT-247 §2): mirrors resolveWallPosition
 * (h2-visualization/zone-calculator.ts) so plan glyphs and GA plan dims agree.
 * 2D room space: x ∈ [0, length], y ∈ [0, width]; North wall at y = width,
 * South at y = 0, East at x = length, West at x = 0.
 * 3D room space (RoomEnvelope): room centered at origin, length → world X,
 * width → world Z, Y up. Mapping: worldX = offset2D − length/2,
 * worldZ = width/2 − offset2D.
 *
 * No React, no Three.js — consumed by markers (Sprint 2), wall placement
 * (Sprint 3), and studio wiring (Sprint 5).
 */
import type {
  VentilationPort,
  WallPosition,
  PortType,
} from "../h2-visualization/types";
import { clampPortOffsetM } from "@/lib/drawings/vent-port-clamp";

/** Room dimensions in metres (length → X, width → Z, height → Y). */
export interface Room3D {
  length: number;
  width: number;
  height: number;
}

/** World-space position in metres. */
export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** Default mounting height (metres) for inlets without an explicit heightM. */
export const DEFAULT_INLET_HEIGHT_M = 0.3;

/** Default mounting height (metres) for outlets: 0.3 m below the ceiling. */
export const outletHeightM = (roomHeight: number): number =>
  Math.max(0, roomHeight - 0.3);

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

/** Wall + offset (+ heightM) → world position for marker placement. */
export function wallPortToWorld(port: VentilationPort, room: Room3D): Vec3 {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const y =
    port.heightM ??
    (port.type === "inlet" ? DEFAULT_INLET_HEIGHT_M : outletHeightM(room.height));
  switch (port.wall) {
    case "north":
      return { x: port.offset - halfL, y, z: -halfW };
    case "south":
      return { x: port.offset - halfL, y, z: halfW };
    case "east":
      return { x: halfL, y, z: halfW - port.offset };
    case "west":
      return { x: -halfL, y, z: halfW - port.offset };
  }
}

/** Outward-facing wall normal in world space (points away from room interior). */
export function wallOutwardNormal(wall: WallPosition): Vec3 {
  switch (wall) {
    case "north":
      return { x: 0, y: 0, z: -1 };
    case "south":
      return { x: 0, y: 0, z: 1 };
    case "east":
      return { x: 1, y: 0, z: 0 };
    case "west":
      return { x: -1, y: 0, z: 0 };
  }
}

/** Inverse of wallPortToWorld: a raycast hit on a known wall → a VentilationPort. */
export function worldHitToPort(
  hit: Vec3,
  wall: WallPosition,
  room: Room3D,
  type: PortType,
  id: string,
): VentilationPort {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const offset =
    wall === "north" || wall === "south"
      ? clamp(hit.x + halfL, 0, room.length)
      : clamp(halfW - hit.z, 0, room.width);
  return { id, wall, type, offset, heightM: clamp(hit.y, 0, room.height) };
}

/**
 * EN 50272-2 cross-flow seed: inlet low on the longest wall, outlet high on
 * the opposite wall, both at the wall midpoint. v1 ignores cabinet occupancy
 * (spec gate-review decision — refinement deferred to P05); the result is an
 * operator-adjustable suggestion. length === width ties break length-dominant.
 */
export function autoPlacePorts(
  room: Room3D,
  idBase: string,
): [VentilationPort, VentilationPort] {
  const lengthDominant = room.length >= room.width;
  const inletWall: WallPosition = lengthDominant ? "south" : "west";
  const outletWall: WallPosition = lengthDominant ? "north" : "east";
  const offset = lengthDominant ? room.length / 2 : room.width / 2;
  return [
    {
      id: `${idBase}-1`,
      wall: inletWall,
      offset,
      type: "inlet",
      heightM: DEFAULT_INLET_HEIGHT_M,
    },
    {
      id: `${idBase}-2`,
      wall: outletWall,
      offset,
      type: "outlet",
      heightM: outletHeightM(room.height),
    },
  ];
}

/** Stable display tag "V1".."Vn" by index. */
export function portTag(index: number): string {
  return `V${index + 1}`;
}

/** Next "port-N" id (N ≥ 1) not colliding with the given set. */
export function nextPortId(ports: VentilationPort[]): string {
  const existing = new Set(ports.map((p) => p.id));
  let n = 1;
  while (existing.has(`port-${n}`)) n += 1;
  return `port-${n}`;
}

/** A room field as the studio form holds it: strings that may be empty or half-typed. */
export interface SeedRoomForm {
  roomLength: string | number;
  roomWidth: string | number;
  roomHeight: string | number;
}

/** A project's saved room; its fields are nullable (schemas.ts roomDimensionsSchema). */
export interface SeedRoomProjectDims {
  lengthM?: number | null;
  widthM?: number | null;
  heightM?: number | null;
}

function positive(v: string | number | null | undefined): number | null {
  const n = typeof v === "number" ? v : Number.parseFloat(v ?? "");
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * EBATT-813 (D1): the room a new project's ports are seeded in — the room the form shows, so the
 * seed matches the walls the user sees (INITIAL_FORM is 5 × 4 m; the old fallback was 10 × 8 m).
 * Falls back to the project's saved dimensions when the form pair is blank, then to the legacy
 * 10 × 8 × 3 fallback.
 */
export function resolveSeedRoom(form: SeedRoomForm, projectDims?: SeedRoomProjectDims | null): Room3D {
  const height = positive(form.roomHeight) ?? positive(projectDims?.heightM) ?? 3;
  const formLength = positive(form.roomLength);
  const formWidth = positive(form.roomWidth);
  if (formLength !== null && formWidth !== null) return { length: formLength, width: formWidth, height };
  const savedLength = positive(projectDims?.lengthM);
  const savedWidth = positive(projectDims?.widthM);
  if (savedLength !== null && savedWidth !== null) return { length: savedLength, width: savedWidth, height };
  return { length: 10, width: 8, height };
}

/** EBATT-813 (D1): every studio port pulled inside its wall (one rule with the drawings boundary). */
export function clampVentPorts(ports: readonly VentilationPort[], room: Room3D): VentilationPort[] {
  return ports.map((port) => {
    const offset = clampPortOffsetM(port.wall, port.offset, room);
    return offset === port.offset ? port : { ...port, offset };
  });
}
