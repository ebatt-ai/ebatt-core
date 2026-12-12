/**
 * EBATT-623 (ENCLSRV) Sprint 1 — obstacle-aware floor placement (DP4).
 * The goldens below were captured on the tree BEFORE the layout-optimizer edit: the obstacle-free path must stay
 * byte-identical. A changed hash is a defect in the edit — never re-capture it, unless a constants table the pins
 * read has deliberately moved.
 *
 * EBATT-811 (NEC 2023 Condition-3 default) is that exception: the 125 V/700 V pins (and the 125 V validator pins
 * below) were re-derived from the Condition-3 table (0.914 / 1.219 / 1.524 m), and each now pairs its hash with a
 * derived-position/depth assertion so the new hash is not a blind re-pin. The 48 V pins are byte-identical.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { validateClearances } from "@/lib/spatial/clearance-validator";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { clearanceValidationSchema, optimizationInputSchema, type OptimizationInput } from "@/lib/spatial/schemas";
import { validateWithWallUnit } from "@/lib/spatial/wall-mount-rules";
import { avoidObstacles, slotHitsObstacle, type ObstacleRect } from "@/lib/spatial/obstacle-placement";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import type { LayoutOptimizationInput } from "@/lib/spatial/types";
import type { BatteryPosition, LayoutOptimizationResult } from "@/lib/spatial/types";

const sha = (v: unknown): string => createHash("sha256").update(JSON.stringify(v)).digest("hex");

describe("EBATT-623 goldens: obstacle-free engine paths are byte-identical", () => {
  it("(a) 10 × 8 room, 10 units at 125 V", () => {
    const input: LayoutOptimizationInput = {
      room: { length: 10, width: 8, height: 3 },
      batteryWidth: 0.6, batteryDepth: 0.4, batteryHeight: 0.5, batteryCount: 10, systemVoltage: 125,
    };
    // Determinism pin, not a clearance golden: the 125 V Condition-3 offset is 0.914 m, so the
    // candidates moved. The derived assertion below proves the offset before the hash is pinned.
    expect(optimizeLayout(input).candidates[0].positions[0]).toMatchObject({ x: 0.914, y: 0.914 });
    expect(sha(optimizeLayout(input))).toBe(
      "6f4d2ef3d0105609152eb977ff67314ba00a83733c769bc74ffc687959abeacf",
    );
  });

  it("(b) explicit empty obstacles is the obstacle-free path", () => {
    const input: LayoutOptimizationInput = {
      room: { length: 5, width: 4, height: 3, obstacles: [] },
      batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.3, batteryCount: 1, systemVoltage: 48,
      unitWeightKg: 120,
    };
    expect(sha(optimizeLayout(input))).toBe(
      "fe8f4af4e6386dae3b61f13d11153116b3dd6427a22d45b206509a7bdf0de111",
    );
  });

  it("(c) small 2.4 × 2.0 room, 3 units at 48 V", () => {
    const input: LayoutOptimizationInput = {
      room: { length: 2.4, width: 2.0, height: 2.6 },
      batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.9, batteryCount: 3, systemVoltage: 48,
    };
    expect(sha(optimizeLayout(input))).toBe(
      "27a21820c10095dab412e41172fdf0f800a3bfc0146c8e410db0c12712c3569a",
    );
  });

  it("(d) 20 × 12 room, 60 units at 700 V with custom weights", () => {
    const input: LayoutOptimizationInput = {
      room: { length: 20, width: 12, height: 4 },
      batteryWidth: 0.8, batteryDepth: 0.6, batteryHeight: 2.0, batteryCount: 60, systemVoltage: 700,
      weights: { spaceUtilization: 0.6, accessibility: 0.2, compliance: 0.2 },
    };
    // Determinism pin, not a clearance golden: the 601-1000 V Condition-3 offset is 1.524 m, so
    // the candidates moved. The derived assertion below proves the offset before the hash is pinned.
    expect(optimizeLayout(input).candidates[0].positions[0]).toMatchObject({ x: 1.524, y: 1.524 });
    expect(sha(optimizeLayout(input))).toBe(
      "6d3127b575c1d1b7f32aa8b31b46e34a8178557abd74d8433430b47ba6afa197",
    );
  });

  it("wall-mount layout (floor half via optimizeLayout), 3 units at 48 V", () => {
    const body = {
      room: { length: 5, width: 4, height: 3 },
      batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.9, batteryCount: 3, systemVoltage: 48,
      firstUnit: { mount: "wall" as const },
    };
    expect(sha(optimizeWallMountLayout(body))).toBe(
      "6b8f357042369df1383676b4b9bcc1d31d7a46aa918f9dc99b39627c7d1ad21e",
    );
  });
});

/**
 * EBATT-629 (ENCLCLEAR) Sprint 1 — captured on the tree BEFORE the first EBATT-629 edit. Every undeclared body
 * (no `batteryUnits`) must stay byte-identical through every later sprint. A changed hash is a defect — never
 * re-capture it, except for EBATT-811's table move: V1a/V1b are 125 V validator pins whose NEC depth became
 * 0.914 m, so they were re-derived with a paired `requiredMaintenanceAccess` assertion. The 48 V pins are
 * unchanged.
 */
