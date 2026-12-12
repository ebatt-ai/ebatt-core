/**
 * Tests for the wall-mount layout engine and the additive optimize option (EBATT-614 Sprint 2).
 */
import { describe, it, expect } from "vitest";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { intrudesWallUnitZone } from "@/lib/spatial/wall-mount-rules";
import { firstUnitSchema, optimizationInputSchema, type BatteryPlacement } from "@/lib/spatial/schemas";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import type { LayoutCandidate, LayoutOptimizationInput } from "@/lib/spatial/types";

/** wall-12u-600 slot as equipmentSlotM(wall-12u-600) returns it (0.6 x 0.45 x 1.8834 m). Literals, so this
 *  spatial test does not import src/lib/3d. */
const SLOT = { batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 1.8834 };
const MM = 0.001;

function makeInput(length: number, width: number, batteryCount = 1, systemVoltage = 48): LayoutOptimizationInput {
  return { room: { length, width, height: 3, doors: [], obstacles: [] }, ...SLOT, batteryCount, systemVoltage };
}

const rotated = (c: LayoutCandidate): boolean => c.effectiveRackWidth !== SLOT.batteryWidth;

const placementOf = (c: LayoutCandidate, i: number): BatteryPlacement => ({
  x: c.positions[i].x, y: c.positions[i].y, width: c.effectiveRackWidth, depth: c.effectiveRackDepth,
  height: SLOT.batteryHeight,
});

const comparable = (v: ClearanceViolation, shift: number): object => ({
  type: v.type, direction: v.direction, requiredClearance: v.requiredClearance,
  actualClearance: v.actualClearance, placementIndex: v.placementIndex - shift,
});

describe("optimizeWallMountLayout", () => {
  it.each([[5, 4], [2.4, 2.0], [8, 3]])(
    "should hang a single cabinet rear-flush with front and side clearance in a %sm x %sm room",
    (length, width) => {
      const best = optimizeWallMountLayout(makeInput(length, width)).bestCandidate;
      expect(best).not.toBeNull();
      const c = best as LayoutCandidate;
      const p = c.positions[0];
      const turned = rotated(c);
      expect(Math.abs(turned ? p.x : p.y)).toBeLessThanOrEqual(MM);
      const front = turned ? length - c.effectiveRackWidth : width - c.effectiveRackDepth;
      expect(front).toBeGreaterThanOrEqual(0.914);
      const sides = turned ? [p.y, width - (p.y + c.effectiveRackDepth)] : [p.x, length - (p.x + c.effectiveRackWidth)];
      for (const gap of sides) expect(gap).toBeGreaterThanOrEqual(0.1 - MM);
      const own = c.violations.filter((v) => v.placementIndex === 0);
      expect(own.some((v) => v.type === "maintenance_access" || v.type === "aisle_width")).toBe(false);
      expect(c.isValid).toBe(true);
    },
  );

  it("should face every cabinet into the room from the y = 0 or x = 0 wall", () => {
    const { candidates } = optimizeWallMountLayout(makeInput(5, 4));
    expect(candidates).toHaveLength(2);
    for (const c of candidates) {
      if (c.effectiveRackWidth === 0.6) expect(c.positions[0].y).toBe(0);
      if (c.effectiveRackWidth === 0.45) expect(c.positions[0].x).toBe(0);
    }
    expect(new Set(candidates.map((c) => c.effectiveRackWidth))).toEqual(new Set([0.6, 0.45]));
  });

  it("should take overflow floor units and their violations from the battery engine unchanged", () => {
    const input = makeInput(5, 4, 3);
    const wall = optimizeWallMountLayout(input);
    const floor = optimizeLayout({ ...input, batteryCount: 2 });
    expect(wall.candidates.length).toBeGreaterThanOrEqual(1);
    expect(wall.bestCandidate?.positions).toHaveLength(3);
    for (const c of wall.candidates) {
      // layout-N was built from seed N−1 of the battery engine's (sorted) candidates.
      const seed = floor.candidates[Number(c.id.replace("layout-", "")) - 1];
      // The battery engine also returns partial candidates (an L_SHAPED seed places 1 of 2 here); the wall
      // engine carries them through unchanged, so a candidate holds the cabinet plus the seed's own units.
      expect(c.positions).toHaveLength(1 + seed.positions.length);
      const front = rotated(c) ? "east" : "north";
      for (let i = 1; i < c.positions.length; i++) {
        expect(intrudesWallUnitZone(placementOf(c, 0), front, placementOf(c, i), 48)).toBe(false);
      }
      expect(c.positions.slice(1).map(({ x, y }) => ({ x, y }))).toEqual(seed.positions.map(({ x, y }) => ({ x, y })));
      expect(c.violations.filter((v) => v.placementIndex >= 1).map((v) => comparable(v, 1)))
        .toEqual(seed.violations.map((v) => comparable(v, 0)));
    }
  });

  it("should flag the NEC 480 front shortfall at 400V and rank the quarter-turned cabinet first", () => {
    const { candidates, bestCandidate } = optimizeWallMountLayout(makeInput(5, 1.4, 1, 400));
    const flat = candidates.find((c) => !rotated(c)) as LayoutCandidate;
    const turned = candidates.find(rotated) as LayoutCandidate;
    const own = flat.violations.filter((v) => v.placementIndex === 0);
    expect(own).toHaveLength(1);
    expect(own[0]).toMatchObject({ type: "working_space", standard: "NEC-480", requiredClearance: 1.219 });
    expect(flat.isValid).toBe(false);
    expect(turned.positions[0].x).toBeCloseTo(0, 3);
    expect(turned.positions[0].y).toBeCloseTo(0.7, 3);
    expect(turned.isValid).toBe(true);
    expect(bestCandidate?.effectiveRackWidth).toBe(0.45);
  });

  it("should return no candidates when the slot fits neither orientation", () => {
    const result = optimizeWallMountLayout(makeInput(0.5, 0.4));
    expect(result.candidates).toEqual([]);
    expect(result.bestCandidate).toBeNull();
  });
});

describe("optimizationInputSchema firstUnit", () => {
  const body = { room: { length: 5, width: 4, height: 3 }, ...SLOT, batteryCount: 1, systemVoltage: 48 };

  it("should accept only an absent key or { mount: 'wall' }", () => {
    expect("firstUnit" in optimizationInputSchema.parse(body)).toBe(false);
    expect(optimizationInputSchema.parse({ ...body, firstUnit: { mount: "wall" } }).firstUnit).toEqual({ mount: "wall" });
    expect(optimizationInputSchema.safeParse({ ...body, firstUnit: { mount: "floor" } }).success).toBe(false);
    expect(optimizationInputSchema.safeParse({ ...body, firstUnit: { mount: "wall", x: 1 } }).success).toBe(false);
    expect(firstUnitSchema.parse({ mount: "wall" })).toEqual({ mount: "wall" });
    expect(firstUnitSchema.safeParse({ mount: "floor" }).success).toBe(false);
    expect(firstUnitSchema.safeParse({ mount: "wall", x: 1 }).success).toBe(false);
  });

  it("should leave the battery engine's result unchanged by the key", () => {
    const withKey = optimizationInputSchema.parse({ ...body, batteryCount: 3, firstUnit: { mount: "wall" } });
    const without = optimizationInputSchema.parse({ ...body, batteryCount: 3 });
    expect(optimizeLayout(withKey)).toEqual(optimizeLayout(without));
  });
});
