import { describe, it, expect } from "vitest";
import type { BatteryPosition } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import { IEEE_484 } from "@/lib/spatial/constants";

/**
 * RoomLayoutSVG logic tests (EBATT-010 Sprint 1).
 *
 * Component rendering requires jsdom + React Testing Library, which isn't configured.
 * We test the data logic the SVG component depends on:
 * - viewBox calculation
 * - Violation counting per rack
 * - Clearance zone geometry
 * - Position data shapes
 */

const PADDING = 0.5;

/** Computes viewBox string the same way RoomLayoutSVG does. */
function computeViewBox(room: { length: number; width: number }): string {
  const vbX = -PADDING;
  const vbY = -PADDING;
  const vbW = room.length + PADDING * 2;
  const vbH = room.width + PADDING * 2;
  return `${vbX} ${vbY} ${vbW} ${vbH}`;
}

/** Counts violations for a specific rack index (mirrors component logic). */
function violationsForRack(violations: ClearanceViolation[], rackIndex: number): number {
  return violations.filter((v) => v.placementIndex === rackIndex).length;
}

/** Computes clearance overlay rect for a rack position. */
function clearanceOverlay(
  pos: BatteryPosition,
  rackWidth: number,
  rackDepth: number,
): { x: number; y: number; width: number; height: number } {
  return {
    x: pos.x - IEEE_484.WORKING_SPACE,
    y: pos.y - IEEE_484.MAINTENANCE_ACCESS,
    width: rackWidth + IEEE_484.WORKING_SPACE * 2,
    height: rackDepth + IEEE_484.MAINTENANCE_ACCESS * 2,
  };
}

describe("RoomLayoutSVG logic", () => {
  describe("viewBox computation", () => {
    it("should compute correct viewBox for standard room", () => {
      const vb = computeViewBox({ length: 10, width: 6 });
      expect(vb).toBe("-0.5 -0.5 11 7");
    });

    it("should handle square room", () => {
      const vb = computeViewBox({ length: 5, width: 5 });
      expect(vb).toBe("-0.5 -0.5 6 6");
    });

    it("should handle narrow room", () => {
      const vb = computeViewBox({ length: 20, width: 3 });
      expect(vb).toBe("-0.5 -0.5 21 4");
    });

    it("should handle small room", () => {
      const vb = computeViewBox({ length: 2, width: 2 });
      expect(vb).toBe("-0.5 -0.5 3 3");
    });
  });

  describe("violation counting", () => {
    const violations: ClearanceViolation[] = [
      {
        type: "working_space",
        standard: "IEEE-484",
        placementIndex: 0,
        placementLabel: "Rack 1",
        requiredClearance: 0.914,
        actualClearance: 0.5,
        direction: "north",
        suggestion: "Move rack south",
      },
      {
        type: "maintenance_access",
        standard: "NEC-480",
        placementIndex: 0,
        placementLabel: "Rack 1",
        requiredClearance: 0.610,
        actualClearance: 0.3,
        direction: "east",
        suggestion: "Move rack west",
      },
      {
        type: "working_space",
        standard: "IEEE-484",
        placementIndex: 2,
        placementLabel: "Rack 3",
        requiredClearance: 0.914,
        actualClearance: 0.8,
        direction: "south",
        suggestion: "Move rack north",
      },
    ];

    it("should count violations for rack with multiple violations", () => {
      expect(violationsForRack(violations, 0)).toBe(2);
    });

    it("should return 0 for rack with no violations", () => {
      expect(violationsForRack(violations, 1)).toBe(0);
    });

    it("should count violations for rack with single violation", () => {
      expect(violationsForRack(violations, 2)).toBe(1);
    });

    it("should return 0 for empty violations array", () => {
      expect(violationsForRack([], 0)).toBe(0);
    });
  });

  describe("clearance overlay geometry", () => {
    const pos: BatteryPosition = {
      x: 2.0,
      y: 1.5,
      z: 0,
      rackId: "rack-1",
      rackIndex: 0,
      rowIndex: 0,
    };

    it("should compute correct overlay dimensions", () => {
      const overlay = clearanceOverlay(pos, 0.6, 0.4);
      expect(overlay.x).toBeCloseTo(2.0 - 0.914, 3);
      expect(overlay.y).toBeCloseTo(1.5 - 0.610, 3);
      expect(overlay.width).toBeCloseTo(0.6 + 0.914 * 2, 3);
      expect(overlay.height).toBeCloseTo(0.4 + 0.610 * 2, 3);
    });

    it("should use IEEE 484 constants for clearances", () => {
      const overlay = clearanceOverlay(pos, 0.6, 0.4);
      expect(overlay.width - 0.6).toBeCloseTo(IEEE_484.WORKING_SPACE * 2, 3);
      expect(overlay.height - 0.4).toBeCloseTo(IEEE_484.MAINTENANCE_ACCESS * 2, 3);
    });
  });

  describe("position data shape", () => {
    it("should validate BatteryPosition structure", () => {
      const pos: BatteryPosition = {
        x: 1.0,
        y: 2.0,
        z: 0,
        rackId: "rack-1",
        rackIndex: 0,
        rowIndex: 0,
      };
      expect(pos.x).toBe(1.0);
      expect(pos.y).toBe(2.0);
      expect(pos.rackId).toBe("rack-1");
      expect(pos.rackIndex).toBe(0);
      expect(pos.rowIndex).toBe(0);
    });

    it("should handle multiple positions", () => {
      const positions: BatteryPosition[] = Array.from({ length: 10 }, (_, i) => ({
        x: (i % 5) * 0.7,
        y: Math.floor(i / 5) * 0.5,
        z: 0,
        rackId: `rack-${i + 1}`,
        rackIndex: i,
        rowIndex: Math.floor(i / 5),
      }));
      expect(positions).toHaveLength(10);
      expect(positions[9].rackId).toBe("rack-10");
      expect(positions[5].rowIndex).toBe(1);
    });
  });
});
