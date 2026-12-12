import { Quaternion, Vector3 } from "three";

export type MeasurePoint = [number, number, number];

export type Measurement = {
  /** "M1", "M2", … — the label text and mesh-name suffix. Never reused in-session. */
  id: string;
  a: MeasurePoint;
  b: MeasurePoint;
};

/** Floor mesh name added to RoomEnvelope in Sprint 2. */
export const ROOM_FLOOR_NAME = "RoomEnvelope-Floor";
/** Everything this feature renders is named Measurement* and is never pickable. */
export const MEASUREMENT_NAME_PREFIX = "Measurement";
/** The existing annotation stack's name prefix (Lines/Label/group) — never pickable. */
const DIMENSION_ANNOTATION_PREFIX = "DimensionAnnotation";

/** R3F click events whose pointer travelled further are orbit drags, not picks. */
export const MEASURE_CLICK_MAX_DELTA_PX = 5;
/** Pairs shorter than this are click jitter and are dropped. */
export const MIN_MEASUREMENT_LENGTH_M = 0.005;
export const MEASURE_COLOR = "#f59e0b"; // amber — distinct from white cabinet dims / green clearance
export const MEASURE_ENDPOINT_RADIUS_M = 0.025;
export const MEASURE_LINE_OFFSET_M = 0.06;
export const MEASURE_TEXT_SIZE = 0.08;

export function distanceMm(a: MeasurePoint, b: MeasurePoint): number {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz) * 1000;
}

export type SegmentFrame = {
  midpoint: MeasurePoint;
  /** Rotates local +X onto the a→b direction; [x, y, z, w]. */
  quaternion: [number, number, number, number];
  lengthM: number;
};

const X_AXIS = new Vector3(1, 0, 0);

/**
 * Frame for mounting an axis-aligned DimensionAnnotation along an arbitrary
 * segment: group at the midpoint, local +X along a→b, so `dimension="width"`
 * with `objectSize=[lengthM,0,0]` measures the segment (D1).
 * For b ≈ -a direction (180°), setFromUnitVectors picks a deterministic
 * perpendicular axis — orientation of the offset side may flip; cosmetic only.
 */
export function segmentFrame(a: MeasurePoint, b: MeasurePoint): SegmentFrame {
  const dir = new Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const lengthM = dir.length();
  const q = new Quaternion();
  if (lengthM > 0) q.setFromUnitVectors(X_AXIS, dir.normalize());
  return {
    midpoint: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2],
    quaternion: [q.x, q.y, q.z, q.w],
    lengthM,
  };
}

/** Structural subset of THREE.Object3D the filter needs (keeps tests three-free). */
export type NamedNode = { name: string; parent: NamedNode | null };

/** §2.4 whitelist: floor or rackId-named ancestor accepts; annotation/measurement
 *  name prefixes reject; everything else (walls, grid, decals, markers) rejects. */
export function acceptMeasureIntersection(
  object: NamedNode,
  rackIds: ReadonlySet<string>,
): boolean {
  for (let node: NamedNode | null = object; node; node = node.parent) {
    if (node.name.startsWith(DIMENSION_ANNOTATION_PREFIX)) return false;
    if (node.name.startsWith(MEASUREMENT_NAME_PREFIX)) return false;
    if (node.name === ROOM_FLOOR_NAME || rackIds.has(node.name)) return true;
  }
  return false;
}

/** Scan distance-sorted intersections for the first measurable hit (§2.4);
 *  null for orbit drags (delta gate) and misses. The whole click policy lives
 *  here so MeasureGroup's handler is a one-liner and this stays unit-tested. */
export function pickMeasurePoint(
  intersections: ReadonlyArray<{ object: NamedNode; point: { x: number; y: number; z: number } }>,
  rackIds: ReadonlySet<string>,
  deltaPx: number,
): MeasurePoint | null {
  if (deltaPx > MEASURE_CLICK_MAX_DELTA_PX) return null;
  const hit = intersections.find((i) => acceptMeasureIntersection(i.object, rackIds));
  return hit ? [hit.point.x, hit.point.y, hit.point.z] : null;
}

/** Max numeric suffix + 1 — ids stay unique after deletions (nextPortId precedent,
 *  vent-port-geometry.ts). [] → "M1"; [M1, M3] → "M4". */
export function nextMeasurementId(existing: readonly Measurement[]): string {
  const max = existing.reduce((acc, m) => {
    const n = Number(m.id.replace(/^M/, ""));
    return Number.isFinite(n) && n > acc ? n : acc;
  }, 0);
  return `M${max + 1}`;
}
