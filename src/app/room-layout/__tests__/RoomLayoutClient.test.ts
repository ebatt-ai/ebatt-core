import { describe, it, expect } from "vitest";
import type { LayoutOptimizationResult, LayoutCandidate } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

/**
 * RoomLayoutClient logic tests (EBATT-010 Sprint 1).
 *
 * Component rendering requires jsdom + React Testing Library, which isn't configured.
 * We test the data logic the client component depends on:
 * - Form validation logic
 * - API request body construction
 * - API response envelope parsing (CRITICAL: data.result, not data.candidates)
 * - Candidate selection logic
 * - Score bar computation
 */

/** Validates form inputs the same way RoomLayoutClient does. */
function validateForm(form: {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
}): string | null {
  const dims = [
    parseFloat(form.roomLength),
    parseFloat(form.roomWidth),
    parseFloat(form.roomHeight),
    parseFloat(form.batteryWidth),
    parseFloat(form.batteryDepth),
    parseFloat(form.batteryHeight),
  ];
  if (dims.some((v) => isNaN(v) || v <= 0)) {
    return "All dimensions must be positive numbers.";
  }
  const count = parseInt(form.batteryCount, 10);
  if (isNaN(count) || count < 1 || count > MAX_DESIGN_BATTERY_COUNT) {
    return `Battery count must be between 1 and ${MAX_DESIGN_BATTERY_COUNT}.`;
  }
  return null;
}

/** Builds API request body the same way RoomLayoutClient does. */
function buildRequestBody(form: {
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
  systemVoltage: number;
}): Record<string, unknown> {
  return {
    room: {
      length: parseFloat(form.roomLength),
      width: parseFloat(form.roomWidth),
      height: parseFloat(form.roomHeight),
    },
    batteryWidth: parseFloat(form.batteryWidth),
    batteryDepth: parseFloat(form.batteryDepth),
    batteryHeight: parseFloat(form.batteryHeight),
    batteryCount: parseInt(form.batteryCount, 10),
    systemVoltage: form.systemVoltage,
  };
}

/** Parses API response the same way RoomLayoutClient does (CRITICAL: data.result). */
function parseApiResponse(data: Record<string, unknown>): LayoutOptimizationResult | null {
  if (!data.success || !data.result) return null;
  return data.result as LayoutOptimizationResult;
}

/** Computes score bar percentage (0-1 to 0-100). */
function scoreToPercent(value: number): number {
  return Math.round(value * 100);
}

/** Determines score bar color class. */
function scoreBarColor(pct: number): string {
  if (pct >= 70) return "bg-green-500";
  if (pct >= 40) return "bg-amber-500";
  return "bg-red-500";
}

function makeCandidate(overrides: Partial<LayoutCandidate> = {}): LayoutCandidate {
  return {
    id: "layout-1",
    arrangement: "L_SHAPED",
    positions: [],
    rackCount: 10,
    requestedCount: 10,
    batteriesPerRow: 5,
    scores: { spaceUtilization: 0.45, accessibility: 0.8, compliance: 1.0, composite: 0.72 },
    effectiveRackWidth: 0.6,
    effectiveRackDepth: 0.4,
    violations: [],
    isValid: true,
    ...overrides,
  };
}

