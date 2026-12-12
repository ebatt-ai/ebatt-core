// wall-mount-scene.test.ts — EBATT-614 Sprint 3 (tests 3.1–3.8): the equipment bridge draws the wall cabinet on its
// true footprint (rear face on the wall), sceneToValidationInput inverts that exactly, and drag-to-edit re-validates
// the wall cabinet by the wall-unit rules. Battery and floor-profile scenes keep today's mapping and verdicts.
import { describe, it, expect } from "vitest";
import { ROWS, P, WALL_SLOTS, G1_SLOTS, makeElevation } from "@/components/3d/__tests__/equipment-rack-fixtures";
import { bridgeEquipmentElevationToScene, equipmentSlotM } from "../equipment-scene-bridge";
import { bridgeCandidateToScene, type SceneData } from "../spatial-bridge";
import { checkSceneInvariants, unitFootprint } from "../scene-invariants";
import {
  applyOverridesToScene, footprintOf, renderPositionToOverride, sceneToValidationInput,
  snapAndClampRenderPosition, wallUnitOf,
} from "../placement-overrides";
import { optimizeWallMountLayout } from "../../spatial/wall-mount-layout";
import { validateClearances } from "../../spatial/clearance-validator";
import type { LayoutCandidate } from "../../spatial/types";
import type { CabinetTemplate } from "../cabinet-templates";
import type { RoomAnalysis } from "../../../../generated/types";