describe("EBATT-629 goldens: undeclared engine paths are byte-identical", () => {
  const R8 = { length: 8, width: 6, height: 3 };
  const BAL = { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 }; // sector-presets.ts "balanced"
  const C600 = { width: 0.6, depth: 0.6, height: 1.2 }; // EBATT-624 CUSTOM_600
  /** Mirrors the route's dispatch (src/app/api/v1/spatial/optimize/route.ts:121–127). */
  const engineOf = (b: OptimizationInput): LayoutOptimizationResult => {
    const { enclosures } = b;
    return enclosures ? optimizeEnclosureLayout({ ...b, enclosures })
      : b.firstUnit?.mount === "wall" ? optimizeWallMountLayout(b) : optimizeLayout(b);
  };
  const g = (body: unknown): string => sha(engineOf(optimizationInputSchema.parse(body)));
  const WALL = { batteryWidth: 0.6, batteryDepth: 0.45, batteryHeight: 0.7, systemVoltage: 48, weights: BAL };
  const CAB = { batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.2, batteryCount: 1, systemVoltage: 48 };
  const P = (x: number, y: number): object => ({ x, y, width: 0.6, depth: 0.4, height: 1.0 });
  const T = (x: number, y: number, tier?: number): object => ({
    x, y, width: 0.6, depth: 0.4, height: 0.5, ...(tier === undefined ? {} : { z: tier * 0.6, tierIndex: tier }),
  });
  const W = (x: number, y: number): object => ({ x, y, width: 0.6, depth: 0.45, height: 0.7 });
  const V2 = clearanceValidationSchema.parse({
    room: { length: 5, width: 4, height: 3 }, systemVoltage: 48, placements: [W(4.3, 0), W(0.914, 0.914), W(3.6, 0.2)],
  });

  it.each([
    ["G1 cabinet mode, 0.6 × 0.6 × 1.2, count 6", { room: R8, batteryWidth: 0.6, batteryDepth: 0.6,
      batteryHeight: 1.2, batteryCount: 6, systemVoltage: 48, weights: BAL },
      "86cffcddc707739620cc6f1015ec74f516ed671c8af9770e4bff83cd9b0f34ab"],
    ["G2 wall cabinet + overflow, count 3", { room: R8, ...WALL, batteryCount: 3, firstUnit: { mount: "wall" } },
      "954ada6933c3cc069b5034731cc79a295d06cd4e8a39cb844dcf0c92f9ba75e7"],
    ["G3 separate enclosures (C600 × 3)", { room: R8, ...CAB, weights: BAL,
      enclosures: { footprint: C600, count: 3 } },
      "0bb395a67a7fa8e632a189feeb49ca1e73cc4068c2f88ce3bc321e5dfdbb8cb3"],
    ["G4 enclosures with a wall cabinet", { room: R8, ...WALL, batteryCount: 1, firstUnit: { mount: "wall" },
      enclosures: { footprint: C600, count: 3 } },
      "13f3fb84b5e297eee26748c00c0a3fbf7dd12605494ba9aa381044b5b35ebed8"],
    ["G5 rack mode open racks, 1.0 × 0.45 × 1.1, count 4", { room: R8, batteryWidth: 1.0, batteryDepth: 0.45,
      batteryHeight: 1.1, batteryCount: 4, systemVoltage: 48, unitWeightKg: 420, weights: BAL },
      "d17bbe413af3d110a4869da17a8e19c1c6ffe770a1609b25ad0ae561367885e5"],
    ["G6 separate open racks (1.0 × 0.45 × 1.1 × 2)", { room: R8, ...CAB, weights: BAL,
      enclosures: { footprint: { width: 1.0, depth: 0.45, height: 1.1 }, count: 2 } },
      "8fd2330633f83d37f810a686a6874495931d5f1da60392db09d4964aab1d4824"],
  ])("%s", (_name, body, hash) => {
    expect(g(body)).toBe(hash);
  });

  it("V1a open-rack validator, untiered, 125 V", () => {
    const input = clearanceValidationSchema.parse({
      room: { length: 5, width: 4, height: 3 }, systemVoltage: 125, placements: [P(1, 1), P(1.6, 1), P(1, 2.2)],
    });
    // Derived from the Condition-3 table: 125 V -> 0.914 m (was 1.067 m at Condition 1).
    expect(validateClearances(input).nec480.requiredMaintenanceAccess).toBe(0.914);
    expect(sha(validateClearances(input))).toBe(
      "93e75bc67acf0a03fbbdaa9f64c6303dd0812cc9c35b3b1094aa0c7f5469c847",
    );
  });

  it("V1b open-rack validator, tiered path", () => {
    const input = clearanceValidationSchema.parse({
      room: { length: 5, width: 4, height: 2.4 }, systemVoltage: 125, placements: [T(1, 1, 0), T(1, 1, 1), T(3, 1)],
    });
    // Derived from the Condition-3 table: 125 V -> 0.914 m on the tiered path too.
    expect(validateClearances(input).nec480.requiredMaintenanceAccess).toBe(0.914);
    expect(sha(validateClearances(input))).toBe(
      "0e1dd5af361ef9e06946e543f850ae21dfae0e5b1752f1d5acbdf67f852b2779",
    );
  });

  it("V2a wall rule (unit 0 faces north)", () => {
    expect(sha(validateWithWallUnit(V2, { index: 0, front: "north" }))).toBe(
      "be0b4fa964ad26f42a86a717c9730d2057024c5b8c8cea0a387a99152b1c500b",
    );
  });

  it("V2b no wall unit is the pass-through", () => {
    expect(sha(validateWithWallUnit(V2, null))).toBe(
      "e10f31f27b041a0fd1346f033aa566de93981debfce3637c0f2ae6ec045f940d",
    );
  });
});

