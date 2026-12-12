import { describe, it, expect } from "vitest";
import {
  RACK_SCENE,
  computeTierDeckElevations,
  distributeRackBatteries,
  bridgeRackCandidateToScene,
} from "../rack-scene-bridge";
import { bridgeCandidateToScene } from "../spatial-bridge";
import type { LayoutCandidate } from "../../spatial/types";
import type { CabinetRow } from "../../cabinets/types";
import type { RackConfigCandidate } from "../../calculations/shared/rack-config-types";
import type { RoomAnalysis } from "../../../../generated/types";

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33,
  totalArea: 48,
  usableArea: 40,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 20,
};

/** Frame row fixture shaped like the 0062 open-frame seeds
 *  (incl. wall_thickness_mm: 0, review_status: "unreviewed"). */
const frame: CabinetRow = {
  id: "cab-sub-enersys-rack-3t2r-seismic",
  name: "EnerSys 3-Tier 2-Row Seismic Battery Rack",
  category: "substation",
  width_mm: 2440,
  height_mm: 1600,
  depth_mm: 860,
  wall_thickness_mm: 0,
  door_type: "front_access",
  nema_rating: null,
  description: null,
  sort_order: 48,
  created_at: "2026-07-01T00:00:00Z",
  compartments: 1,
  divider_thickness_mm: 0,
  manufacturer_id: null,
  ip_rating: null,
  weight_capacity_per_shelf_kg: null,
  max_total_load_kg: 7500,
  internal_width_mm: null,
  internal_depth_mm: null,
  internal_height_mm: null,
  plinth_height_mm: 0,
  top_vent_height_mm: 0,
  electronics_height_mm: 0,
  door_config: "front_access",
  mounting_type: "floor_standing",
  is_open_frame: 1,
  tier_count: 3,
  tier_spacing_mm: 470,
  tier_depth_positions: "[2,2,2]",
  seismic_rating: "IEEE 693 Moderate",
  max_load_per_tier_kg: 1250,
  frame_material: "powder_coated_steel",
  frame_weight_kg: 178,
  review_status: "unreviewed",
};

/** Config fixture: perTierCapacity [10,10,10] (capacity 30), racksNeeded 4 —
 *  the J1 fixture shape (110 × 25 kg batteries). */
const config: RackConfigCandidate = {
  id: "rack-config-1",
  frameId: frame.id,
  frameName: frame.name,
  tierCount: 3,
  tierSpacingMm: 470,
  tierDepthPositions: [2, 2, 2],
  unitsAlongLength: 5,
  perTierCapacity: [10, 10, 10],
  rackCapacity: 30,
  racksNeeded: 4,
  totalCapacity: 120,
  unusedPositions: 10,
  perTierLoadKg: 250,
  totalWeightKg: 110 * 25 + 4 * 178,
  footprint: { rackWidthM: 2.44, rackDepthM: 0.86, totalAreaM2: 8.3936 },
  floorLoadingKgM2: 442.2,
  seismicRating: "IEEE 693 Moderate",
  reviewStatus: "unreviewed",
  scores: {
    footprint: 0.8,
    accessibility: 0.7,
    compliance: 1.0,
    seismic: 1.0,
    composite: 0.85,
  },
};