const ROOM = { length: 5, width: 4, height: 3 };
const VOLTS = 48;
const ANALYSIS: RoomAnalysis = {
  aspectRatio: 1.25, totalArea: 20, usableArea: 16, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

const slot = equipmentSlotM(P("wall-12u-600"));
const result = optimizeWallMountLayout({
  room: { ...ROOM, doors: [], obstacles: [] }, batteryWidth: slot.widthM, batteryDepth: slot.depthM,
  batteryHeight: slot.heightM, batteryCount: 1, systemVoltage: VOLTS,
});
// Selected by orientation, not by score order, so the tests do not depend on candidate ranking.
const flat = result.candidates.find((c) => c.effectiveRackWidth === 0.6);
const turned = result.candidates.find((c) => c.effectiveRackWidth === 0.45);

function wallScene(c: LayoutCandidate | undefined): SceneData {
  if (!c) throw new Error("wall-mount candidate missing");
  return bridgeEquipmentElevationToScene(
    c, ROOM, makeElevation("wall-12u-600", WALL_SLOTS, 10), P("wall-12u-600"), ROWS, ANALYSIS,
  );
}

/** The hand-built candidate of equipment-rack-fixtures.ts equipmentUnit: (1, 1), 0.6 × 0.45. */
const FLOOR_CANDIDATE: LayoutCandidate = {
  id: "layout-eq-1", arrangement: "LINEAR",
  positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
};
const floorScene = (): SceneData => bridgeEquipmentElevationToScene(
  FLOOR_CANDIDATE, { length: 8, width: 6, height: 3 }, makeElevation("floor-24u-600", G1_SLOTS, 20),
  P("floor-24u-600"), ROWS, ANALYSIS,
);

/** A local copy of placement-overrides.test.ts's battery-cabinet fixture (not exported there). */
const CABINET: CabinetTemplate = {
  name: "Parity 600x400", type: "floor_standing", width: 600, height: 2000, depth: 400, wall_thickness: 3,
};
const cabinetScene = (): SceneData => bridgeCandidateToScene({
  id: "layout-1", arrangement: "LINEAR",
  positions: [
    { x: 0.2, y: 0.3, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 2.5, y: 2.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 1 },
  ],
  rackCount: 2, requestedCount: 2, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 0.5, composite: 0.62 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.4, violations: [], isValid: false,
}, ROOM, { width: 600, height: 213, depth: 400 }, 2, ANALYSIS, CABINET);

describe("EBATT-614 wall cabinet scene frame and drag re-validation", () => {
  it("should find both wall-mount orientations when the slot is not square", () => {
    expect(flat).toBeDefined();
    expect(turned).toBeDefined();
  });

  it("3.1 should hang the non-turned cabinet rear-flush on the plan N wall when bridged", () => {
    const scene = wallScene(flat);
    const [unit] = scene.cabinets;
    expect(unit.rotation).toBe(0);
    const [, x1, z0] = unitFootprint(unit);
    expect(z0).toBeCloseTo(-2.0, 3);
    expect(x1).toBeCloseTo(2.4, 3);
    expect(checkSceneInvariants(scene, { count: 1 })).toEqual([]);
  });

  it("3.2 should hang the quarter-turned cabinet rear-flush on the plan W wall when bridged", () => {
    const scene = wallScene(turned);
    const [unit] = scene.cabinets;
    expect(unit.rotation).toBeCloseTo(Math.PI / 2, 9);
    const [x0, , , z1] = unitFootprint(unit);
    expect(x0).toBeCloseTo(-2.5, 3);
    expect(z1).toBeCloseTo(2.0 - 0.1, 3);
    expect(checkSceneInvariants(scene, { count: 1 })).toEqual([]);
  });

  it("3.3 should centre a floor-standing cabinet on its validated slot (#1505)", () => {
    const [unit] = floorScene().cabinets;
    expect(unit.position.x).toBeCloseTo(-2.7, 9);
    expect(unit.position.z).toBeCloseTo(-1.775, 9);
    expect(unit.position.y).toBe(0);
  });

  it("3.4 should round-trip the optimizer's corner and footprint when either orientation is bridged", () => {
    for (const c of [flat, turned]) {
      if (!c) throw new Error("wall-mount candidate missing");
      const [p] = sceneToValidationInput(wallScene(c), VOLTS).placements;
      expect(p.x).toBeCloseTo(c.positions[0].x, 3);
      expect(p.y).toBeCloseTo(c.positions[0].y, 3);
      expect(p.width).toBeCloseTo(c.effectiveRackWidth, 3);
      expect(p.depth).toBeCloseTo(c.effectiveRackDepth, 3);
    }
    const [p] = sceneToValidationInput(wallScene(flat), VOLTS).placements;
    expect(p.width).toBeCloseTo(0.6, 3);
    expect(p.depth).toBeCloseTo(0.45, 3);
  });

  it("3.5 should stay compliant with no maintenance or aisle rule when dragged along the wall", () => {
    const scene = wallScene(flat);
    const [unit] = scene.cabinets;
    const target = { x: unit.position.x - 0.5, z: unit.position.z };
    const moved = applyOverridesToScene(scene, { "rack-1": renderPositionToOverride(target, ROOM) }, VOLTS);
    const [m] = moved.cabinets;
    expect(m.violations.some((v) => v.type === "maintenance_access" || v.type === "aisle_width")).toBe(false);
    expect(m.violations).toEqual([]);
    expect(m.isCompliant).toBe(true);
    expect(wallUnitOf(moved)).toEqual({ index: 0, front: "north" });
  });

  it("3.6 should flag exactly one side clearance when dragged 0.05 m from the side wall", () => {
    const moved = applyOverridesToScene(wallScene(flat), { "rack-1": { x: 5 - 0.05 - 0.3, y: 0.225 } }, VOLTS);
    const [m] = moved.cabinets;
    expect(m.violations).toHaveLength(1);
    expect(m.violations[0]).toMatchObject({ type: "side_clearance", standard: "design-judgement", direction: "east" });
    expect(m.violations[0].actualClearance).toBeCloseTo(0.05, 3);
    expect(m.isCompliant).toBe(false);
  });

  it("3.7 should keep today's per-cabinet verdicts when the scene has no wall unit", () => {
    expect(wallUnitOf(floorScene())).toBeNull();
    const scene = cabinetScene();
    expect(wallUnitOf(scene)).toBeNull();
    const out = applyOverridesToScene(scene, { "rack-2": { x: 3.0, y: 2.0 } }, VOLTS);
    const all = validateClearances(sceneToValidationInput(out, VOLTS)).violations;
    out.cabinets.forEach((c, i) => {
      const own = all.filter((v) => v.placementIndex === i);
      expect(c.violations).toEqual(own);
      expect(c.isCompliant).toBe(own.length === 0);
    });
  });

  it("3.8 should land flush on the wall when the wall snap captures the cabinet", () => {
    const scene = wallScene(flat);
    const [unit] = scene.cabinets;
    const snapped = snapAndClampRenderPosition({ x: 0, z: -2 + 0.225 + 0.1 }, footprintOf(unit), ROOM);
    expect(snapped.z).toBeCloseTo(-2 + 0.225, 9);
    const moved = applyOverridesToScene(scene, { "rack-1": renderPositionToOverride(snapped, ROOM) }, VOLTS);
    expect(sceneToValidationInput(moved, VOLTS).placements[0].y).toBeCloseTo(0, 3);
  });
});
