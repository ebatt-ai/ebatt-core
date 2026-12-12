import { describe, it, expect } from "vitest";
import { isValidElement, type ReactElement } from "react";

import { bridgeCandidateToScene } from "@/lib/3d/spatial-bridge";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { RoomAnalysis } from "@/../generated/types";
import Shelves from "@/components/3d/canvas/Shelves";
import Batteries from "@/components/3d/canvas/Batteries";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.25,
  totalArea: 20,
  usableArea: 16.65,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 20,
};

function makeCandidate(): LayoutCandidate {
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions: [
      { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
      { x: 3.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
    ],
    rackCount: 2,
    requestedCount: 2,
    batteriesPerRow: 2,
    scores: {
      spaceUtilization: 0.6,
      accessibility: 0.8,
      compliance: 1.0,
      composite: 0.78,
    },
    effectiveRackWidth: 0.6,
    effectiveRackDepth: 0.4,
    violations: [],
    isValid: true,
  };
}

describe("BUG-FIX-68 — cabinet dims flow through bridge (AC-1)", () => {
  const room = { length: 5, width: 4, height: 3 };
  const battery = { width: 137, height: 213, depth: 228 };

  it("populates non-zero cabinet width/height/depth on every cabinet entry", () => {
    const scene = bridgeCandidateToScene(
      makeCandidate(),
      room,
      battery,
      4,
      mockRoomAnalysis,
    );

    expect(scene.cabinets.length).toBeGreaterThan(0);
    for (const cab of scene.cabinets) {
      expect(cab.data.cabinet.width).toBeGreaterThan(0);
      expect(cab.data.cabinet.height).toBeGreaterThan(0);
      expect(cab.data.cabinet.depth).toBeGreaterThan(0);
    }
  });

  it("flows cabinetOverride dimensions through to scene cabinets", () => {
    const customCabinet: CabinetTemplate = {
      name: "Custom Large",
      type: "floor_standing",
      width: 1000,
      height: 2200,
      depth: 800,
      wall_thickness: 3,
    };

    const scene = bridgeCandidateToScene(
      makeCandidate(),
      room,
      battery,
      4,
      mockRoomAnalysis,
      customCabinet,
    );

    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(1.0, 3);
    expect(scene.cabinets[0].data.cabinet.height).toBeCloseTo(2.2, 3);
    expect(scene.cabinets[0].data.cabinet.depth).toBeCloseTo(0.8, 3);
  });
});

describe("BUG-FIX-68 — visibleDistance bumped 3→6 on minor labels (AC-2)", () => {
  function findAnnotatedBlock(
    elements: React.ReactElement[],
  ): ReactElement | null {
    for (const el of elements) {
      if (!isValidElement(el)) continue;
      const props = el.props as {
        annotations?: Record<string, { visibleDistance?: number }>;
      };
      if (props.annotations && Object.keys(props.annotations).length > 0) {
        return el;
      }
    }
    return null;
  }

  it("Shelves' annotated corner shelf uses visibleDistance=6 on width/depth/height", () => {
    const elements = Shelves({ data: optimalData });
    const annotated = findAnnotatedBlock(elements);
    expect(annotated).not.toBeNull();

    const annotations = (
      annotated!.props as {
        annotations: Record<
          "width" | "depth" | "height",
          { visibleDistance?: number }
        >;
      }
    ).annotations;

    expect(annotations.width.visibleDistance).toBe(6);
    expect(annotations.depth.visibleDistance).toBe(6);
    expect(annotations.height.visibleDistance).toBe(6);
  });

  it("Batteries' annotated corner battery uses visibleDistance=6 on width/depth/height", () => {
    const elements = Batteries({ data: optimalData });
    const annotated = findAnnotatedBlock(elements);
    expect(annotated).not.toBeNull();

    const annotations = (
      annotated!.props as {
        annotations: Record<
          "width" | "depth" | "height",
          { visibleDistance?: number }
        >;
      }
    ).annotations;

    expect(annotations.width.visibleDistance).toBe(6);
    expect(annotations.depth.visibleDistance).toBe(6);
    expect(annotations.height.visibleDistance).toBe(6);
  });
});