/** Slot i of a single row along x at a 1 m pitch (0.5 × 0.4 racks). */
const rowSlot = (i: number): BatteryPosition => ({ x: i, y: 0, z: 0, rackId: `rack-${i + 1}`, rackIndex: i, rowIndex: 0 });
const ROW = [0, 1, 2, 3].map(rowSlot);

describe("avoidObstacles", () => {
  it("should drop a slot an obstacle hits, renumber in order and keep rowIndex", () => {
    const out = avoidObstacles(ROW, [{ x: 1.1, y: 0.1, width: 0.2, depth: 0.2 }], 0.5, 0.4, 4);
    expect(out.map((p) => p.x)).toEqual([0, 2, 3]);
    expect(out.map((p) => p.rackId)).toEqual(["rack-1", "rack-2", "rack-3"]);
    expect(out.map((p) => p.rackIndex)).toEqual([0, 1, 2]);
    expect(out.map((p) => p.rowIndex)).toEqual([0, 0, 0]);
  });

  it("should cap the result at count", () => {
    const out = avoidObstacles(ROW, [{ x: 1.1, y: 0.1, width: 0.2, depth: 0.2 }], 0.5, 0.4, 2);
    expect(out.map((p) => p.x)).toEqual([0, 2]);
  });

  it("should keep a slot touched by exactly 1 mm and drop one overlapped by 2 mm", () => {
    expect(avoidObstacles(ROW, [{ x: 0, y: 0, width: 0.001, depth: 0.4 }], 0.5, 0.4, 4)).toEqual(ROW);
    expect(avoidObstacles(ROW, [{ x: 0, y: 0, width: 0.002, depth: 0.4 }], 0.5, 0.4, 4).map((p) => p.x)).toEqual([1, 2, 3]);
  });
});

