// measurement.test.ts — EBATT-310 Sprint 1 (T1–T6). Pure functions, no mocks.
// NamedNode fixtures are plain object literals — the type exists precisely to
// keep the filter side of these tests three-free (spec §4.1).
import { describe, it, expect } from "vitest";
import { Quaternion, Vector3 } from "three";
import {
  MEASURE_CLICK_MAX_DELTA_PX,
  ROOM_FLOOR_NAME,
  acceptMeasureIntersection,
  distanceMm,
  nextMeasurementId,
  pickMeasurePoint,
  segmentFrame,
  type Measurement,
  type MeasurePoint,
  type NamedNode,
} from "../measurement";

/** Leaf-to-root node chain: chain("a", "b") is node "a" whose parent is "b". */
function chain(leafName: string, ...ancestorNames: string[]): NamedNode {
  const parent = ancestorNames.reduceRight<NamedNode | null>(
    (acc, name) => ({ name, parent: acc }),
    null,
  );
  return { name: leafName, parent };
}

/** Local +X transformed by a SegmentFrame quaternion — the direction the
 *  segment-aligned DimensionAnnotation group actually measures along (D1). */
function mappedX(quaternion: [number, number, number, number]): Vector3 {
  return new Vector3(1, 0, 0).applyQuaternion(new Quaternion(...quaternion));
}

const RACK_IDS: ReadonlySet<string> = new Set(["rack-1"]);

describe("segmentFrame", () => {
  it("should yield the identity quaternion, exact midpoint and length for a +X segment", () => {
    const frame = segmentFrame([1, 0, 2], [3, 0, 2]);
    const [qx, qy, qz, qw] = frame.quaternion;
    expect(Math.abs(qx)).toBeLessThan(1e-9);
    expect(Math.abs(qy)).toBeLessThan(1e-9);
    expect(Math.abs(qz)).toBeLessThan(1e-9);
    expect(Math.abs(qw - 1)).toBeLessThan(1e-9);
    expect(frame.midpoint).toEqual([2, 0, 2]);
    expect(frame.lengthM).toBe(2);
  });

  it("should map local +X onto a +Z segment direction", () => {
    const frame = segmentFrame([0, 0, 0], [0, 0, 2]);
    expect(mappedX(frame.quaternion).distanceTo(new Vector3(0, 0, 1))).toBeLessThan(1e-9);
    expect(frame.midpoint).toEqual([0, 0, 1]);
    expect(frame.lengthM).toBe(2);
  });

  it("should map local +X onto a +Y segment direction", () => {
    const frame = segmentFrame([1, 1, 1], [1, 3, 1]);
    expect(mappedX(frame.quaternion).distanceTo(new Vector3(0, 1, 0))).toBeLessThan(1e-9);
  });

  it("should return lengthM 0 and keep the identity quaternion for identical points", () => {
    const p: MeasurePoint = [1.5, 0, -2];
    const frame = segmentFrame(p, p);
    expect(frame.lengthM).toBe(0);
    expect(frame.quaternion).toEqual([0, 0, 0, 1]);
    expect(frame.midpoint).toEqual(p);
  });

  it("should still map +X onto the segment line for a reversed (-X) segment", () => {
    const frame = segmentFrame([3, 0, 0], [1, 0, 0]);
    expect(mappedX(frame.quaternion).distanceTo(new Vector3(-1, 0, 0))).toBeLessThan(1e-9);
  });
});

describe("distanceMm", () => {
  it("should return 914 for a 0.914 m span and 5000 for a 3-4-5 triangle in 3D", () => {
    expect(distanceMm([0, 0, 0], [0.914, 0, 0])).toBeCloseTo(914, 9);
    expect(distanceMm([0, 0, 0], [0, 3, 4])).toBeCloseTo(5000, 9);
  });
});

describe("acceptMeasureIntersection", () => {
  it("should accept floor and rackId ancestors and reject walls, grid, annotation and measurement names", () => {
    expect(acceptMeasureIntersection(chain(ROOM_FLOOR_NAME), RACK_IDS)).toBe(true);
    expect(acceptMeasureIntersection(chain("", "rack-1"), RACK_IDS)).toBe(true);
    expect(acceptMeasureIntersection(chain("", "RoomEnvelope"), RACK_IDS)).toBe(false);
    expect(acceptMeasureIntersection(chain("Ground"), RACK_IDS)).toBe(false);
    // reject-before-accept: the annotation leaf rejects before the walk ever
    // reaches its accepting rack-1 ancestor (§2.4 self-exclusion).
    expect(acceptMeasureIntersection(chain("DimensionAnnotation-Line", "rack-1"), RACK_IDS)).toBe(false);
    expect(acceptMeasureIntersection(chain("MeasurementEndpoint-M1"), RACK_IDS)).toBe(false);
  });
});

describe("pickMeasurePoint", () => {
  const floorHit = { object: chain(ROOM_FLOOR_NAME), point: { x: 1, y: 0, z: 2 } };
  const wallHit = { object: chain("", "RoomEnvelope"), point: { x: 9, y: 9, z: 9 } };

  it("should return null for orbit drags above the delta gate and the point at the 5 px boundary", () => {
    expect(pickMeasurePoint([floorHit], RACK_IDS, 6)).toBeNull();
    expect(pickMeasurePoint([floorHit], RACK_IDS, MEASURE_CLICK_MAX_DELTA_PX)).toEqual([1, 0, 2]);
  });

  it("should scan past rejected hits to the first accepted point and return null when all reject", () => {
    expect(pickMeasurePoint([wallHit, floorHit], RACK_IDS, 5)).toEqual([1, 0, 2]);
    const groundHit = { object: chain("Ground"), point: { x: 0, y: 0, z: 0 } };
    expect(pickMeasurePoint([wallHit, groundHit], RACK_IDS, 5)).toBeNull();
  });
});

describe("nextMeasurementId", () => {
  const m = (id: string): Measurement => ({ id, a: [0, 0, 0], b: [1, 0, 0] });

  it("should allocate max+1, never reuse deleted ids, and ignore malformed ids", () => {
    expect(nextMeasurementId([])).toBe("M1");
    expect(nextMeasurementId([m("M1"), m("M2"), m("M3")])).toBe("M4");
    expect(nextMeasurementId([m("M1"), m("M3")])).toBe("M4");
    expect(nextMeasurementId([m("MX"), m("M2")])).toBe("M3");
  });
});