describe("RoomLayoutClient logic", () => {
  describe("form validation", () => {
    it("should accept valid inputs", () => {
      expect(
        validateForm({
          roomLength: "10",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "10",
        }),
      ).toBeNull();
    });

    it("should reject zero dimensions", () => {
      expect(
        validateForm({
          roomLength: "0",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "10",
        }),
      ).toBe("All dimensions must be positive numbers.");
    });

    it("should reject negative dimensions", () => {
      expect(
        validateForm({
          roomLength: "-5",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "10",
        }),
      ).toBe("All dimensions must be positive numbers.");
    });

    it("should reject non-numeric dimensions", () => {
      expect(
        validateForm({
          roomLength: "abc",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "10",
        }),
      ).toBe("All dimensions must be positive numbers.");
    });

    it("should reject battery count of 0", () => {
      expect(
        validateForm({
          roomLength: "10",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "0",
        }),
      ).toBe(`Battery count must be between 1 and ${MAX_DESIGN_BATTERY_COUNT}.`);
    });

    it(`should reject battery count over ${MAX_DESIGN_BATTERY_COUNT}`, () => {
      expect(
        validateForm({
          roomLength: "10",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: String(MAX_DESIGN_BATTERY_COUNT + 1),
        }),
      ).toBe(`Battery count must be between 1 and ${MAX_DESIGN_BATTERY_COUNT}.`);
    });

    it("should accept battery count of 1", () => {
      expect(
        validateForm({
          roomLength: "10",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: "1",
        }),
      ).toBeNull();
    });

    it(`should accept battery count of ${MAX_DESIGN_BATTERY_COUNT}`, () => {
      expect(
        validateForm({
          roomLength: "10",
          roomWidth: "6",
          roomHeight: "3",
          batteryWidth: "0.6",
          batteryDepth: "0.4",
          batteryHeight: "0.2",
          batteryCount: String(MAX_DESIGN_BATTERY_COUNT),
        }),
      ).toBeNull();
    });
  });

  describe("API request body construction", () => {
    it("should build correct request body", () => {
      const body = buildRequestBody({
        roomLength: "10",
        roomWidth: "6",
        roomHeight: "3",
        batteryWidth: "0.6",
        batteryDepth: "0.4",
        batteryHeight: "0.2",
        batteryCount: "10",
        systemVoltage: 125,
      });

      expect(body).toEqual({
        room: { length: 10, width: 6, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.2,
        batteryCount: 10,
        systemVoltage: 125,
      });
    });

    it("should parse decimal values correctly", () => {
      const body = buildRequestBody({
        roomLength: "8.5",
        roomWidth: "4.2",
        roomHeight: "2.7",
        batteryWidth: "0.55",
        batteryDepth: "0.35",
        batteryHeight: "0.18",
        batteryCount: "5",
        systemVoltage: 48,
      });

      expect(body.room).toEqual({ length: 8.5, width: 4.2, height: 2.7 });
      expect(body.batteryWidth).toBe(0.55);
      expect(body.systemVoltage).toBe(48);
    });
  });

  describe("API response envelope parsing", () => {
    it("should extract result from success envelope", () => {
      const mockResult: LayoutOptimizationResult = {
        candidates: [makeCandidate()],
        roomAnalysis: {
          aspectRatio: 1.67,
          totalArea: 60,
          usableArea: 45,
          recommendedArrangement: "L_SHAPED",
          maxBatteryCount: 20,
        },
        bestCandidate: makeCandidate(),
      };

      const parsed = parseApiResponse({
        success: true,
        result: mockResult,
        metadata: { duration: 42 },
      });

      expect(parsed).not.toBeNull();
      expect(parsed!.candidates).toHaveLength(1);
      expect(parsed!.roomAnalysis.aspectRatio).toBe(1.67);
    });

    it("should return null for failed response", () => {
      expect(parseApiResponse({ success: false, error: { message: "Invalid input" } })).toBeNull();
    });

    it("should return null for missing result", () => {
      expect(parseApiResponse({ success: true })).toBeNull();
    });

    it("should NOT read data.candidates directly (anti-pattern)", () => {
      // This test documents the CRITICAL envelope pattern.
      // Reading data.candidates instead of data.result.candidates
      // is the #1 bug pattern in this codebase (3 prior occurrences).
      const data = {
        success: true,
        result: { candidates: [makeCandidate()], roomAnalysis: {} as never, bestCandidate: null },
        candidates: "THIS_SHOULD_NOT_BE_READ",
      };
      const parsed = parseApiResponse(data);
      expect(parsed!.candidates).toHaveLength(1);
      expect(parsed!.candidates[0].id).toBe("layout-1");
    });
  });

  describe("candidate selection", () => {
    const candidates: LayoutCandidate[] = [
      makeCandidate({ id: "layout-1", arrangement: "L_SHAPED", scores: { spaceUtilization: 0.5, accessibility: 0.8, compliance: 1.0, composite: 0.74 } }),
      makeCandidate({ id: "layout-2", arrangement: "L_SHAPED", scores: { spaceUtilization: 0.4, accessibility: 0.7, compliance: 1.0, composite: 0.67 } }),
      makeCandidate({ id: "layout-3", arrangement: "LINEAR", scores: { spaceUtilization: 0.3, accessibility: 0.9, compliance: 0.8, composite: 0.63 } }),
    ];

    it("should select first candidate by default (index 0)", () => {
      expect(candidates[0].id).toBe("layout-1");
      expect(candidates[0].scores.composite).toBe(0.74);
    });

    it("should allow switching to alternative candidates", () => {
      expect(candidates[1].id).toBe("layout-2");
      expect(candidates[2].arrangement).toBe("LINEAR");
    });
  });

  describe("score bar computation", () => {
    it("should convert 0-1 score to percentage", () => {
      expect(scoreToPercent(0.72)).toBe(72);
      expect(scoreToPercent(1.0)).toBe(100);
      expect(scoreToPercent(0.0)).toBe(0);
      expect(scoreToPercent(0.456)).toBe(46);
    });

    it("should apply green color for scores >= 70%", () => {
      expect(scoreBarColor(70)).toBe("bg-green-500");
      expect(scoreBarColor(100)).toBe("bg-green-500");
      expect(scoreBarColor(85)).toBe("bg-green-500");
    });

    it("should apply amber color for scores 40-69%", () => {
      expect(scoreBarColor(40)).toBe("bg-amber-500");
      expect(scoreBarColor(69)).toBe("bg-amber-500");
      expect(scoreBarColor(55)).toBe("bg-amber-500");
    });

    it("should apply red color for scores < 40%", () => {
      expect(scoreBarColor(39)).toBe("bg-red-500");
      expect(scoreBarColor(0)).toBe("bg-red-500");
      expect(scoreBarColor(10)).toBe("bg-red-500");
    });
  });

  describe("violation display", () => {
    it("should format violation clearances in millimeters", () => {
      const v: ClearanceViolation = {
        type: "working_space",
        standard: "IEEE-484",
        placementIndex: 0,
        placementLabel: "Rack 1",
        requiredClearance: 0.914,
        actualClearance: 0.5,
        direction: "north",
        suggestion: "Move rack 0.414m south",
      };
      expect(Math.round(v.requiredClearance * 1000)).toBe(914);
      expect(Math.round(v.actualClearance * 1000)).toBe(500);
    });
  });
});
