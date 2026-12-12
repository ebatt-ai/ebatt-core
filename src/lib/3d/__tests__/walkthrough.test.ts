// walkthrough.test.ts — EBATT-311 Sprint 1 (T1–T7). Pure functions, no mocks,
// no three import, no jsdom (vitest environment is node).
import { describe, it, expect } from "vitest";
import type { PositionedCabinet } from "../spatial-bridge";
import {
  AABB_MARGIN_M,
  EYE_HEIGHT_M,
  WALL_MARGIN_M,
  cabinetAabbs,
  clampWalkMove,
  eyeHeight,
  spawnPose,
  type RoomDims,
  type WalkAabb,
  type WalkPoint,
} from "../walkthrough";

/** Minimal PositionedCabinet-shaped fixture — only the fields cabinetAabbs
 *  reads carry real values; the rest is stubbed once here. */
function cab(
  x: number,
  z: number,
  width: number,
  depth: number,
  rotation = 0,
): PositionedCabinet {
  return {
    kind: "cabinet",
    position: { x, y: 0, z },
    rotation,
    data: { cabinet: { width, depth, height: 2 } } as PositionedCabinet["data"],
    isCompliant: true,
    violations: [],
    rackId: "rack-1",
    batteryCount: 0,
  };
}

const ROOM: RoomDims = { length: 6, width: 4, height: 3 };

/** Same strict-inequality inside test the module uses (Decision D2). */
function insideAny(p: WalkPoint, aabbs: readonly WalkAabb[]): boolean {
  return aabbs.some((b) => p.x > b.minX && p.x < b.maxX && p.z > b.minZ && p.z < b.maxZ);
}

describe("eyeHeight", () => {
  it("should return 1.7 for standard room heights", () => {
    expect(eyeHeight(3)).toBe(EYE_HEIGHT_M);
    expect(eyeHeight(2.5)).toBe(EYE_HEIGHT_M);
  });

  it("should reduce to roomHeight - EYE_HEADROOM_M in low rooms", () => {
    expect(eyeHeight(1.8)).toBeCloseTo(1.6, 10);
  });

  it("should floor at 0.5 for degenerate room heights", () => {
    expect(eyeHeight(0.6)).toBe(0.5);
    expect(eyeHeight(0)).toBe(0.5);
  });
});

describe("cabinetAabbs", () => {
  it("should grow an unrotated footprint by AABB_MARGIN_M on all sides", () => {
    const [box] = cabinetAabbs([cab(2, 1, 0.6, 0.8)]);
    expect(box.minX).toBeCloseTo(1.55, 10);
    expect(box.maxX).toBeCloseTo(2.45, 10);
    expect(box.minZ).toBeCloseTo(0.45, 10);
    expect(box.maxZ).toBeCloseTo(1.55, 10);
  });

  it("should swap X/Z extents for rotation = pi/2", () => {
    const [box] = cabinetAabbs([cab(2, 1, 0.6, 0.8, Math.PI / 2)]);
    expect((box.maxX - box.minX) / 2).toBeCloseTo(0.4 + AABB_MARGIN_M, 10);
    expect((box.maxZ - box.minZ) / 2).toBeCloseTo(0.3 + AABB_MARGIN_M, 10);
  });

  it("should skip units with non-finite or non-positive dims (BUG-FIX-145 class)", () => {
    const boxes = cabinetAabbs([
      cab(0, 0, 0, 0.8),
      cab(1, 1, 0.6, Number.NaN),
      cab(2, 1, 0.6, 0.8),
    ]);
    expect(boxes).toHaveLength(1);
    expect(boxes[0].minX).toBeCloseTo(1.55, 10);
  });
});

describe("spawnPose", () => {
  it("should spawn at south-centre with target at room centre at eye height", () => {
    const { position, target } = spawnPose(ROOM, []);
    expect(position).toEqual({ x: 0, z: 1 });
    expect(target).toEqual([0, EYE_HEIGHT_M, 0]);
  });

  it("should fall forward to the next collision-free candidate when south-centre is blocked", () => {
    const aabbs: WalkAabb[] = [{ minX: -0.5, maxX: 0.5, minZ: 0.5, maxZ: 1.5 }];
    const { position } = spawnPose(ROOM, aabbs);
    expect(position).not.toEqual({ x: 0, z: 1 });
    expect(Math.abs(position.x)).toBeLessThanOrEqual(ROOM.length / 2 - WALL_MARGIN_M);
    expect(Math.abs(position.z)).toBeLessThanOrEqual(ROOM.width / 2 - WALL_MARGIN_M);
    expect(insideAny(position, aabbs)).toBe(false);
  });
});

describe("clampWalkMove", () => {
  it("should clamp to all four walls at +/-(dim/2 - WALL_MARGIN_M)", () => {
    const origin: WalkPoint = { x: 0, z: 0 };
    expect(clampWalkMove(origin, { x: 100, z: 0 }, ROOM, []).x).toBeCloseTo(2.7, 10);
    expect(clampWalkMove(origin, { x: -100, z: 0 }, ROOM, []).x).toBeCloseTo(-2.7, 10);
    expect(clampWalkMove(origin, { x: 0, z: 100 }, ROOM, []).z).toBeCloseTo(1.7, 10);
    expect(clampWalkMove(origin, { x: 0, z: -100 }, ROOM, []).z).toBeCloseTo(-1.7, 10);
  });

  it("should stop at an AABB face on head-on approach", () => {
    const aabbs: WalkAabb[] = [{ minX: 1, maxX: 2, minZ: -1, maxZ: 1 }];
    const next = clampWalkMove({ x: 0.5, z: 0 }, { x: 0.6, z: 0 }, ROOM, aabbs);
    expect(next).toEqual({ x: 0.5, z: 0 });
  });

  it("should keep the tangential component when moving diagonally into a face (stop-and-slide)", () => {
    const aabbs: WalkAabb[] = [{ minX: 1, maxX: 2, minZ: -1, maxZ: 1 }];
    const next = clampWalkMove({ x: 0.5, z: 0 }, { x: 0.6, z: 0.3 }, ROOM, aabbs);
    expect(next.x).toBe(0.5);
    expect(next.z).toBeCloseTo(0.3, 10);
  });

  it("should not throw or produce NaN from a start inside an AABB; out is permitted, deeper reverts", () => {
    const aabbs: WalkAabb[] = [{ minX: -1, maxX: 1, minZ: -1, maxZ: 1 }];
    const inside: WalkPoint = { x: 0, z: 0 };
    const deeper = clampWalkMove(inside, { x: 0.2, z: 0 }, ROOM, aabbs);
    expect(deeper).toEqual({ x: 0, z: 0 });
    const out = clampWalkMove(inside, { x: 1.5, z: 0 }, ROOM, aabbs);
    expect(out.x).toBeCloseTo(1.5, 10);
    expect(out.z).toBe(0);
    for (const p of [deeper, out]) {
      expect(Number.isFinite(p.x)).toBe(true);
      expect(Number.isFinite(p.z)).toBe(true);
    }
  });
});
