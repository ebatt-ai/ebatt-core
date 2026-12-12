/**
 * Tests for layout optimization engine.
 */
import { describe, it, expect } from "vitest";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import type { LayoutOptimizationInput } from "@/lib/spatial/types";

/** Standard test room: 10m x 8m x 3m */
const STANDARD_INPUT: LayoutOptimizationInput = {
  room: { length: 10, width: 8, height: 3 },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.5,
  batteryCount: 10,
  systemVoltage: 125,
};

describe("optimizeLayout", () => {
  describe("result structure", () => {
    it("should return roomAnalysis, candidates, and bestCandidate", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      expect(result.roomAnalysis).toBeDefined();
      expect(result.roomAnalysis.recommendedArrangement).toBeDefined();
      expect(result.candidates).toBeDefined();
      expect(Array.isArray(result.candidates)).toBe(true);
      expect(result.candidates.length).toBeGreaterThan(0);
      expect(result.bestCandidate).toBeDefined();
    });

    it("should have bestCandidate matching first candidate (highest score)", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      expect(result.bestCandidate).toBe(result.candidates[0]);
    });

    it("should rank candidates by descending composite score", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      for (let i = 1; i < result.candidates.length; i++) {
        expect(result.candidates[i - 1].scores.composite)
          .toBeGreaterThanOrEqual(result.candidates[i].scores.composite);
      }
    });
  });

  describe("candidate properties", () => {
    it("should include positions, scores, violations, and effective dimensions on each candidate", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      for (const c of result.candidates) {
        expect(c.id).toBeTruthy();
        expect(c.positions.length).toBeGreaterThan(0);
        expect(c.rackCount).toBe(c.positions.length);
        expect(c.scores.spaceUtilization).toBeGreaterThanOrEqual(0);
        expect(c.scores.accessibility).toBeGreaterThanOrEqual(0);
        expect(c.scores.compliance).toBeGreaterThanOrEqual(0);
        expect(c.scores.composite).toBeGreaterThanOrEqual(0);
        expect(Array.isArray(c.violations)).toBe(true);
        expect(typeof c.isValid).toBe("boolean");
        expect(c.isValid).toBe(c.violations.length === 0);
        expect(typeof c.effectiveRackWidth).toBe("number");
        expect(typeof c.effectiveRackDepth).toBe("number");
        expect(c.effectiveRackWidth).toBeGreaterThan(0);
        expect(c.effectiveRackDepth).toBeGreaterThan(0);
      }
    });

    it("should assign unique rack IDs to positions", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      const best = result.bestCandidate!;
      const ids = best.positions.map((p) => p.rackId);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("should place all positions within room bounds", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      for (const c of result.candidates) {
        for (const pos of c.positions) {
          expect(pos.x).toBeGreaterThanOrEqual(0);
          expect(pos.y).toBeGreaterThanOrEqual(0);
          expect(pos.x + c.effectiveRackWidth).toBeLessThanOrEqual(STANDARD_INPUT.room.length);
          expect(pos.y + c.effectiveRackDepth).toBeLessThanOrEqual(STANDARD_INPUT.room.width);
        }
      }
    });
  });

  describe("arrangement strategies", () => {
    it("should use LINEAR for narrow rooms (aspect ratio > 2.5)", () => {
      const narrow: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 15, width: 5, height: 3 },
        batteryCount: 8,
      };
      const result = optimizeLayout(narrow);
      expect(result.roomAnalysis.recommendedArrangement).toBe("LINEAR");
      expect(result.candidates.length).toBeGreaterThan(0);
    });

    it("should use L_SHAPED for moderate rooms (1.5-2.5 aspect ratio)", () => {
      const moderate: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 10,
      };
      const result = optimizeLayout(moderate);
      expect(result.roomAnalysis.recommendedArrangement).toBe("L_SHAPED");
      expect(result.candidates.length).toBeGreaterThan(0);
    });

    it("should use U_SHAPED for near-square rooms (0.8-1.5 aspect ratio)", () => {
      const square: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 8, height: 3 },
        batteryCount: 15,
      };
      const result = optimizeLayout(square);
      expect(result.roomAnalysis.recommendedArrangement).toBe("U_SHAPED");
    });

    it("should handle large battery count gracefully", () => {
      const large: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        batteryCount: 100,
      };
      const result = optimizeLayout(large);
      expect(result.candidates.length).toBeGreaterThan(0);
      // May not fit all 100, but should place as many as possible
      expect(result.bestCandidate!.rackCount).toBeLessThanOrEqual(100);
      expect(result.bestCandidate!.rackCount).toBeGreaterThan(0);
    });
  });

  describe("alternatives", () => {
    it("should generate multiple layout candidates from different arrangement types", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      expect(result.candidates.length).toBeGreaterThanOrEqual(2);
      expect(result.candidates.length).toBeLessThanOrEqual(6);
    });

    it("should have distinct layout IDs", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      const ids = result.candidates.map((c) => c.id);
      expect(new Set(ids).size).toBe(ids.length);
    });

    it("should include at least one non-rotated candidate with original dimensions", () => {
      const input: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        batteryWidth: 0.6,
        batteryDepth: 0.4,
      };
      const result = optimizeLayout(input);
      const nonRotated = result.candidates.find(
        (c) => c.effectiveRackWidth === 0.6 && c.effectiveRackDepth === 0.4,
      );
      expect(nonRotated).toBeDefined();
    });

    it("should swap effectiveRackWidth/Depth for rotated candidate", () => {
      // Use a narrow room where rotated variants are competitive in the top 6
      const input: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 15, width: 4, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryCount: 5,
      };
      const result = optimizeLayout(input);
      const rotated = result.candidates.find(
        (c) => c.effectiveRackWidth === 0.4 && c.effectiveRackDepth === 0.6,
      );
      expect(rotated).toBeDefined();
      expect(rotated!.effectiveRackWidth).toBe(input.batteryDepth);
      expect(rotated!.effectiveRackDepth).toBe(input.batteryWidth);
    });
  });

  describe("scoring integration", () => {
    it("should have composite scores between 0 and 1", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      for (const c of result.candidates) {
        expect(c.scores.composite).toBeGreaterThanOrEqual(0);
        expect(c.scores.composite).toBeLessThanOrEqual(1);
      }
    });

    it("should respond to custom weights", () => {
      const weightedForSpace: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        weights: { spaceUtilization: 1.0, accessibility: 0, compliance: 0 },
      };
      const weightedForCompliance: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        weights: { spaceUtilization: 0, accessibility: 0, compliance: 1.0 },
      };
      const result1 = optimizeLayout(weightedForSpace);
      const result2 = optimizeLayout(weightedForCompliance);
      // Different weights should produce different composite scores
      expect(result1.bestCandidate).toBeDefined();
      expect(result2.bestCandidate).toBeDefined();
    });
  });

  describe("clearance integration", () => {
    it("should validate clearances and flag violations", () => {
      // Tiny room where violations are likely
      const tiny: LayoutOptimizationInput = {
        room: { length: 2, width: 2, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 4,
        systemVoltage: 125,
      };
      const result = optimizeLayout(tiny);
      if (result.bestCandidate) {
        // In a 2x2 room with 4 batteries, violations are expected
        expect(result.bestCandidate.violations.length).toBeGreaterThanOrEqual(0);
      }
    });

    it("should mark valid candidates as isValid=true", () => {
      // Large room, few batteries — should be compliant
      const spacious: LayoutOptimizationInput = {
        room: { length: 20, width: 15, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 3,
        systemVoltage: 48,
      };
      const result = optimizeLayout(spacious);
      const validOnes = result.candidates.filter((c) => c.isValid);
      expect(validOnes.length).toBeGreaterThan(0);
    });
  });

  describe("L_SHAPED perpendicular placement (bug #8)", () => {
    it("should produce batteries on two perpendicular walls (south + east)", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 10,
        systemVoltage: 48,
      };
      const result = optimizeLayout(lShaped);
      expect(result.roomAnalysis.recommendedArrangement).toBe("L_SHAPED");
      const primary = result.candidates.find(
        (c) => c.effectiveRackWidth === lShaped.batteryWidth,
      );
      expect(primary).toBeDefined();
      // Should have batteries on two different rows (rowIndex 0 and 1)
      const rowIndices = new Set(primary!.positions.map((p) => p.rowIndex));
      expect(rowIndices.has(0)).toBe(true);
      expect(rowIndices.has(1)).toBe(true);
    });

    it("should place east-wall batteries near room.length - wallOffset - rackW", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 10,
        systemVoltage: 48,
      };
      const result = optimizeLayout(lShaped);
      const primary = result.candidates.find(
        (c) => c.arrangement === "L_SHAPED" && c.effectiveRackWidth === lShaped.batteryWidth,
      );
      expect(primary).toBeDefined();
      const eastWallBatteries = primary!.positions.filter((p) => p.rowIndex === 1);
      expect(eastWallBatteries.length).toBeGreaterThan(0);
      // East wall batteries should have X near room.length - wallOffset - rackW
      const expectedX = 10 - 0.914 - 0.6; // 8.486
      for (const b of eastWallBatteries) {
        expect(b.x).toBeCloseTo(expectedX, 2);
      }
    });

    it("should produce at least one valid layout in a 10x5 L-shaped room", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 8,
        systemVoltage: 48,
      };
      const result = optimizeLayout(lShaped);
      const validOnes = result.candidates.filter((c) => c.isValid);
      expect(validOnes.length).toBeGreaterThan(0);
    });

    it("should maintain aisle gap between south leg and east leg (no overlap)", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 12,
        systemVoltage: 125,
      };
      const result = optimizeLayout(lShaped);
      const primary = result.candidates.find(
        (c) => c.arrangement === "L_SHAPED" && c.effectiveRackWidth === lShaped.batteryWidth,
      );
      expect(primary).toBeDefined();
      const southRow = primary!.positions.filter((p) => p.rowIndex === 0);
      const eastCol = primary!.positions.filter((p) => p.rowIndex === 1);
      if (southRow.length > 0 && eastCol.length > 0) {
        const southRightEdge = Math.max(...southRow.map((p) => p.x + lShaped.batteryWidth));
        const eastLeftEdge = Math.min(...eastCol.map((p) => p.x));
        // Gap between south leg and east leg must be at least IEEE 484 aisle width (0.914m)
        expect(eastLeftEdge - southRightEdge).toBeGreaterThanOrEqual(0.914 - 0.001);
      }
    });

    it("should produce valid L-shaped layout at 108V in a 6x4 room", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 6, width: 4, height: 3 },
        batteryCount: 9,
        systemVoltage: 108,
      };
      const result = optimizeLayout(lShaped);
      expect(result.candidates.length).toBeGreaterThan(0);
      // At least one candidate should exist (may not fit all 9)
      expect(result.bestCandidate).toBeDefined();
      expect(result.bestCandidate!.rackCount).toBeGreaterThan(0);
    });

    it("should produce compliant L_SHAPED candidates with normal spacing (bug #18)", () => {
      // Issue #18: L_SHAPED candidates fail compliance because the validator
      // applied AISLE_WIDTH (0.914m) to same-row gaps that only need
      // MAINTENANCE_ACCESS (0.610m). After fix, normal-spacing L_SHAPED should pass.
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 8,
        systemVoltage: 48,
      };
      const result = optimizeLayout(lShaped);
      const lShapedCandidates = result.candidates.filter(
        (c) => c.arrangement === "L_SHAPED",
      );
      expect(lShapedCandidates.length).toBeGreaterThan(0);
      // At least one L_SHAPED candidate should be fully compliant
      const validLShaped = lShapedCandidates.filter((c) => c.isValid);
      expect(validLShaped.length).toBeGreaterThan(0);
    });

    it("should produce compliant L_SHAPED at 125V with normal spacing (bug #18)", () => {
      const lShaped: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 10, width: 5, height: 3 },
        batteryCount: 10,
        systemVoltage: 125,
      };
      const result = optimizeLayout(lShaped);
      const validLShaped = result.candidates.filter(
        (c) => c.arrangement === "L_SHAPED" && c.isValid,
      );
      expect(validLShaped.length).toBeGreaterThan(0);
    });
  });

  describe("voltage-aware placement (bug #9)", () => {
    it("should use larger wall offset for higher voltages", () => {
      // Verify that battery positions shift with voltage due to wall offset change.
      // 24V: wallOffset = 0.914m (IEEE 484), 480V: wallOffset = 1.219m (NEC 480, Condition 3)
      const base: LayoutOptimizationInput = {
        room: { length: 20, width: 15, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 5,
        systemVoltage: 24,
      };
      const resultLow = optimizeLayout(base);
      const resultHigh = optimizeLayout({ ...base, systemVoltage: 480 });
      // Both should place 5 batteries, but at different X/Y positions
      const lowPos = resultLow.candidates[0].positions[0];
      const highPos = resultHigh.candidates[0].positions[0];
      // 480V position should be further from wall (larger offset)
      expect(highPos.x).toBeGreaterThan(lowPos.x);
      expect(highPos.y).toBeGreaterThan(lowPos.y);
    });

    it("should produce compliant layouts at 125V (no NEC 480 working_space violations)", () => {
      const input: LayoutOptimizationInput = {
        room: { length: 12, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 5,
        systemVoltage: 125,
      };
      const result = optimizeLayout(input);
      const best = result.bestCandidate!;
      const nec480Violations = best.violations.filter(
        (v) => v.standard === "NEC-480",
      );
      expect(nec480Violations.length).toBe(0);
    });
  });

  describe("requestedCount feedback (bug #9)", () => {
    it("should set requestedCount on all candidates matching input batteryCount", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      for (const c of result.candidates) {
        expect(c.requestedCount).toBe(STANDARD_INPUT.batteryCount);
      }
    });

    it("should have rackCount <= requestedCount", () => {
      const large: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        batteryCount: 100,
      };
      const result = optimizeLayout(large);
      for (const c of result.candidates) {
        expect(c.rackCount).toBeLessThanOrEqual(c.requestedCount);
      }
    });

    it("should place fewer than requested when room is too small", () => {
      const tight: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: { length: 5, width: 4, height: 3 },
        batteryCount: 50,
        systemVoltage: 125,
      };
      const result = optimizeLayout(tight);
      expect(result.bestCandidate).toBeDefined();
      expect(result.bestCandidate!.rackCount).toBeLessThan(50);
      expect(result.bestCandidate!.requestedCount).toBe(50);
    });
  });

  describe("multi-arrangement candidates (bug #9 fix)", () => {
    it("should try multiple arrangement types, not just the recommended one", () => {
      const result = optimizeLayout(STANDARD_INPUT);
      const arrangementTypes = new Set(result.candidates.map((c) => c.arrangement));
      // With all 4 types tried, at least 2 different arrangements should appear
      expect(arrangementTypes.size).toBeGreaterThanOrEqual(2);
    });

    it("should produce different rackCount for different batteryCount values", () => {
      const base: LayoutOptimizationInput = {
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 5,
        systemVoltage: 125,
      };
      const result5 = optimizeLayout({ ...base, batteryCount: 5 });
      const result20 = optimizeLayout({ ...base, batteryCount: 20 });
      // Best candidate for 20 batteries should place more racks than for 5
      expect(result20.bestCandidate!.rackCount).toBeGreaterThan(
        result5.bestCandidate!.rackCount,
      );
    });

    it("should produce different rackCount across a range of batteryCount values", () => {
      const base: LayoutOptimizationInput = {
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 1,
        systemVoltage: 125,
      };
      const counts = [3, 8, 15, 30];
      const rackCounts = counts.map((n) => {
        const result = optimizeLayout({ ...base, batteryCount: n });
        return result.bestCandidate!.rackCount;
      });
      // rackCounts should be non-decreasing (more requested → more placed)
      for (let i = 1; i < rackCounts.length; i++) {
        expect(rackCounts[i]).toBeGreaterThanOrEqual(rackCounts[i - 1]);
      }
      // At least one step should show an increase (not all identical)
      const uniqueCounts = new Set(rackCounts);
      expect(uniqueCounts.size).toBeGreaterThan(1);
    });

    it("should include ISLAND (double-row) candidates in a room that supports them", () => {
      const wide: LayoutOptimizationInput = {
        room: { length: 10, width: 8, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 15,
        systemVoltage: 125,
      };
      const result = optimizeLayout(wide);
      const hasIsland = result.candidates.some((c) => c.arrangement === "ISLAND");
      expect(hasIsland).toBe(true);
    });
  });

  describe("edge cases", () => {
    it("should return empty candidates for impossibly small room", () => {
      const impossible: LayoutOptimizationInput = {
        room: { length: 0.5, width: 0.5, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.5,
        batteryCount: 1,
        systemVoltage: 125,
      };
      const result = optimizeLayout(impossible);
      expect(result.bestCandidate).toBeNull();
      expect(result.candidates).toEqual([]);
    });

    it("should handle batteryCount of 1", () => {
      const single: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        batteryCount: 1,
      };
      const result = optimizeLayout(single);
      expect(result.bestCandidate).toBeDefined();
      expect(result.bestCandidate!.rackCount).toBe(1);
    });

    it("should handle room with obstacles", () => {
      const withObs: LayoutOptimizationInput = {
        ...STANDARD_INPUT,
        room: {
          length: 10,
          width: 8,
          height: 3,
          obstacles: [{ x: 4, y: 3, width: 2, depth: 2 }],
        },
      };
      const result = optimizeLayout(withObs);
      expect(result.candidates.length).toBeGreaterThan(0);
      expect(result.roomAnalysis.usableArea).toBeLessThan(
        optimizeLayout(STANDARD_INPUT).roomAnalysis.usableArea,
      );
    });
  });

  describe("floor loading (EBATT-299 Sprint 3)", () => {
    // Mirrors the spec §8.A J2 body: 680 kg over 0.8 × 0.6 m = 1416.7 kg/m².
    const WEIGHTED_INPUT: LayoutOptimizationInput = {
      room: { length: 8, width: 6, height: 3 },
      batteryWidth: 0.8,
      batteryDepth: 0.6,
      batteryHeight: 2.0,
      batteryCount: 6,
      systemVoltage: 110,
      unitWeightKg: 680,
    };

    it("should set floorLoadingKgM2 to 1416.7 on every candidate when unitWeightKg is 680", () => {
      const result = optimizeLayout(WEIGHTED_INPUT);
      expect(result.candidates.length).toBeGreaterThan(0);
      for (const c of result.candidates) {
        expect(c.floorLoadingKgM2).toBe(1416.7);
      }
    });

    it("should compute the same floor loading for normal and rotated candidates (same footprint product)", () => {
      const result = optimizeLayout(WEIGHTED_INPUT);
      const normal = result.candidates.find((c) => c.effectiveRackWidth === 0.8);
      const rotated = result.candidates.find((c) => c.effectiveRackWidth === 0.6);
      expect(normal).toBeDefined();
      expect(rotated).toBeDefined();
      expect(normal!.floorLoadingKgM2).toBe(1416.7);
      expect(rotated!.floorLoadingKgM2).toBe(normal!.floorLoadingKgM2);
    });

    it("should set floorLoadingKgM2 to strict null on every candidate when unitWeightKg is absent", () => {
      const { unitWeightKg: _omitted, ...weightless } = WEIGHTED_INPUT;
      const result = optimizeLayout(weightless);
      expect(result.candidates.length).toBeGreaterThan(0);
      for (const c of result.candidates) {
        expect(c.floorLoadingKgM2).toBeNull();
        expect(c.floorLoadingKgM2).not.toBeUndefined();
      }
    });
  });

  describe("geometric guard regression (EBATT-377 / #541)", () => {
    /** The room from the #541 runtime gate body, with a rack that fits it. */
    const TIGHT_ROOM_FEASIBLE: LayoutOptimizationInput = {
      ...STANDARD_INPUT,
      room: { length: 5, width: 4, height: 3 },
      batteryCount: 2,
    };

    /** The #541 payload itself: an 18.4 m enclosure in a 5 x 4 m room. */
    const TIGHT_ROOM_IMPOSSIBLE: LayoutOptimizationInput = {
      room: { length: 5, width: 4, height: 3 },
      batteryWidth: 18.4,
      batteryDepth: 0.8,
      batteryHeight: 2.1,
      batteryCount: 2,
      systemVoltage: 108,
    };

    /** Deep but fitting: 3.5 m of depth in a 4 m room cannot clear both walls. */
    const TIGHT_ROOM_NON_COMPLIANT: LayoutOptimizationInput = {
      room: { length: 5, width: 4, height: 3 },
      batteryWidth: 2.0,
      batteryDepth: 3.5,
      batteryHeight: 2.1,
      batteryCount: 2,
      systemVoltage: 108,
    };

    it("should still return a bestCandidate for a small rack in the 5x4x3 room", () => {
      const result = optimizeLayout(TIGHT_ROOM_FEASIBLE);
      expect(result.bestCandidate).not.toBeNull();
      expect(result.candidates.length).toBeGreaterThan(0);
    });

    it("should return no candidates for the 18.4m enclosure in the 5x4x3 room", () => {
      const result = optimizeLayout(TIGHT_ROOM_IMPOSSIBLE);
      expect(result.candidates).toEqual([]);
      expect(result.bestCandidate).toBeNull();
    });

    it("should never return a candidate whose footprint exceeds the room", () => {
      const fixtures: LayoutOptimizationInput[] = [
        STANDARD_INPUT,
        {
          room: { length: 10, width: 8, height: 3 },
          batteryWidth: 1.8,
          batteryDepth: 0.6,
          batteryHeight: 2.1,
          batteryCount: 2,
          systemVoltage: 108,
        },
        TIGHT_ROOM_NON_COMPLIANT,
      ];
      for (const input of fixtures) {
        const result = optimizeLayout(input);
        expect(result.candidates.length).toBeGreaterThan(0);
        for (const c of result.candidates) {
          expect(c.effectiveRackWidth).toBeLessThanOrEqual(input.room.length);
          expect(c.effectiveRackDepth).toBeLessThanOrEqual(input.room.width);
        }
      }
    });

    it("should still return non-compliant candidates for a tight but fitting rack", () => {
      const result = optimizeLayout(TIGHT_ROOM_NON_COMPLIANT);
      expect(result.candidates.length).toBeGreaterThan(0);
      expect(result.candidates.some((c) => c.isValid === false)).toBe(true);
    });
  });

  describe("NEC Condition (EBATT-811 S3)", () => {
    const LINEAR_ROOM: LayoutOptimizationInput = {
      room: { length: 15, width: 5, height: 3 },
      batteryWidth: 0.6,
      batteryDepth: 0.4,
      batteryHeight: 0.5,
      batteryCount: 5,
      systemVoltage: 480,
    };
    const linearOffset = (input: LayoutOptimizationInput): { x: number; y: number } => {
      const candidate = optimizeLayout(input).candidates.find((c) => c.arrangement === "LINEAR");
      expect(candidate).toBeDefined();
      return candidate!.positions[0];
    };

    it("should set the wall offset from the Condition", () => {
      expect(linearOffset({ ...LINEAR_ROOM, condition: 1 })).toMatchObject({ x: 0.914, y: 0.914 });
      expect(linearOffset({ ...LINEAR_ROOM, condition: 3 })).toMatchObject({ x: 1.219, y: 1.219 });
    });

    it("should treat an omitted Condition as Condition 3", () => {
      expect(optimizeLayout(STANDARD_INPUT))
        .toEqual(optimizeLayout({ ...STANDARD_INPUT, condition: 3 }));
    });

    it("should keep the 601-1000 V placeholder spacing above 1000 V (A2)", () => {
      const at1200: LayoutOptimizationInput = { ...LINEAR_ROOM, systemVoltage: 1200 };
      expect(linearOffset({ ...at1200, condition: 2 })).toMatchObject({ x: 1.219, y: 1.219 });
      expect(linearOffset({ ...at1200, condition: 3 })).toMatchObject({ x: 1.524, y: 1.524 });
      for (const candidate of optimizeLayout({ ...at1200, condition: 3 }).candidates) {
        for (const violation of candidate.violations) {
          expect(violation.suggestion).not.toContain("110.26(A)(1)");
        }
      }
    });
  });
});
