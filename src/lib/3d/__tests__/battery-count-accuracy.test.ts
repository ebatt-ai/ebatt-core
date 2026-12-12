import { describe, it, expect } from "vitest";
import { computeLayout, type LayoutInput } from "../layout-calculator";
import { bridgeCandidateToScene } from "../spatial-bridge";
import type { LayoutCandidate } from "../../spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";

const defaultCabinet = {
  name: "Floor Standing Medium",
  type: "floor_standing" as const,
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 3,
};

const defaultBattery = { width: 137, height: 213, depth: 228 };

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.25,
  totalArea: 20,
  usableArea: 16.65,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 20,
};

function makeCandidate(positionCount: number): LayoutCandidate {
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions: Array.from({ length: positionCount }, (_, i) => ({
      x: 1.5 + i * 1.5,
      y: 1.0,
      z: 0,
      rackId: `rack-${i}`,
      rackIndex: i,
      rowIndex: 0,
    })),
    rackCount: positionCount,
    requestedCount: positionCount,
    batteriesPerRow: positionCount,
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

describe("computeLayout grid fill accuracy", () => {
  const baseInput: LayoutInput = {
    cabinet: defaultCabinet,
    battery: defaultBattery,
    totalBatteryCount: 1,
  };

  it.each([1, 2, 3, 5, 7, 9, 11])(
    "should not overshoot grid for %d batteries",
    (count) => {
      const result = computeLayout({ ...baseInput, totalBatteryCount: count });
      const { layout } = result.systemData;
      const gridProduct =
        layout.selected_num_blocks_width *
        layout.selected_num_blocks_depth *
        layout.selected_shelves_per_compartment;
      expect(gridProduct).toBeGreaterThanOrEqual(
        Math.min(count, result.blocksPerCabinet),
      );
      // Grid should not massively overshoot — at most double the target
      const target = Math.min(count, result.blocksPerCabinet);
      if (target > 0) {
        expect(gridProduct).toBeLessThanOrEqual(target * 2);
      }
    },
  );

  it("should fill width first for 3 batteries in a 5x2 grid", () => {
    // innerWidth=794, availableWidth=744, gap=10
    // floor((744+10)/(137+10))=floor(754/147)=5 → maxWidth=5
    // innerDepth=597, availableDepth=572
    // floor((572+10)/(228+10))=floor(582/238)=2 → maxDepth=2
    // For 3 batteries: width=3, depth=ceil(3/3)=1, not 3×2=6
    const result = computeLayout({ ...baseInput, totalBatteryCount: 3 });
    const { layout } = result.systemData;
    expect(layout.selected_num_blocks_width).toBe(3);
    expect(layout.selected_num_blocks_depth).toBe(1);
  });

  it("should use depth when width is full", () => {
    // For 7 batteries in 5x2 grid: width=5, depth=ceil(7/5)=2
    const result = computeLayout({ ...baseInput, totalBatteryCount: 7 });
    const { layout } = result.systemData;
    expect(layout.selected_num_blocks_width).toBe(5);
    expect(layout.selected_num_blocks_depth).toBe(2);
  });
});

describe("bridgeCandidateToScene battery count", () => {
  const room = { length: 10, width: 8, height: 3 };

  it("should set batteryCount on each PositionedCabinet", () => {
    const candidate = makeCandidate(2);
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      defaultBattery,
      6,
      mockRoomAnalysis,
    );
    const totalAssigned = scene.cabinets.reduce(
      (sum, c) => sum + c.batteryCount,
      0,
    );
    expect(totalAssigned).toBe(6);
  });

  it("should distribute 9 batteries across 3 positions evenly", () => {
    const candidate = makeCandidate(3);
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      defaultBattery,
      9,
      mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(3);
    for (const cab of scene.cabinets) {
      expect(cab.batteryCount).toBe(3);
    }
  });

  it("should not force 1 battery when distribution assigns 0", () => {
    // 1 battery across 3 positions: first gets 1, others get 0
    const candidate = makeCandidate(3);
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      defaultBattery,
      1,
      mockRoomAnalysis,
    );
    const counts = scene.cabinets.map((c) => c.batteryCount);
    expect(counts.reduce((a, b) => a + b, 0)).toBe(1);
    // At least one cabinet should have 0
    expect(counts.filter((c) => c === 0).length).toBeGreaterThan(0);
  });
});
