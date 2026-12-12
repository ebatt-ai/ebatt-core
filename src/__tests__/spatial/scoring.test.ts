/**
 * Tests for layout scoring engine.
 */
import { describe, it, expect } from "vitest";
import { scoreLayout, SCORING_WEIGHTS } from "@/lib/spatial/scoring";
import type { BatteryPosition } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import { IEEE_484 } from "@/lib/spatial/constants";

/** Helper to create N positions. */
function makePositions(count: number): BatteryPosition[] {
  return Array.from({ length: count }, (_, i) => ({
    x: 0.5 + i * 1.5,
    y: 0.5,
    z: 0,
    rackId: `rack-${i + 1}`,
    rackIndex: i,
    rowIndex: 0,
  }));
}

/** Helper to create a violation for a specific placement index. */
function makeViolation(placementIndex: number): ClearanceViolation {
  return {
    type: "maintenance_access",
    standard: "IEEE-484",
    placementIndex,
    placementLabel: `Rack ${placementIndex + 1}`,
    requiredClearance: 0.61,
    actualClearance: 0.3,
    direction: "south",
    suggestion: "Move rack",
  };
}

describe("scoreLayout", () => {
  describe("spaceUtilization", () => {
    it("should compute area ratio correctly", () => {
      const positions = makePositions(4);
      const scores = scoreLayout(positions, [], 10, 0.6, 0.4, 1.0);
      // 4 * 0.6 * 0.4 = 0.96, / 10 = 0.096
      expect(scores.spaceUtilization).toBeCloseTo(0.096, 2);
    });

    it("should return 0 for no positions", () => {
      const scores = scoreLayout([], [], 10, 0.6, 0.4, 1.0);
      expect(scores.spaceUtilization).toBe(0);
    });

    it("should cap at 1.0", () => {
      // 20 racks of 1x1 in 5 sq.m area
      const positions = makePositions(20);
      const scores = scoreLayout(positions, [], 5, 1.0, 1.0, 1.0);
      expect(scores.spaceUtilization).toBeLessThanOrEqual(1);
    });
  });

  describe("accessibility", () => {
    it("should return 1.0 when aisle width meets requirement", () => {
      const scores = scoreLayout(makePositions(1), [], 10, 0.6, 0.4, IEEE_484.AISLE_WIDTH);
      expect(scores.accessibility).toBe(1);
    });

    it("should return ratio for narrow aisles", () => {
      const narrowAisle = IEEE_484.AISLE_WIDTH * 0.5;
      const scores = scoreLayout(makePositions(1), [], 10, 0.6, 0.4, narrowAisle);
      expect(scores.accessibility).toBeCloseTo(0.5, 2);
    });

    it("should return 0 for zero aisle width", () => {
      const scores = scoreLayout(makePositions(1), [], 10, 0.6, 0.4, 0);
      expect(scores.accessibility).toBe(0);
    });
  });

  describe("compliance", () => {
    it("should return 1.0 for no violations", () => {
      const scores = scoreLayout(makePositions(4), [], 10, 0.6, 0.4, 1.0);
      expect(scores.compliance).toBe(1);
    });

    it("should return 0.5 when half of placements have violations", () => {
      const violations = [makeViolation(0), makeViolation(1)];
      const scores = scoreLayout(makePositions(4), violations, 10, 0.6, 0.4, 1.0);
      expect(scores.compliance).toBe(0.5);
    });

    it("should return 0 when all placements have violations", () => {
      const violations = [makeViolation(0), makeViolation(1)];
      const scores = scoreLayout(makePositions(2), violations, 10, 0.6, 0.4, 1.0);
      expect(scores.compliance).toBe(0);
    });

    it("should count unique placement indices (not violation count)", () => {
      // Two violations on same placement should count as one affected
      const violations = [makeViolation(0), { ...makeViolation(0), type: "aisle_width" as const }];
      const scores = scoreLayout(makePositions(4), violations, 10, 0.6, 0.4, 1.0);
      expect(scores.compliance).toBe(0.75); // 3/4 compliant
    });
  });

  describe("composite scoring", () => {
    it("should use default weights (0.4/0.3/0.3)", () => {
      expect(SCORING_WEIGHTS.SPACE_UTILIZATION).toBe(0.4);
      expect(SCORING_WEIGHTS.ACCESSIBILITY).toBe(0.3);
      expect(SCORING_WEIGHTS.COMPLIANCE).toBe(0.3);
    });

    it("should compute weighted average", () => {
      // Known values: 4 racks, 0.6x0.4, 10 sqm, aisle=0.914, no violations
      const positions = makePositions(4);
      const scores = scoreLayout(positions, [], 10, 0.6, 0.4, IEEE_484.AISLE_WIDTH);
      const expected =
        0.4 * scores.spaceUtilization +
        0.3 * scores.accessibility +
        0.3 * scores.compliance;
      expect(scores.composite).toBeCloseTo(expected, 2);
    });

    it("should accept custom weights", () => {
      const positions = makePositions(4);
      const scores = scoreLayout(
        positions, [], 10, 0.6, 0.4, IEEE_484.AISLE_WIDTH,
        { spaceUtilization: 1.0, accessibility: 0, compliance: 0 },
      );
      // With only space weight, composite should equal spaceUtilization
      expect(scores.composite).toBeCloseTo(scores.spaceUtilization, 2);
    });

    it("should normalize custom weights", () => {
      const positions = makePositions(4);
      const scoresHalf = scoreLayout(
        positions, [], 10, 0.6, 0.4, IEEE_484.AISLE_WIDTH,
        { spaceUtilization: 0.5, accessibility: 0.5, compliance: 0 },
      );
      // 0.5/1.0 and 0.5/1.0 → effectively 50/50
      const expected = 0.5 * scoresHalf.spaceUtilization + 0.5 * scoresHalf.accessibility;
      expect(scoresHalf.composite).toBeCloseTo(expected, 2);
    });
  });
});
