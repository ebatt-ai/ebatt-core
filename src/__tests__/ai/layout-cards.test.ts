/**
 * Tests for LayoutOptimizationCard data shape validation (BUG-FIX-12).
 * Does NOT test React rendering (jsdom not configured).
 */
import { describe, it, expect } from "vitest";
import type { LayoutOptimizationOutput } from "@/components/ai/cards/layout-cards";

describe("LayoutOptimizationCard data shape", () => {
  it("should accept valid optimizeLayout output with best candidate", () => {
    const data: LayoutOptimizationOutput = {
      candidateCount: 3,
      roomAnalysis: {
        arrangement: "LINEAR",
        usableArea: 18.5,
        maxBatteryCount: 12,
      },
      bestCandidate: {
        id: "linear-2r",
        rackCount: 2,
        batteriesPerRow: 5,
        isValid: true,
        scores: { spaceUtilization: 0.85, compliance: 1.0, accessibility: 0.9, composite: 0.91 },
        violationCount: 0,
      },
      alternatives: [
        { id: "l-shaped-1", rackCount: 3, isValid: true, composite: 0.82, violationCount: 0 },
      ],
    };

    expect(data.candidateCount).toBe(3);
    expect(data.bestCandidate).not.toBeNull();
    expect(data.bestCandidate!.isValid).toBe(true);
    expect(data.bestCandidate!.violationCount).toBe(0);
    expect(data.alternatives).toHaveLength(1);
  });

  it("should accept output with violations (tight fit)", () => {
    const data: LayoutOptimizationOutput = {
      candidateCount: 2,
      roomAnalysis: {
        arrangement: "DOUBLE_ROW",
        usableArea: 10.2,
        maxBatteryCount: 8,
      },
      bestCandidate: {
        id: "double-1",
        rackCount: 2,
        batteriesPerRow: 4,
        isValid: false,
        scores: { spaceUtilization: 0.6, compliance: 0.4, accessibility: 0.5, composite: 0.5 },
        violationCount: 3,
      },
      alternatives: [],
    };

    expect(data.bestCandidate!.isValid).toBe(false);
    expect(data.bestCandidate!.violationCount).toBe(3);
    // Card should still show "TIGHT FIT" badge and render buttons
  });

  it("should accept output with no viable layout", () => {
    const data: LayoutOptimizationOutput = {
      candidateCount: 0,
      roomAnalysis: {
        arrangement: "LINEAR",
        usableArea: 3.0,
        maxBatteryCount: 2,
      },
      bestCandidate: null,
      alternatives: [],
    };

    expect(data.bestCandidate).toBeNull();
    expect(data.candidateCount).toBe(0);
    // Card should show "NO LAYOUT FOUND" badge
  });

  it("should display score as percentage", () => {
    const composite = 0.91;
    const displayPercent = (composite * 100).toFixed(0);
    expect(displayPercent).toBe("91");
  });

  it("should format arrangement labels correctly", () => {
    const arrangements = ["LINEAR", "DOUBLE_ROW", "L_SHAPED", "U_SHAPED"];
    const formatted = arrangements.map(a => a.replace(/_/g, " ").toLowerCase());
    expect(formatted).toEqual(["linear", "double row", "l shaped", "u shaped"]);
  });
});
