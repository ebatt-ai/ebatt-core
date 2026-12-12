// scene-frame.test.ts — EBATT-619 Sprint 1 (#1505): the shared optimizer-corner ↔ scene-centre
// mapping (cases 1-4), and the cabinet bridge turning a unit only when the optimizer turned it
// (D2, cases 5-8).
import { describe, it, expect } from "vitest";
import {
  optimizerCornerToSceneCentre,
  sceneCentreToOptimizerCorner,
  validatedSlotOf,
  type PlacedFootprint,
} from "../scene-frame";
import { bridgeCandidateToScene, type SceneData } from "../spatial-bridge";
import { footprintOf } from "../placement-overrides";
import type { CabinetTemplate } from "../cabinet-templates";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";
import { regenerateProfileWithCabinet, validateProfileAgainstRoom } from "@/lib/mechanical/room-handshake";
import { GOLDEN_BATTERY_MM, GOLDEN_CABINET } from "./fixtures/scene-golden-inputs";

const ROOM = { length: 5, width: 4, height: 3 };
const ROOM_ANALYSIS: RoomAnalysis = {
  aspectRatio: 1.25, totalArea: 20, usableArea: 16.65,
  recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};
const CABINET_600x800: CabinetTemplate = {
  name: "EBATT-619 600x800", type: "floor_standing",
  width: 600, height: 2000, depth: 800, wall_thickness: 3,
};
const BLOCK_MM = { width: 137, height: 213, depth: 228 };

function cand(effW: number, effD: number): LayoutCandidate {
  return {
    id: "layout-1", arrangement: "LINEAR",
    positions: [
      { x: 0.914, y: 0.914, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
      { x: 2.5, y: 0.914, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
    ],
    rackCount: 2, requestedCount: 2, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 1, composite: 0.8 },
    effectiveRackWidth: effW, effectiveRackDepth: effD, violations: [], isValid: true,
  };
}

function expectFootprint(scene: SceneData, slot: PlacedFootprint, digits = 9): void {
  expect(scene.cabinets.length).toBeGreaterThan(0);
  for (const unit of scene.cabinets) {
    const fp = footprintOf(unit);
    expect(fp.width).toBeCloseTo(slot.width, digits);
    expect(fp.depth).toBeCloseTo(slot.depth, digits);
  }
}

describe("scene-frame — optimizer corner ↔ scene centre (EBATT-619 Sprint 1)", () => {
  it("should place the #1505 worked example's faces at the validated 914 mm", () => {
    const c = optimizerCornerToSceneCentre({ x: 0.914, y: 0.914 }, { width: 0.6, depth: 0.45 }, ROOM);
    expect(c.x).toBeCloseTo(-1.286, 9);
    expect(c.z).toBeCloseTo(-0.861, 9);
    // Drawn west / plan-north faces: centre − half footprint + half room.
    expect(c.x - 0.3 + 2.5).toBeCloseTo(0.914, 9);
    expect(c.z - 0.225 + 2).toBeCloseTo(0.914, 9);
    // The pre-#1505 mapping (corner − half room, drawn as the centre) put the faces at 0.614 / 0.689.
    expect(0.914 - 2.5 - 0.3 + 2.5).toBeCloseTo(0.614, 9);
    expect(0.914 - 2 - 0.225 + 2).toBeCloseTo(0.689, 9);
  });

  it("should centre a quarter-turned footprint", () => {
    const c = optimizerCornerToSceneCentre({ x: 0.914, y: 0.914 }, { width: 0.45, depth: 0.6 }, ROOM);
    expect(c.x).toBeCloseTo(-1.361, 9);
    expect(c.z).toBeCloseTo(-0.786, 9);
  });

  it("should round-trip corner → centre → corner and centre → corner → centre within 1e-9 m", () => {
    const footprints: PlacedFootprint[] = [
      { width: 0.6, depth: 0.45 }, { width: 0.45, depth: 0.6 }, { width: 2.44, depth: 0.86 },
    ];
    const rooms = [{ length: 5, width: 4 }, { length: 8, width: 6 }, { length: 12, width: 8 }];
    for (const x of [0, 0.2, 0.914, 2.37]) {
      for (const y of [0, 0.3, 1.5]) {
        for (const fp of footprints) {
          for (const room of rooms) {
            const corner = sceneCentreToOptimizerCorner(optimizerCornerToSceneCentre({ x, y }, fp, room), fp, room);
            expect(Math.abs(corner.x - x)).toBeLessThan(1e-9);
            expect(Math.abs(corner.y - y)).toBeLessThan(1e-9);
            // Treat the same pair as a scene centre for the inverse direction.
            const centre = optimizerCornerToSceneCentre(sceneCentreToOptimizerCorner({ x, z: y }, fp, room), fp, room);
            expect(Math.abs(centre.x - x)).toBeLessThan(1e-9);
            expect(Math.abs(centre.z - y)).toBeLessThan(1e-9);
          }
        }
      }
    }
  });

  it("should take the validated slot from the candidate's effective rack dims", () => {
    expect(validatedSlotOf({ effectiveRackWidth: 1.0, effectiveRackDepth: 0.6 })).toEqual({ width: 1.0, depth: 0.6 });
  });
});

describe("spatial-bridge rotation operand — the placed width (EBATT-619 D2)", () => {
  it("should not turn a cabinet the optimizer placed unturned", () => {
    const scene = bridgeCandidateToScene(cand(0.6, 0.8), ROOM, BLOCK_MM, 4, ROOM_ANALYSIS, CABINET_600x800);
    for (const unit of scene.cabinets) expect(unit.rotation).toBe(0);
    expectFootprint(scene, { width: 0.6, depth: 0.8 });
  });

  it("should turn a cabinet the optimizer turned", () => {
    const scene = bridgeCandidateToScene(cand(0.8, 0.6), ROOM, BLOCK_MM, 4, ROOM_ANALYSIS, CABINET_600x800);
    for (const unit of scene.cabinets) expect(unit.rotation).toBeCloseTo(Math.PI / 2, 12);
    expectFootprint(scene, { width: 0.8, depth: 0.6 });
  });

  it("should keep the no-override rotation heuristic", () => {
    const slotBattery = { width: 600, height: 213, depth: 800 };
    const unturned = bridgeCandidateToScene(cand(0.6, 0.8), ROOM, slotBattery, 2, ROOM_ANALYSIS);
    for (const unit of unturned.cabinets) expect(unit.rotation).toBe(0);
    const turned = bridgeCandidateToScene(cand(0.6, 0.8), ROOM, BLOCK_MM, 4, ROOM_ANALYSIS);
    for (const unit of turned.cabinets) expect(unit.rotation).toBeCloseTo(Math.PI / 2, 12);
  });

  it("should draw every mechanical-handshake cabinet on the validated slot's width and depth", () => {
    const profile = regenerateProfileWithCabinet("optimal", GOLDEN_CABINET, GOLDEN_BATTERY_MM, 40);
    validateProfileAgainstRoom(profile, {
      battery: GOLDEN_BATTERY_MM, room: { length: 12, width: 8, height: 3 },
      totalBatteryCount: 40, systemVoltage: 48,
    });
    expect(profile.sceneData).not.toBeNull();
    expect(profile.roomLayoutCandidate).not.toBeNull();
    expectFootprint(profile.sceneData!, validatedSlotOf(profile.roomLayoutCandidate!));
  });
});
