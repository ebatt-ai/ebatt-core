// placement-overrides.test.ts — EBATT-309 Sprint 1 (T1–T5) + Sprint 2 (T10–T11) + EBATT-619 Sprint 4 (cases 3–5).
// T1 is the sprint's load-bearing parity pin. Fixture alignment preconditions
// (plan §3-T1, V8/V10/V11/V12): rotation pinned to 0, cabinetOverride dims =
// effective rack dims, rackIndex === array index, label = rackId on the
// direct validator call, same room dims on both arms.
import { describe, it, expect } from "vitest";
import { bridgeCandidateToScene, type SceneData } from "../spatial-bridge";
import type { CabinetTemplate } from "../cabinet-templates";
import type { LayoutCandidate } from "../../spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";
import { validateClearances, type ClearanceViolation } from "../../spatial/clearance-validator";
import type { BatteryPlacement } from "../../spatial/schemas";
import {
  EMPTY_OVERRIDES,
  applyOverridesToScene,
  footprintOf,
  renderPositionToOverride,
  sceneToValidationInput,
  snapAndClampRenderPosition,
} from "../placement-overrides";
import { bridgeDcCandidateToScene } from "../dc-scene-bridge";
import {
  candidate, DC_REC, ROOM as GOLDEN_ROOM, ROOM_ANALYSIS as GOLDEN_ROOM_ANALYSIS,
} from "./fixtures/scene-golden-inputs";

