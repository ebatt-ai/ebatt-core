import { describe, it, expect } from "vitest";
import { bridgeCandidateToScene, type SceneData } from "../spatial-bridge";
import type { LayoutCandidate } from "../../spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";
import type {
  VentilationPort,
  ConcentrationGrid,
} from "../../h2-visualization/types";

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
    ],
    rackCount: 1,
    requestedCount: 1,
    batteriesPerRow: 1,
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

describe("SceneData vent overlay fields (EBATT-245)", () => {
  const room = { length: 5, width: 4, height: 3 };
  const battery = { width: 137, height: 213, depth: 228 };

  it("bridgeCandidateToScene output omits ventPorts/h2Grid by default", () => {
    const scene = bridgeCandidateToScene(
      makeCandidate(),
      room,
      battery,
      2,
      mockRoomAnalysis,
    );
    expect("ventPorts" in scene).toBe(false);
    expect("h2Grid" in scene).toBe(false);
    expect(scene.ventPorts).toBeUndefined();
    expect(scene.h2Grid).toBeUndefined();
  });

  it("SceneData literal with ventPorts + h2Grid type-checks and survives structuredClone", () => {
    const base = bridgeCandidateToScene(
      makeCandidate(),
      room,
      battery,
      2,
      mockRoomAnalysis,
    );
    const grid: ConcentrationGrid = {
      rows: 1,
      cols: 1,
      cellSize: 0.5,
      cells: [
        {
          row: 0,
          col: 0,
          centerX: 0.25,
          centerY: 0.25,
          concentration: 0.1,
          zone: "safe",
        },
      ],
      maxConcentration: 0.1,
      minConcentration: 0.1,
    };
    const scene: SceneData = {
      ...base,
      ventPorts: [
        { id: "port-1", wall: "north", offset: 1.2, type: "inlet" },
        { id: "port-2", wall: "south", offset: 2.4, type: "outlet", heightM: 2.5 },
      ],
      h2Grid: grid,
    };
    const cloned = structuredClone(scene);
    expect(cloned.ventPorts).toHaveLength(2);
    expect(cloned.ventPorts?.[1].heightM).toBe(2.5);
    expect(cloned.h2Grid?.maxConcentration).toBe(0.1);
    expect(cloned.h2Grid?.cells).toHaveLength(1);
  });

  it("VentilationPort with and without heightM both satisfy the type", () => {
    const withHeight: VentilationPort = {
      id: "port-1",
      wall: "east",
      offset: 0.5,
      type: "outlet",
      heightM: 2.2,
    };
    const withoutHeight: VentilationPort = {
      id: "port-2",
      wall: "west",
      offset: 1.0,
      type: "inlet",
    };
    expect(withHeight.heightM).toBe(2.2);
    expect(withoutHeight.heightM).toBeUndefined();
  });
});
