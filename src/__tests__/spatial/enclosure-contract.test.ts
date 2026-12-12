/**
 * Tests for the EBATT-623 Sprint 2 enclosure request contract (C1) and the equipment keep-out zone (D3, DP3).
 */
import { describe, it, expect } from "vitest";
import { optimizationInputSchema, type BatteryPlacement } from "@/lib/spatial/schemas";
import { equipmentKeepOut, floorUnitFront } from "@/lib/spatial/keep-out";
import { validateClearances } from "@/lib/spatial/clearance-validator";
import type { ObstacleRect } from "@/lib/spatial/obstacle-placement";

/** The equipment cabinet body: batteryWidth/Depth/Height describe the cabinet, batteryCount is 1 (C1). */
const BODY = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.3, batteryCount: 1, systemVoltage: 48,
};
const ENCL = { footprint: { width: 0.8, depth: 0.6, height: 2 }, count: 3 };
const ROOM_8x6 = { length: 8, width: 6 };

function placement(x: number, y: number, width = 0.6, depth = 0.5): BatteryPlacement {
  return { x, y, width, depth, height: 1.3 };
}

function expectRect(actual: ObstacleRect, expected: ObstacleRect): void {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
  expect(actual.width).toBeCloseTo(expected.width, 6);
  expect(actual.depth).toBeCloseTo(expected.depth, 6);
}

describe("optimizationInputSchema enclosures (EBATT-623 C1)", () => {
  it("should accept enclosures with batteryCount 1, with and without a wall first unit", () => {
    expect(optimizationInputSchema.parse({ ...BODY, enclosures: ENCL }).enclosures).toEqual(ENCL);
    const wall = optimizationInputSchema.parse({ ...BODY, enclosures: ENCL, firstUnit: { mount: "wall" } });
    expect(wall.enclosures).toEqual(ENCL);
    expect(wall.firstUnit).toEqual({ mount: "wall" });
  });

  it("should leave enclosures out of the parse output when it is absent", () => {
    expect("enclosures" in optimizationInputSchema.parse(BODY)).toBe(false);
  });

  it("should reject enclosures with batteryCount 2 on the batteryCount path", () => {
    const r = optimizationInputSchema.safeParse({ ...BODY, batteryCount: 2, enclosures: ENCL });
    expect(r.success).toBe(false);
    expect(r.error?.issues.some((i) => i.path.join(".") === "batteryCount")).toBe(true);
  });

  it.each([
    ["an unknown key in enclosures", { ...ENCL, extra: 1 }],
    ["an unknown key in footprint", { ...ENCL, footprint: { ...ENCL.footprint, extra: 1 } }],
    ["count 0", { ...ENCL, count: 0 }],
    ["count 2001 (> MAX_DESIGN_BATTERY_COUNT)", { ...ENCL, count: 2001 }],
    ["count 1.5", { ...ENCL, count: 1.5 }],
    ["a zero width", { ...ENCL, footprint: { ...ENCL.footprint, width: 0 } }],
    ["a negative width", { ...ENCL, footprint: { ...ENCL.footprint, width: -0.8 } }],
  ])("should reject %s", (_label, enclosures) => {
    expect(optimizationInputSchema.safeParse({ ...BODY, enclosures }).success).toBe(false);
  });
});

describe("equipmentKeepOut (EBATT-623 D3)", () => {
  it("should take a floor cabinet's front as its largest clearance and pad it with the working space", () => {
    const cab = placement(0.914, 0.914);
    expect(floorUnitFront(cab, ROOM_8x6)).toBe("east"); // east 6.486 > north 4.586
    expectRect(equipmentKeepOut(cab, ROOM_8x6, 48, null), { x: 0.304, y: 0.304, width: 2.124, depth: 1.72 });
  });

  it("should turn the front north when the room is 6 x 8", () => {
    const cab = placement(0.914, 0.914);
    const room = { length: 6, width: 8 };
    expect(floorUnitFront(cab, room)).toBe("north"); // north 6.586 > east 4.486
    const z = equipmentKeepOut(cab, room, 48, null);
    expect(z.y + z.depth).toBeCloseTo(1.414 + 0.914, 6);
    expectRect(z, { x: 0.304, y: 0.304, width: 1.82, depth: 2.024 });
  });

  it("should use the 1.524 m NEC 480 Condition-3 band as the front margin above 600 V", () => {
    const z = equipmentKeepOut(placement(0.914, 0.914), ROOM_8x6, 700, null);
    expect(z.x + z.width).toBeCloseTo(1.514 + 1.524, 6);
  });

  it("should give a wall cabinet a 0 rear margin and 0.1 m sides, clamped to the room", () => {
    expectRect(equipmentKeepOut(placement(7.3, 0, 0.6, 0.45), ROOM_8x6, 48, "north"),
      { x: 7.2, y: 0, width: 0.8, depth: 1.364 });
    expectRect(equipmentKeepOut(placement(0, 5.3, 0.45, 0.6), ROOM_8x6, 48, "east"),
      { x: 0, y: 5.2, width: 1.364, depth: 0.8 });
  });

  it("should clamp a cabinet within 0.3 m of two walls to the room", () => {
    const floor = equipmentKeepOut(placement(0.2, 0.2), ROOM_8x6, 48, null);
    expect(floor.x).toBe(0);
    expect(floor.y).toBe(0);
    expect(floor.x + floor.width).toBeLessThanOrEqual(8);
    expect(floor.y + floor.depth).toBeLessThanOrEqual(6);
    const wall = equipmentKeepOut(placement(7.35, 0, 0.6, 0.45), ROOM_8x6, 48, "north");
    expect(wall.x + wall.width).toBeCloseTo(8, 6);
    expectRect(wall, { x: 7.25, y: 0, width: 0.75, depth: 1.364 });
  });
});

describe("floorUnitFront parity with validateClearances (EBATT-623 DP3)", () => {
  it("should name the same front as the validator's working_space violation", () => {
    const p = placement(0.5, 0.4);
    const room = { length: 2, width: 1.5, height: 3, doors: [], obstacles: [] };
    const { violations } = validateClearances({ room, placements: [p], systemVoltage: 48 });
    const ws = violations.find((v) => v.type === "working_space");
    expect(ws).toBeDefined();
    expect(ws?.direction).toBe(floorUnitFront(p, room));
    expect(floorUnitFront(p, room)).toBe("east");
  });
});
