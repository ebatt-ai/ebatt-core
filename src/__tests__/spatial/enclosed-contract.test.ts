/**
 * Tests for the EBATT-629 Sprint 1 `batteryUnits` request contract (C1) and the enclosed scoring terms (C4).
 */
import { describe, it, expect } from "vitest";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import { enclosedScores, proximity, wallAdjacency } from "@/lib/spatial/enclosed-scoring";
import type { BatteryPosition, LayoutScores } from "@/lib/spatial/types";

/** The enclosure-contract.test.ts body: an 8 × 6 × 3 room, one 0.6 × 0.5 × 1.3 unit at 48 V. */
const BODY = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.3, batteryCount: 1, systemVoltage: 48,
};
const ENCLOSED = { kind: "enclosed" as const };
const ENCL = { footprint: { width: 0.6, depth: 0.6, height: 1.2 }, count: 3 };
const BASE: LayoutScores = { spaceUtilization: 0.5, accessibility: 0.9, compliance: 1, composite: 0.8 };

function pos(x: number, y: number, i = 0): BatteryPosition {
  return { x, y, z: 0, rackId: `rack-${i + 1}`, rackIndex: i, rowIndex: 0 };
}

describe("optimizationInputSchema batteryUnits (EBATT-629 C1)", () => {
  it("should keep a declared batteryUnits in the parse output", () => {
    expect(optimizationInputSchema.parse({ ...BODY, batteryUnits: ENCLOSED }).batteryUnits).toEqual(ENCLOSED);
  });

  it("should leave batteryUnits out of the parse output when it is absent", () => {
    expect("batteryUnits" in optimizationInputSchema.parse(BODY)).toBe(false);
  });

  it.each([[{ kind: "open" }], [{}], [{ kind: "enclosed", extra: 1 }]])(
    "should reject batteryUnits %j with an issue path under batteryUnits",
    (batteryUnits) => {
      const r = optimizationInputSchema.safeParse({ ...BODY, batteryUnits });
      expect(r.success).toBe(false);
      expect(r.error?.issues.some((i) => i.path.join(".").startsWith("batteryUnits"))).toBe(true);
    },
  );

  it("should combine with firstUnit, with enclosures and with both", () => {
    const wall = { mount: "wall" as const };
    expect(optimizationInputSchema.parse({ ...BODY, batteryUnits: ENCLOSED, firstUnit: wall }))
      .toMatchObject({ batteryUnits: ENCLOSED, firstUnit: wall });
    expect(optimizationInputSchema.parse({ ...BODY, batteryUnits: ENCLOSED, enclosures: ENCL }))
      .toMatchObject({ batteryUnits: ENCLOSED, enclosures: ENCL, batteryCount: 1 });
    expect(optimizationInputSchema.parse({ ...BODY, batteryUnits: ENCLOSED, firstUnit: wall, enclosures: ENCL }))
      .toMatchObject({ batteryUnits: ENCLOSED, firstUnit: wall, enclosures: ENCL });
  });
});

describe("enclosed scoring terms (EBATT-629 C4)", () => {
  it("should count units within the rear gap + 1 mm of the rear wall", () => {
    expect(wallAdjacency([pos(0, 0.1), pos(1, 0.1, 1), pos(0, 1.614, 2)], "north", 0.1)).toBe(0.667);
    expect(wallAdjacency([pos(0.101, 2)], "east", 0.1)).toBe(1);
  });

  it("should score 0 for an empty layout", () => {
    expect(wallAdjacency([], "north", 0.1)).toBe(0);
    expect(proximity([], 0.6, 0.6, { x: 0, y: 0 }, { length: 3, width: 4 })).toBe(0);
  });

  it("should give proximity 1 at the anchor and 0 at the room diagonal", () => {
    const room = { length: 3, width: 4 };
    expect(proximity([pos(1.2, 1.7)], 0.6, 0.6, { x: 1.5, y: 2 }, room)).toBe(1);
    expect(proximity([pos(2.7, 3.7)], 0.6, 0.6, { x: 0, y: 0 }, room)).toBe(0);
  });

  it("should weight wall adjacency at 0.15 and omit proximity when it is absent", () => {
    const r = enclosedScores(BASE, { wallAdjacency: 1 });
    expect(r.composite).toBe(0.83); // 0.85 × 0.8 + 0.15 × 1
    expect(r.wallAdjacency).toBe(1);
    expect("proximity" in r).toBe(false);
  });

  it("should weight both terms at 0.15 and keep the key order", () => {
    const r = enclosedScores(BASE, { wallAdjacency: 1, proximity: 0.5 });
    expect(r.composite).toBe(0.785); // 0.7 × 0.8 + 0.15 × 1 + 0.15 × 0.5
    expect(r.proximity).toBe(0.5);
    expect(Object.keys(r)).toEqual([
      "spaceUtilization", "accessibility", "compliance", "composite", "wallAdjacency", "proximity",
    ]);
  });

  it("should not mutate base", () => {
    const before = structuredClone(BASE);
    enclosedScores(BASE, { wallAdjacency: 0.5, proximity: 0.25 });
    expect(BASE).toEqual(before);
  });
});