const mockRoomAnalysis: RoomAnalysis = {
  aspectRatio: 1.25, totalArea: 20, usableArea: 16.65,
  recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

const room = { length: 5, width: 4, height: 3 };
const SYSTEM_VOLTAGE = 48;

/** mm dims with width/1000 === effectiveRackWidth ⇒ isRotated false (V12):
 *  rotation pinned to 0 so T1 tests the un-turned mapping; T5 owns rotation. */
const battery = { width: 600, height: 213, depth: 400 };

/** Pins the scene's processed cabinet dims (0.6 × 0.4 m) to the candidate's
 *  effective rack dims (V11). height 2000 → 2.0 m, deliberately ≠ the direct
 *  arm's 2.5 m: parity passing anyway evidences that untiered per-placement
 *  violations never read height (spec §2.1, plan V7). */
const cabinetOverride: CabinetTemplate = {
  name: "Parity 600x400", type: "floor_standing",
  width: 600, height: 2000, depth: 400, wall_thickness: 3,
};

// rack-1 wall-tight at (0.2, 0.3): south 0.3 / west 0.2 both violate the
// 0.610 m maintenance floor AND are distinct — a 0.2/0.2 tie could re-order
// under the render round-trip's float epsilon (plan F-B class), avoided by
// construction. rack-2 mid-room: compliant on all four walls, no x/y
// footprint overlap with rack-1 ⇒ no inter-rack checks fire.
const positions = [
  { x: 0.2, y: 0.3, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
  { x: 2.5, y: 2.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 1 },
];

/** Mirrors the optimizer's own validator call (layout-optimizer.ts L127–141):
 *  label = rackId, effective rack dims, same room dims + voltage. */
function computeCandidateViolations(): ClearanceViolation[] {
  const placements: BatteryPlacement[] = positions.map((p) => ({
    x: p.x, y: p.y, width: 0.6, depth: 0.4, height: 2.5, label: p.rackId,
  }));
  return validateClearances({
    room: { ...room, doors: [], obstacles: [] }, placements, systemVoltage: SYSTEM_VOLTAGE,
  }).violations;
}

function makeCandidate(): LayoutCandidate {
  return {
    id: "layout-1", arrangement: "LINEAR", positions,
    rackCount: 2, requestedCount: 2, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 0.5, composite: 0.62 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.4,
    violations: computeCandidateViolations(),
    isValid: false,
  };
}

function makeBaselineScene(): SceneData {
  return bridgeCandidateToScene(makeCandidate(), room, battery, 2, mockRoomAnalysis, cabinetOverride);
}

describe("placement-overrides", () => {
  it("T1 parity: client validation of an un-dragged bridged scene deep-equals candidate.violations", () => {
    const candidate = makeCandidate();
    // Preconditions — the parity compare must not be vacuous: a mixed set,
    // some violations present AND at least one placement fully compliant.
    expect(candidate.violations.length).toBeGreaterThan(0);
    const violating = new Set(candidate.violations.map((v) => v.placementIndex));
    expect(violating.size).toBeLessThan(positions.length);

    const scene = bridgeCandidateToScene(candidate, room, battery, 2, mockRoomAnalysis, cabinetOverride);
    const clientResult = validateClearances(sceneToValidationInput(scene, SYSTEM_VOLTAGE));
    expect(clientResult.violations).toEqual(candidate.violations);
  });

  it("T2 identity: EMPTY_OVERRIDES returns the scene by reference", () => {
    const scene = makeBaselineScene();
    expect(applyOverridesToScene(scene, EMPTY_OVERRIDES, SYSTEM_VOLTAGE)).toBe(scene);
  });

  it("T2 identity: overrides matching no live rackId return the scene by reference", () => {
    const scene = makeBaselineScene();
    expect(applyOverridesToScene(scene, { "no-such-rack": { x: 1, y: 1 } }, SYSTEM_VOLTAGE)).toBe(scene);
  });

  it("T3 move + flip + restore: wall-adjacent override flips compliance; restoring the original position restores the baseline verdict", () => {
    const scene = makeBaselineScene();
    const baselineRack2 = scene.cabinets[1];
    expect(baselineRack2.isCompliant).toBe(true); // precondition: starts compliant

    const moved = applyOverridesToScene(scene, { "rack-2": { x: 0.05, y: 0.05 } }, SYSTEM_VOLTAGE);
    expect(moved.cabinets[1].isCompliant).toBe(false);
    expect(moved.cabinets[1].violations.some(
      (v) => v.type === "working_space" || v.type === "maintenance_access",
    )).toBe(true);

    const restored = applyOverridesToScene(scene, { "rack-2": { x: 2.8, y: 2.2 } }, SYSTEM_VOLTAGE);
    expect(restored.cabinets[1].violations).toEqual(baselineRack2.violations);
    expect(restored.cabinets[1].isCompliant).toBe(baselineRack2.isCompliant);
  });

  it("T4 prune: dead rackId entries are ignored while live ones apply", () => {
    const scene = makeBaselineScene();
    const result = applyOverridesToScene(
      scene, { "rack-1": { x: 1.0, y: 1.5 }, "ghost-rack": { x: 9, y: 9 } }, SYSTEM_VOLTAGE,
    );
    expect(result).not.toBe(scene); // a live match ⇒ NOT the T2 identity path
    // Live override applied: stored (1.0, 1.5) → render (−1.5, ·, −0.5).
    expect(result.cabinets[0].position.x).toBe(-1.5);
    expect(result.cabinets[0].position.z).toBe(-0.5);
    expect(result.cabinets).toHaveLength(2); // dead entry adds nothing
    // The un-overridden cabinet re-validates to the same verdict, deep-equal.
    expect(result.cabinets[1]).toEqual(scene.cabinets[1]);
  });

  it("T5 rotation: a quarter-turned cabinet swaps width/depth in the validation placement", () => {
    const donor = makeBaselineScene().cabinets[0];
    const rotated: SceneData = {
      room, cabinets: [{ ...donor, rotation: Math.PI / 2 }],
      roomAnalysis: mockRoomAnalysis, bestCandidateId: "rotated-solo",
    };
    const input = sceneToValidationInput(rotated, SYSTEM_VOLTAGE);
    expect(input.placements).toHaveLength(1);
    expect(input.placements[0].width).toBe(donor.data.cabinet.depth);
    expect(input.placements[0].depth).toBe(donor.data.cabinet.width);
  });

  it("T5 rotation: rotation 0 maps width/depth unswapped", () => {
    const scene = makeBaselineScene();
    const donor = scene.cabinets[0];
    expect(donor.rotation).toBe(0); // fixture precondition (V12: rotation pinned)
    const input = sceneToValidationInput(scene, SYSTEM_VOLTAGE);
    expect(input.placements[0].width).toBe(donor.data.cabinet.width);
    expect(input.placements[0].depth).toBe(donor.data.cabinet.depth);
    expect(input.placements[0].height).toBe(donor.data.cabinet.height);
    expect(input.placements[0].label).toBe(donor.rackId);
  });
});

// Sprint 2 (T10–T11): drag geometry. Room 5×4 with footprint 0.6×0.4 ⇒
// halfL 2.5, halfW 2.0, halfFw 0.3, halfFd 0.2; flush x = ±2.2, z = ±1.8.
// All snap outputs asserted via toBeCloseTo(…, 10): grid products like
// 41 * 0.05 = 2.0500000000000003 are expected float behavior.
describe("placement-overrides drag geometry", () => {
  const footprint = { width: 0.6, depth: 0.4 };

  it("T10a snap: grid rounding mid-room, capture cannot interfere", () => {
    const out = snapAndClampRenderPosition({ x: 1.024, z: 1.026 }, footprint, room);
    expect(out.x).toBeCloseTo(1.0, 10);
    expect(out.z).toBeCloseTo(1.05, 10);
  });

  it("T10b snap: wall capture engages at exactly ≤0.15 m edge distance on all four walls", () => {
    // Post-grid float drift shrinks each edge distance (e.g. 2.5 − 2.3500000000000005
    // = 0.14999…), keeping the boundary inside the <= window (plan §4 Phase 5).
    const west = snapAndClampRenderPosition({ x: -2.05, z: 0 }, footprint, room);
    expect(west.x).toBeCloseTo(-2.2, 10);
    expect(west.z).toBeCloseTo(0, 10);

    const east = snapAndClampRenderPosition({ x: 2.05, z: 0 }, footprint, room);
    expect(east.x).toBeCloseTo(2.2, 10);

    const south = snapAndClampRenderPosition({ x: 0, z: -1.65 }, footprint, room);
    expect(south.z).toBeCloseTo(-1.8, 10);
    expect(south.x).toBeCloseTo(0, 10);

    const north = snapAndClampRenderPosition({ x: 0, z: 1.65 }, footprint, room);
    expect(north.z).toBeCloseTo(1.8, 10);
  });

  it("T10c snap: no capture past the window; far-out proposals clamp flush", () => {
    // Edge distance 0.20 (> 0.15): stays put, no capture.
    const inside = snapAndClampRenderPosition({ x: -2.0, z: 0 }, footprint, room);
    expect(inside.x).toBeCloseTo(-2.0, 10);

    const clampedHigh = snapAndClampRenderPosition({ x: 10, z: 10 }, footprint, room);
    expect(clampedHigh.x).toBeCloseTo(2.2, 10);
    expect(clampedHigh.z).toBeCloseTo(1.8, 10);

    const clampedLow = snapAndClampRenderPosition({ x: -10, z: -10 }, footprint, room);
    expect(clampedLow.x).toBeCloseTo(-2.2, 10);
    expect(clampedLow.z).toBeCloseTo(-1.8, 10);
  });

  it("T11a commit: renderPositionToOverride is the bridge inverse on the T4 fixture", () => {
    // Same numbers T4 pins through applyOverridesToScene's inverse:
    // candidate (1.0, 1.5) ↔ render (−1.5, −0.5). Both sums are float-exact.
    expect(renderPositionToOverride({ x: -1.5, z: -0.5 }, room)).toEqual({ x: 1.0, y: 1.5 });
  });

  it("T11b footprint: rotation 0 keeps dims; quarter turn swaps width/depth", () => {
    const donor = makeBaselineScene().cabinets[0];
    expect(footprintOf(donor)).toEqual({ width: 0.6, depth: 0.4 });
    expect(footprintOf({ ...donor, rotation: Math.PI / 2 })).toEqual({ width: 0.4, depth: 0.6 });
  });
});

describe("placement-overrides across the frame change (EBATT-619)", () => {
  const near = (actual: number, expected: number): void => expect(actual).toBeCloseTo(expected, 9);

  it("should keep a pre-EBATT-619 persisted override where it was dropped and validate un-dragged units at their corners (case 3, D3)", () => {
    // Before the fix rack-2 was drawn at its corner-as-centre: (2.5, 2.0) − half room = (0, 0).
    const stored = renderPositionToOverride({ x: 0, z: 0 }, room);
    expect(stored).toEqual({ x: 2.5, y: 2.0 });
    const s = applyOverridesToScene(makeBaselineScene(), { "rack-2": stored }, SYSTEM_VOLTAGE);
    near(s.cabinets[1].position.x, 0);
    near(s.cabinets[1].position.z, 0);
    const [p1, p2] = sceneToValidationInput(s, SYSTEM_VOLTAGE).placements;
    near(p2.x, 2.2);
    near(p2.y, 1.8);
    near(p2.width, 0.6);
    near(p2.depth, 0.4);
    // Un-dragged rack-1 is drawn at its new centre and still validates at its optimizer corner.
    near(s.cabinets[0].position.x, -2.0);
    near(s.cabinets[0].position.z, -1.5);
    near(p1.x, 0.2);
    near(p1.y, 0.3);
  });

  it("should validate a unit snapped flush to the west wall at corner x 0 and flag it non-compliant (case 4)", () => {
    const fp = footprintOf(makeBaselineScene().cabinets[1]);
    const snapped = snapAndClampRenderPosition({ x: -2.5 + 0.3 + 0.1, z: 0 }, fp, room);
    expect(snapped.x).toBeCloseTo(-2.2, 10);
    const s = applyOverridesToScene(
      makeBaselineScene(), { "rack-2": renderPositionToOverride(snapped, room) }, SYSTEM_VOLTAGE,
    );
    near(sceneToValidationInput(s, SYSTEM_VOLTAGE).placements[1].x, 0); // 0.3 before EBATT-619
    const west = s.cabinets[1].violations.some(
      (v) => v.direction === "west" && (v.type === "working_space" || v.type === "maintenance_access"),
    );
    expect(west).toBe(true);
    expect(s.cabinets[1].isCompliant).toBe(false);
  });

  it("should validate a dragged smaller-than-slot DC battery at its drawn 1.2 m width, not the 1.8 m slot (case 5)", () => {
    const dc = bridgeDcCandidateToScene(candidate("golden-dc", 2, 1.8, 0.6), GOLDEN_ROOM, DC_REC, GOLDEN_ROOM_ANALYSIS);
    const i = dc.cabinets.findIndex((u) => u.rackId === "rack-1");
    const unit = dc.cabinets[i];
    expect(unit.kind === "dcEnclosure" && unit.role).toBe("battery");
    near(footprintOf(unit).width, 1.2);
    near(footprintOf(unit).depth, 0.6);
    const s = applyOverridesToScene(dc, { "rack-1": { x: 4.0, y: 2.0 } }, SYSTEM_VOLTAGE);
    near(s.cabinets[i].position.x, 0);
    near(s.cabinets[i].position.z, -1.0);
    const p = sceneToValidationInput(s, SYSTEM_VOLTAGE).placements[i];
    near(p.width, 1.2);
    near(p.depth, 0.6);
    near(p.x, 3.4);
    near(p.y, 1.7);
  });
});
