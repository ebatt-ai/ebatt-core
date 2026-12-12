/**
 * EBATT-377 (#541) — geometric guard in buildLayout.
 *
 * Pins `fitsRoomFootprint` directly, and pins the end-to-end consequence: a rack
 * that cannot physically occupy the room is rejected in all twelve buildLayout
 * calls, so `optimizeLayout` returns `candidates: []` / `bestCandidate: null`
 * instead of a scored, impossible layout.
 *
 * The guard is GEOMETRY ONLY. Cases 4 and 10 are the written record that it is
 * not a clearance check and not a tightness filter — a rack that fits exactly,
 * or fits only just, must still be offered (compliance is `isValid`'s job).
 */
import { describe, it, expect } from "vitest";
import { fitsRoomFootprint, optimizeLayout } from "@/lib/spatial/layout-optimizer";
import type { LayoutOptimizationInput } from "@/lib/spatial/types";

/** §8.A-D body, copied verbatim from scripts/verify-dc-send-runtime.ts:88-93 —
 *  row 10775's battery enclosure (18,400 x 800 mm) in the studio's default
 *  5x4x3 room. This is the payload that reproduces #541. */
const INFEASIBLE_OPTIMIZE_BODY: LayoutOptimizationInput = {
  room: { length: 5, width: 4, height: 3 },
  batteryWidth: 18.4, batteryDepth: 0.8, batteryHeight: 2.1, batteryCount: 2,
  systemVoltage: 108,
  weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
};

/** §8.A-C body, copied verbatim from scripts/verify-dc-send-runtime.ts:77-82 —
 *  the feasible send-derived optimize body. The over-rejection canary. */
const SEND_OPTIMIZE_BODY_12956: LayoutOptimizationInput = {
  room: { length: 10, width: 8, height: 3 },
  batteryWidth: 1.8, batteryDepth: 0.6, batteryHeight: 2.1, batteryCount: 2,
  systemVoltage: 108,
  weights: { spaceUtilization: 0.4, accessibility: 0.3, compliance: 0.3 },
};

/** Mirrors STANDARD_INPUT in layout-optimizer.test.ts — the broadest
 *  over-rejection canary available. */
const STANDARD_INPUT: LayoutOptimizationInput = {
  room: { length: 10, width: 8, height: 3 },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.5,
  batteryCount: 10,
  systemVoltage: 125,
};

describe("fitsRoomFootprint", () => {
  it("should accept a rack that fits both axes comfortably", () => {
    expect(fitsRoomFootprint(0.6, 0.4, { length: 10, width: 8 })).toBe(true);
  });

  it("should reject a rack whose depth exceeds room width (the rotated branch that produced #541)", () => {
    expect(fitsRoomFootprint(0.8, 18.4, { length: 5, width: 4 })).toBe(false);
  });

  it("should reject a rack whose width exceeds room length (the normal branch)", () => {
    expect(fitsRoomFootprint(18.4, 0.8, { length: 5, width: 4 })).toBe(false);
  });

  it("should accept an exact fit — geometrically possible, compliance is isValid's job", () => {
    expect(fitsRoomFootprint(5, 4, { length: 5, width: 4 })).toBe(true);
  });

  it("should reject one millimetre over on the length axis", () => {
    expect(fitsRoomFootprint(5.001, 4, { length: 5, width: 4 })).toBe(false);
  });
});

describe("optimizeLayout geometric rejection (EBATT-377 / #541)", () => {
  it("should return no candidates and a null bestCandidate for the 18.4 m enclosure in a 5 x 4 room", () => {
    const result = optimizeLayout(INFEASIBLE_OPTIMIZE_BODY);
    expect(result.candidates).toEqual([]);
    expect(result.bestCandidate).toBeNull();
  });

  it("should reject the infeasible rack in every arrangement, not just some", () => {
    const result = optimizeLayout(INFEASIBLE_OPTIMIZE_BODY);
    expect(result.candidates.some((c) => c.arrangement === "LINEAR")).toBe(false);
    expect(result.candidates.some((c) => c.arrangement === "ISLAND")).toBe(false);
    expect(result.candidates.some((c) => c.arrangement === "L_SHAPED")).toBe(false);
    expect(result.candidates.some((c) => c.arrangement === "U_SHAPED")).toBe(false);
  });

  it("should still place the feasible send-derived body — exactly 2 positions", () => {
    const result = optimizeLayout(SEND_OPTIMIZE_BODY_12956);
    expect(result.bestCandidate).not.toBeNull();
    expect(result.bestCandidate?.positions).toHaveLength(2);
  });

  it("should still generate candidates for the standard 10 x 8 room", () => {
    const result = optimizeLayout(STANDARD_INPUT);
    expect(result.candidates.length).toBeGreaterThan(0);
  });

  it("should still generate candidates for a deep but fitting rack (guard rejects impossible, not tight)", () => {
    // 2.0 x 3.5 m rack in the 5 x 4 m room: 3.5 m deep against a 4 m width is
    // as deep as the axis allows while leaving a placeable slot. (The spec's
    // original 4 x 3.5 fixture yields zero candidates via slot arithmetic
    // independently of this guard — see plan risk R1.)
    const result = optimizeLayout({
      ...INFEASIBLE_OPTIMIZE_BODY,
      batteryWidth: 2.0,
      batteryDepth: 3.5,
    });
    expect(result.candidates.length).toBeGreaterThan(0);
  });
});