describe("slotHitsObstacle", () => {
  const SLOT = { x: 1, y: 1 };
  it("should hit an obstacle overlapping from any side", () => {
    const sides: ObstacleRect[] = [
      { x: 0.5, y: 1.25, width: 0.75, depth: 0.5 }, // left
      { x: 1.75, y: 1.25, width: 0.75, depth: 0.5 }, // right
      { x: 1.25, y: 1.75, width: 0.5, depth: 0.75 }, // above
      { x: 1.25, y: 0.5, width: 0.5, depth: 0.75 }, // below
    ];
    for (const o of sides) expect(slotHitsObstacle(SLOT, 1, 1, o)).toBe(true);
  });

  it("should not hit edge-adjacent rectangles", () => {
    const adjacent: ObstacleRect[] = [
      { x: 0, y: 1, width: 1, depth: 1 }, { x: 2, y: 1, width: 1, depth: 1 },
      { x: 1, y: 2, width: 1, depth: 1 }, { x: 1, y: 0, width: 1, depth: 1 },
    ];
    for (const o of adjacent) expect(slotHitsObstacle(SLOT, 1, 1, o)).toBe(false);
  });
});

describe("optimizeLayout with obstacles (DP4)", () => {
  const BASE: LayoutOptimizationInput = {
    room: { length: 10, width: 8, height: 3 },
    batteryWidth: 0.6, batteryDepth: 0.4, batteryHeight: 0.5, batteryCount: 10, systemVoltage: 125,
  };
  const withObstacle = (o: ObstacleRect): LayoutOptimizationResult =>
    optimizeLayout({ ...BASE, room: { ...BASE.room, obstacles: [o] } });
  const hitsAny = (r: LayoutOptimizationResult, o: ObstacleRect): boolean =>
    r.candidates.some((c) => c.positions.some((p) => slotHitsObstacle(p, c.effectiveRackWidth, c.effectiveRackDepth, o)));

  it("should place no unit on an obstacle that sits on every arrangement's rack-1 slot", () => {
    // rack-1 is at (0.914, 0.914) at 125 V; OBS overlaps it by 0.233 m on both axes in both orientations.
    const OBS: ObstacleRect = { x: 1.0, y: 1.0, width: 0.3, depth: 0.3 };
    const result = withObstacle(OBS);
    expect(result.candidates.length).toBeGreaterThan(0);
    expect(hitsAny(result, OBS)).toBe(false);
    expect(result.bestCandidate?.rackCount).toBe(10);
  });

  it("should leave positions unchanged when the obstacle reaches no slot", () => {
    const FAR: ObstacleRect = { x: 4.9, y: 4.4, width: 0.2, depth: 0.2 };
    const free = optimizeLayout(BASE);
    expect(hitsAny(free, FAR)).toBe(false); // precondition
    const far = withObstacle(FAR);
    const shared = free.candidates.filter((c) => far.candidates.some((f) => f.id === c.id));
    expect(shared.length).toBeGreaterThan(0);
    for (const c of shared) expect(far.candidates.find((f) => f.id === c.id)?.positions).toEqual(c.positions);
  });
});
