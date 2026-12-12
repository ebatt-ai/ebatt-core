/**
 * Walk-through movement/collision math (EBATT-311, spec §4.1).
 * Pure math — no Three.js imports. The spatial-bridge import below is
 * type-only (erased at compile time), keeping this module Node-testable.
 */
import type { PositionedCabinet } from "./spatial-bridge";

/** Standing eye height (FR-305). */
export const EYE_HEIGHT_M = 1.7;
/** Headroom kept below the ceiling in low rooms. */
export const EYE_HEADROOM_M = 0.2;
/** Walking speed. */
export const MOVE_SPEED_MPS = 2.0;
/** Camera keep-out from walls. */
export const WALL_MARGIN_M = 0.3;
/** Camera keep-out grown around each footprint box. */
export const AABB_MARGIN_M = 0.15;

/** Absolute floor for the camera height in degenerate rooms. */
const MIN_EYE_HEIGHT_M = 0.5;
/** Spawn candidates sit this far inside each wall (south-centre AND corners). */
const SPAWN_INSET_M = 1.0;

export type WalkPoint = { x: number; z: number };
export type WalkAabb = { minX: number; maxX: number; minZ: number; maxZ: number };
export type RoomDims = { length: number; width: number; height: number };

/** min(EYE_HEIGHT_M, roomHeight - EYE_HEADROOM_M), floored at 0.5. */
export function eyeHeight(roomHeight: number): number {
  return Math.max(MIN_EYE_HEIGHT_M, Math.min(EYE_HEIGHT_M, roomHeight - EYE_HEADROOM_M));
}

/**
 * Floor-plane keep-out boxes for every placed unit (cabinets AND open racks —
 * data.cabinet.width/depth carry the rack footprint too; height is irrelevant,
 * a 1.2 m rack still blocks a walking body). Skips units with non-finite or
 * non-positive dims (the BUG-FIX-145 guard, SpatialCabinet.tsx L49–64).
 * Rotation handled by rotated extents ex = |hw·cosθ| + |hd·sinθ| (exact for
 * the 0 | π/2 values spatial-bridge emits, conservative for anything else).
 */
export function cabinetAabbs(cabinets: readonly PositionedCabinet[]): WalkAabb[] {
  const out: WalkAabb[] = [];
  for (const c of cabinets) {
    const w = c.data.cabinet.width;
    const d = c.data.cabinet.depth;
    if (!Number.isFinite(w) || w <= 0 || !Number.isFinite(d) || d <= 0) continue;
    const hw = w / 2;
    const hd = d / 2;
    const theta = c.rotation;
    const ex = Math.abs(hw * Math.cos(theta)) + Math.abs(hd * Math.sin(theta)) + AABB_MARGIN_M;
    const ez = Math.abs(hw * Math.sin(theta)) + Math.abs(hd * Math.cos(theta)) + AABB_MARGIN_M;
    out.push({
      minX: c.position.x - ex,
      maxX: c.position.x + ex,
      minZ: c.position.z - ez,
      maxZ: c.position.z + ez,
    });
  }
  return out;
}

/** Deterministic entry pose: first collision-free candidate among
 *  south-centre (0, width/2 − 1.0), room centre, then the four inset corners;
 *  falls back to south-centre. Target is room centre at eye height. */
export function spawnPose(
  room: RoomDims,
  aabbs: readonly WalkAabb[],
): { position: WalkPoint; target: [number, number, number] } {
  const maxX = room.length / 2 - WALL_MARGIN_M;
  const maxZ = room.width / 2 - WALL_MARGIN_M;
  // Decision D2: same strict inequalities as clampWalkMove's `blocked` — a
  // point exactly on an AABB face is NOT inside.
  const insideAabb = (p: WalkPoint): boolean =>
    aabbs.some((b) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ);

  const southCentre: WalkPoint = { x: 0, z: room.width / 2 - SPAWN_INSET_M };
  const cx = room.length / 2 - SPAWN_INSET_M;
  const cz = room.width / 2 - SPAWN_INSET_M;
  // Decision D1: corner inset 1.0 m (matching south-centre), deterministic
  // order SW, SE, NW, NE — south candidates first, nearest the default
  // spawn wall (south = +Z per the RoomEnvelope convention).
  const candidates: WalkPoint[] = [
    southCentre,
    { x: 0, z: 0 },
    { x: -cx, z: cz },
    { x: cx, z: cz },
    { x: -cx, z: -cz },
    { x: cx, z: -cz },
  ];
  const position =
    candidates.find(
      (p) => Math.abs(p.x) <= maxX && Math.abs(p.z) <= maxZ && !insideAabb(p),
    ) ?? southCentre;
  return { position, target: [0, eyeHeight(room.height), 0] };
}

/** Wall clamp + stop-and-slide against AABBs, axis-separated (X then Z) so
 *  contact with a face preserves the tangential component. */
export function clampWalkMove(
  current: WalkPoint,
  delta: WalkPoint,
  room: RoomDims,
  aabbs: readonly WalkAabb[],
): WalkPoint {
  const maxX = room.length / 2 - WALL_MARGIN_M;
  const maxZ = room.width / 2 - WALL_MARGIN_M;
  const clamp = (v: number, lo: number, hi: number): number =>
    Math.min(Math.max(v, lo), hi);
  const blocked = (x: number, z: number): boolean =>
    aabbs.some((b) => x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ);

  // Axis-separated: resolve X first, then Z, so hitting a face keeps the
  // tangential component (stop-and-slide, Decision 5(a)).
  let x = clamp(current.x + delta.x, -maxX, maxX);
  if (blocked(x, current.z)) x = current.x;
  let z = clamp(current.z + delta.z, -maxZ, maxZ);
  if (blocked(x, z)) z = current.z;
  return { x, z };
}
