// @vitest-environment jsdom
/**
 * EBATT-296 Sprint 4 — CandidateThumbnail SVG geometry + palette (P8).
 *
 * Pins the as-built pure-SVG floor-plan thumbnail shipped in Sprint 3 (928dc7f6):
 * role="img" + aria-label (using positions.length), a viewBox with a 0.3m margin on
 * every side, a fill:none room outline, and one rect per position colored by per-rackIndex
 * violation (#ef4444 violating / #10b981 clean). rackHasViolation keys on pos.rackIndex,
 * NOT the .map() array position. Test-only; the component is FROZEN this sprint.
 */
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

import CandidateThumbnail from "../CandidateThumbnail";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";

afterEach(cleanup);

const ROOM = { length: 10, width: 8 };

function makeViolation(overrides: Partial<ClearanceViolation> = {}): ClearanceViolation {
  return {
    type: "working_space",
    standard: "IEEE-484",
    placementIndex: 0,
    placementLabel: "Rack 1",
    requiredClearance: 0.9,
    actualClearance: 0.5,
    direction: "north",
    suggestion: "Increase aisle width",
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<LayoutCandidate> = {}): LayoutCandidate {
  return {
    id: "layout-x",
    arrangement: "LINEAR",
    positions: [
      { x: 1, y: 2, z: 0, rackId: "r0", rackIndex: 0, rowIndex: 0 },
      { x: 4, y: 5, z: 0, rackId: "r1", rackIndex: 1, rowIndex: 0 },
    ],
    rackCount: 2,
    requestedCount: 2,
    batteriesPerRow: 2,
    scores: { spaceUtilization: 0.8, accessibility: 0.7, compliance: 0.9, composite: 0.8 },
    effectiveRackWidth: 0.6,
    effectiveRackDepth: 0.8,
    violations: [],
    isValid: true,
    ...overrides,
  };
}

describe("CandidateThumbnail — SVG geometry + palette (EBATT-296 P8)", () => {
  it("P8: renders role=img with aria-label, margin viewBox, outline, and per-rackIndex colored racks", () => {
    const candidate = makeCandidate({ violations: [makeViolation({ placementIndex: 0 })] });
    const { container } = render(<CandidateThumbnail candidate={candidate} room={ROOM} />);

    const svg = container.querySelector('svg[role="img"]');
    expect(svg).not.toBeNull();
    expect(svg?.getAttribute("aria-label")).toBe("LINEAR floor plan: 2 racks in 10×8 m room");
    expect(svg?.getAttribute("viewBox")).toBe("-0.3 -0.3 10.6 8.6");
    expect(svg?.getAttribute("preserveAspectRatio")).toBe("xMidYMid meet");

    const rects = Array.from(container.querySelectorAll("rect"));
    // First rect = room outline (fill:none), then one rect per position.
    const outline = rects[0];
    expect(outline.getAttribute("fill")).toBe("none");
    expect(outline.getAttribute("stroke")).toBe("#334155");
    expect(outline.getAttribute("width")).toBe("10");
    expect(outline.getAttribute("height")).toBe("8");

    // Rack rects = those with a solid palette fill (exclude the fill:none outline).
    const rackRects = rects.filter(
      (r) => r.getAttribute("fill") === "#ef4444" || r.getAttribute("fill") === "#10b981",
    );
    expect(rackRects).toHaveLength(2);

    const violating = rackRects.filter((r) => r.getAttribute("fill") === "#ef4444");
    const clean = rackRects.filter((r) => r.getAttribute("fill") === "#10b981");
    expect(violating).toHaveLength(1);
    expect(clean).toHaveLength(1);

    // Violating rack = the position with rackIndex 0 at (1,2), sized effectiveRackWidth×Depth.
    expect(violating[0].getAttribute("x")).toBe("1");
    expect(violating[0].getAttribute("y")).toBe("2");
    expect(violating[0].getAttribute("width")).toBe("0.6");
    expect(violating[0].getAttribute("height")).toBe("0.8");
    // Clean rack = the position with rackIndex 1 at (4,5).
    expect(clean[0].getAttribute("x")).toBe("4");
    expect(clean[0].getAttribute("y")).toBe("5");
  });

  it("colors every rack clean (#10b981) when the candidate has no violations", () => {
    const candidate = makeCandidate({ violations: [] });
    const { container } = render(<CandidateThumbnail candidate={candidate} room={ROOM} />);
    const rects = Array.from(container.querySelectorAll("rect"));
    expect(rects.filter((r) => r.getAttribute("fill") === "#ef4444")).toHaveLength(0);
    expect(rects.filter((r) => r.getAttribute("fill") === "#10b981")).toHaveLength(2);
  });

  // EBATT-624 case 29 (DP6). The rack dims are overridden to 0.45×0.5 so they differ from the
  // 0.6×0.8 footprint — makeCandidate's default rack is also 0.6×0.8, which would not discriminate.
  describe("EBATT-624 case 29: enclosures drawn at enclosureFootprint", () => {
    const ENCLOSURE_POSITIONS: LayoutCandidate["positions"] = [
      { x: 1, y: 2, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
      { x: 4, y: 5, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
      { x: 6, y: 5, z: 0, rackId: "rack-3", rackIndex: 2, rowIndex: 0 },
    ];

    function rackRectSizes(candidate: LayoutCandidate): Record<string, [string | null, string | null]> {
      const { container } = render(<CandidateThumbnail candidate={candidate} room={ROOM} />);
      const rackRects = Array.from(container.querySelectorAll("rect")).filter((r) => r.getAttribute("fill") !== "none");
      return Object.fromEntries(
        rackRects.map((r) => [r.getAttribute("x") ?? "", [r.getAttribute("width"), r.getAttribute("height")]]),
      );
    }

    it("should keep rack-1 at the effective rack dims and draw each rackIndex >= 1 rect at the footprint", () => {
      const sizes = rackRectSizes(makeCandidate({
        effectiveRackWidth: 0.45,
        effectiveRackDepth: 0.5,
        enclosureFootprint: { width: 0.6, depth: 0.8, height: 1.2 },
        positions: ENCLOSURE_POSITIONS,
      }));
      expect(sizes).toEqual({ "1": ["0.45", "0.5"], "4": ["0.6", "0.8"], "6": ["0.6", "0.8"] });
    });

    it("should draw every rect at the effective rack dims when the candidate has no enclosureFootprint", () => {
      const sizes = rackRectSizes(makeCandidate({
        effectiveRackWidth: 0.45,
        effectiveRackDepth: 0.5,
        positions: ENCLOSURE_POSITIONS,
      }));
      expect(sizes).toEqual({ "1": ["0.45", "0.5"], "4": ["0.45", "0.5"], "6": ["0.45", "0.5"] });
    });
  });
});