/** J1-shaped 4-position candidate (rack footprint 2.44 × 0.86 m). */
function makeCandidate(overrides?: Partial<LayoutCandidate>): LayoutCandidate {
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions: [
      { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
      { x: 4.5, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
      { x: 1.5, y: 3.5, z: 0, rackId: "rack-2", rackIndex: 2, rowIndex: 1 },
      { x: 4.5, y: 3.5, z: 0, rackId: "rack-3", rackIndex: 3, rowIndex: 1 },
    ],
    rackCount: 4,
    requestedCount: 4,
    batteriesPerRow: 2,
    scores: {
      spaceUtilization: 0.6,
      accessibility: 0.8,
      compliance: 1.0,
      composite: 0.78,
    },
    effectiveRackWidth: 2.44,
    effectiveRackDepth: 0.86,
    violations: [],
    isValid: true,
    ...overrides,
  };
}

const room = { length: 8, width: 6, height: 3 };
const batteryMm = { width: 210, height: 220, depth: 175 };

describe("rack-scene-bridge (EBATT-301 Sprint 2)", () => {
  it("should distribute 110 batteries across 4 racks as [28,28,27,27] with bottom-up tier fill capped per tier", () => {
    const perRack = distributeRackBatteries(110, 4, [10, 10, 10]);
    const sums = perRack.map((tiers) => tiers.reduce((a, b) => a + b, 0));
    expect(sums).toEqual([28, 28, 27, 27]);
    for (const tiers of perRack) {
      // Every tier respects its capacity.
      for (const seated of tiers) expect(seated).toBeLessThanOrEqual(10);
      // Bottom-up fill: no upper tier seats a battery unless every tier
      // below it is at capacity.
      for (let t = 1; t < tiers.length; t++) {
        if (tiers[t] > 0) expect(tiers[t - 1]).toBe(10);
      }
    }
    expect(perRack[0]).toEqual([10, 10, 8]);
    expect(perRack[3]).toEqual([10, 10, 7]);
  });

  it("should cap total seated at racksNeeded * rackCapacity in the overflow case", () => {
    const perRack = distributeRackBatteries(150, 4, [10, 10, 10]);
    const total = perRack.reduce(
      (sum, tiers) => sum + tiers.reduce((a, b) => a + b, 0),
      0,
    );
    expect(total).toBe(4 * 30);
    for (const tiers of perRack) expect(tiers).toEqual([10, 10, 10]);
  });

  it("should compute tier deck elevations as PLINTH_M + t * spacing", () => {
    const elevations = computeTierDeckElevations(3, 0.45);
    expect(elevations).toHaveLength(3);
    expect(elevations[0]).toBeCloseTo(0.1, 6);
    expect(elevations[1]).toBeCloseTo(0.55, 6);
    expect(elevations[2]).toBeCloseTo(1.0, 6);
  });

  it("should bridge the J1 candidate to 4 rack cabinets with consistent per-tier seating and config summary", () => {
    const scene = bridgeRackCandidateToScene(
      makeCandidate(),
      room,
      batteryMm,
      110,
      mockRoomAnalysis,
      config,
      frame,
    );
    expect(scene.cabinets).toHaveLength(4);
    let totalSeated = 0;
    for (const cabinet of scene.cabinets) {
      expect(cabinet.rack).toBeDefined();
      const tierSum = cabinet.rack!.perTierBatteryCounts.reduce(
        (a, b) => a + b,
        0,
      );
      expect(tierSum).toBe(cabinet.batteryCount);
      expect(cabinet.rack!.tierDeckElevationsM).toHaveLength(3);
      expect(cabinet.rack!.tierDepthPositions).toEqual([2, 2, 2]);
      expect(cabinet.rack!.reviewStatus).toBe("unreviewed");
      totalSeated += cabinet.batteryCount;
    }
    expect(totalSeated).toBe(110);
    expect(scene.rackConfig).toBeDefined();
    expect(scene.rackConfig!.frameId).toBe(config.frameId);
    // EBATT-302 Sprint 1: frame steel weight flows from the catalog row
    // (frame_weight_kg) onto the scene summary for the BOM frame line.
    expect(scene.rackConfig!.frameWeightKg).toBe(178);
    expect(scene.rackConfig!.frameName).toBe(config.frameName);
    expect(scene.rackConfig!.tierCount).toBe(3);
    expect(scene.rackConfig!.seismicRating).toBe("IEEE 693 Moderate");
    expect(scene.rackConfig!.floorLoadingKgM2).toBe(442.2);
    expect(scene.rackConfig!.reviewStatus).toBe("unreviewed");
    expect(scene.batteryOverflow).toBeUndefined();
  });

  it("should match bridgeCandidateToScene position/rotation/isCompliant/violations for the identical candidate (P3 differential)", () => {
    const violation = {
      type: "working_space" as const,
      standard: "IEEE-484" as const,
      placementIndex: 2,
      placementLabel: "rack-2",
      requiredClearance: 0.914,
      actualClearance: 0.5,
      direction: "north" as const,
      suggestion: "Increase clearance",
    };
    // Rotated variant: effective dims swapped vs the config footprint.
    const candidate = makeCandidate({
      effectiveRackWidth: 0.86,
      effectiveRackDepth: 2.44,
      violations: [violation],
      isValid: false,
    });
    const rackScene = bridgeRackCandidateToScene(
      candidate,
      room,
      batteryMm,
      110,
      mockRoomAnalysis,
      config,
      frame,
    );
    // Cabinet path sees the same operand: the rack footprint expressed in mm.
    const cabinetScene = bridgeCandidateToScene(
      candidate,
      room,
      {
        width: config.footprint.rackWidthM * 1000,
        height: frame.height_mm,
        depth: config.footprint.rackDepthM * 1000,
      },
      4,
      mockRoomAnalysis,
    );
    expect(rackScene.cabinets).toHaveLength(cabinetScene.cabinets.length);
    for (let i = 0; i < rackScene.cabinets.length; i++) {
      expect(rackScene.cabinets[i].position).toEqual(
        cabinetScene.cabinets[i].position,
      );
      expect(rackScene.cabinets[i].rotation).toBe(
        cabinetScene.cabinets[i].rotation,
      );
      expect(rackScene.cabinets[i].isCompliant).toBe(
        cabinetScene.cabinets[i].isCompliant,
      );
      expect(rackScene.cabinets[i].violations).toEqual(
        cabinetScene.cabinets[i].violations,
      );
    }
    // The rotated variant actually rotated (both paths agree on π/2).
    expect(rackScene.cabinets[0].rotation).toBe(Math.PI / 2);
  });

  it("should report batteryOverflow with maxPerCabinet === rackCapacity when count exceeds placed capacity", () => {
    const scene = bridgeRackCandidateToScene(
      makeCandidate(),
      room,
      batteryMm,
      150,
      mockRoomAnalysis,
      config,
      frame,
    );
    expect(scene.batteryOverflow).toBeDefined();
    expect(scene.batteryOverflow!.maxPerCabinet).toBe(30);
    expect(scene.batteryOverflow!.requested).toBe(150);
    expect(scene.batteryOverflow!.placed).toBe(120);
    expect(scene.batteryOverflow!.shortfall).toBe(30);
  });

  it("should keep RACK_SCENE.UNIT_GAP_M in sync with the server engine's UNIT_GAP_MM", () => {
    // Keep-in-sync tripwire: mirrors RACK_ENGINE.UNIT_GAP_MM (10 mm) in
    // src/lib/calculations/server/engine-rack-config.ts L27 — that module is
    // `import "server-only"` and must never be imported here. If the engine
    // constant changes, update RACK_SCENE.UNIT_GAP_M and this pin together.
    expect(RACK_SCENE.UNIT_GAP_M).toBe(0.01);
  });
});
