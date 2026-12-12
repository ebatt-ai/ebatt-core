import { describe, it, expect } from "vitest";
import {
  bridgeCandidateToScene,
  bridgeSpatialToScene,
} from "../spatial-bridge";
import type { CabinetTemplate } from "../cabinet-templates";
import type {
  LayoutOptimizationResult,
  LayoutCandidate,
} from "../../spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.25,
  totalArea: 20,
  usableArea: 16.65,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 20,
};

function makeCandidate(overrides?: Partial<LayoutCandidate>): LayoutCandidate {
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
    ...overrides,
  };
}

describe("bridgeCandidateToScene", () => {
  const room = { length: 5, width: 4, height: 3 };
  const battery = { width: 137, height: 213, depth: 228 };

  it("should produce 2 cabinets for 2-rack candidate", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(2);
  });

  it("should map spatial coordinates to Three.js (centered at origin)", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    // pos + slot/2 − room/2: (1.5+0.3-2.5, 0, 1.0+0.2-2.0) = (-0.7, 0, -0.8)
    expect(scene.cabinets[0].position.x).toBeCloseTo(-0.7, 3);
    expect(scene.cabinets[0].position.y).toBe(0);
    expect(scene.cabinets[0].position.z).toBeCloseTo(-0.8, 3);

    // pos + slot/2 − room/2: (3.0+0.3-2.5, 0, 1.0+0.2-2.0) = (0.8, 0, -0.8)
    expect(scene.cabinets[1].position.x).toBeCloseTo(0.8, 3);
    expect(scene.cabinets[1].position.z).toBeCloseTo(-0.8, 3);
  });

  it("should mark racks with violations as non-compliant", () => {
    const candidate = makeCandidate({
      violations: [
        {
          type: "working_space",
          standard: "IEEE-484",
          placementIndex: 1,
          placementLabel: "rack-1",
          requiredClearance: 0.914,
          actualClearance: 0.5,
          direction: "north",
          suggestion: "Increase clearance",
        },
      ],
      isValid: false,
    });
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.cabinets[0].isCompliant).toBe(true);
    expect(scene.cabinets[1].isCompliant).toBe(false);
    expect(scene.cabinets[1].violations).toHaveLength(1);
  });

  it("should set room dimensions in scene data", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.room).toEqual(room);
  });

  it("should include roomAnalysis and bestCandidateId", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.roomAnalysis).toBe(mockRoomAnalysis);
    expect(scene.bestCandidateId).toBe("layout-1");
  });

  it("should produce processed data in meters", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    // Cabinet width 600mm → 0.6m after processing
    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(0.6, 3);
    expect(scene.cabinets[0].data.battery.width).toBeCloseTo(0.137, 3);
  });

  it("should set rackId on each cabinet", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.cabinets[0].rackId).toBe("rack-0");
    expect(scene.cabinets[1].rackId).toBe("rack-1");
  });

  it("should accept a cabinet override and use it instead of auto-select", () => {
    const candidate = makeCandidate();
    const customCabinet: CabinetTemplate = {
      name: "Custom Large",
      type: "floor_standing",
      width: 1000,
      height: 2200,
      depth: 800,
      wall_thickness: 3,
    };
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
      customCabinet,
    );
    // Custom cabinet is 1000mm = 1.0m wide
    expect(scene.cabinets[0].data.cabinet.width).toBeCloseTo(1.0, 3);
  });

  it("should not have overflow when batteries fit", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    expect(scene.batteryOverflow).toBeUndefined();
  });

  it("should detect overflow when batteries exceed capacity", () => {
    // Use a tiny cabinet that holds very few batteries
    const tinyCabinet: CabinetTemplate = {
      name: "Tiny",
      type: "wall_mount",
      width: 200,
      height: 300,
      depth: 300,
      wall_thickness: 3,
    };
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      100,
      mockRoomAnalysis,
      tinyCabinet,
    );
    // Tiny cabinet likely holds 0 batteries (137mm + 50mm side clearance > 194mm inner width)
    expect(scene.batteryOverflow).toBeDefined();
    expect(scene.batteryOverflow!.requested).toBe(100);
    expect(scene.batteryOverflow!.shortfall).toBeGreaterThan(0);
  });

  it("should distribute batteries evenly across positions", () => {
    const candidate = makeCandidate(); // 2 positions
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      6, // 6 batteries across 2 positions = 3 each
      mockRoomAnalysis,
    );
    expect(scene.cabinets).toHaveLength(2);
    // Both cabinets should have batteries
    expect(scene.cabinets[0].data.layout.total_blocks_in_system).toBeGreaterThan(0);
    expect(scene.cabinets[1].data.layout.total_blocks_in_system).toBeGreaterThan(0);
  });

  it("should pass custom clearances to layout computation", () => {
    const candidate = makeCandidate();
    // Use very small above_terminals to get more shelves
    const sceneSmall = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
      undefined,
      { above_terminals: 10 },
    );
    // Use very large above_terminals to get fewer shelves
    const sceneLarge = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
      undefined,
      { above_terminals: 300 },
    );
    // Both should produce valid scene data
    expect(sceneSmall.cabinets).toHaveLength(2);
    expect(sceneLarge.cabinets).toHaveLength(2);
    // The layout data should differ (different shelf spacing)
    const smallShelfSpacing = sceneSmall.cabinets[0].data.layout.shelf_spacing;
    const largeShelfSpacing = sceneLarge.cabinets[0].data.layout.shelf_spacing;
    expect(largeShelfSpacing).toBeGreaterThan(smallShelfSpacing);
  });

  it("should use default clearances when none specified", () => {
    const candidate = makeCandidate();
    const scene = bridgeCandidateToScene(
      candidate,
      room,
      battery,
      4,
      mockRoomAnalysis,
    );
    // With default above_terminals=180mm, shelf_spacing = (10+180+213)/1000 = 0.403m
    expect(scene.cabinets[0].data.layout.shelf_spacing).toBeCloseTo(0.403, 3);
  });
});

describe("bridgeSpatialToScene", () => {
  it("should return null for empty candidates", () => {
    const result: LayoutOptimizationResult = {
      candidates: [],
      roomAnalysis: mockRoomAnalysis,
      bestCandidate: null,
    };
    const scene = bridgeSpatialToScene(result, { width: 137, height: 213, depth: 228 }, 4, 3);
    expect(scene).toBeNull();
  });

  it("should bridge the best candidate", () => {
    const candidate = makeCandidate();
    const result: LayoutOptimizationResult = {
      candidates: [candidate],
      roomAnalysis: mockRoomAnalysis,
      bestCandidate: candidate,
    };
    const scene = bridgeSpatialToScene(result, { width: 137, height: 213, depth: 228 }, 4, 3);
    expect(scene).not.toBeNull();
    expect(scene!.cabinets.length).toBeGreaterThan(0);
  });
});
