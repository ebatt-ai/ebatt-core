// enclosed-client-rule.test.ts — EBATT-632 Sprint 1 (spec §5 S1 tests 1–7).
// The studio's side of the enclosed cabinet rule (ADR-043): the C3 flag the bridge sets from the response evidence
// (D1, `scores.wallAdjacency`), drag re-validation under the rule the server applied (R1), and the opt-in
// declaration on the optimize body (C1). Engines run in-process on bodies parsed with the route's own schema and
// dispatched as the route dispatches them (route.ts: enclosures ⇒ enclosure layout, firstUnit wall ⇒ wall mount).
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  buildOptimizeBody,
  chargerInclusiveCount,
  type OptimizeBodyInput,
} from "@/app/room-layout-3d/sector-wiring";
import { optimizationInputSchema } from "@/lib/spatial/schemas";
import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { optimizeEnclosureLayout } from "@/lib/spatial/enclosure-layout";
import { optimizeWallMountLayout } from "@/lib/spatial/wall-mount-layout";
import { validateWithEnclosedUnits } from "@/lib/spatial/enclosed-rules";
import { validateWithWallUnit } from "@/lib/spatial/wall-mount-rules";
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { CabinetTemplate } from "../cabinet-templates";
import { bridgeCandidateToScene, placedEnclosed, type SceneData } from "../spatial-bridge";
import {
  applyOverridesToScene, enclosedUnitsOf, sceneToValidationInput, wallUnitOf,
} from "../placement-overrides";
import type { RoomAnalysis } from "../../../../generated/types";

const CAB: OptimizeBodyInput = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.137, batteryDepth: 0.228, batteryHeight: 0.213,
  batteryCount: chargerInclusiveCount(8, true), systemVoltage: 16, sectorPreset: "balanced",
};
const RACK: OptimizeBodyInput = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 0.6, batteryDepth: 0.8, batteryHeight: 2.0,
  batteryCount: 4, systemVoltage: 48, sectorPreset: "industrial", unitWeightKg: 420,
};
const DC: OptimizeBodyInput = {
  room: { length: 8, width: 6, height: 3 },
  batteryWidth: 1.8, batteryDepth: 0.8, batteryHeight: 2.0,
  batteryCount: 2, systemVoltage: 48, sectorPreset: "telecom",
};
// Pre-change pins: sha256(JSON.stringify(buildOptimizeBody(x))) computed on the UNMODIFIED
// sector-wiring.ts (origin/main 0a067e0f), committed before the opt-in edit (plan Phase 1.0, F3).
const PIN_CAB = "1fce3d64a5afb75b03d761c5c20db49c42e94fc92fa24b5f3598480f89cc1226";
const PIN_RACK = "71d986a6947d29ee480b299f4341847f40c50a9bc1c052c86e483af0a119bf68";
const PIN_DC = "5da2cdfe05f4c4445a9e61ca9ee46ee3d7561e333fc5e62765337a6c720b8f52";
const sha = (x: unknown): string => createHash("sha256").update(JSON.stringify(x)).digest("hex");

const DECL = { kind: "enclosed" } as const;
const V = 48;
/** The route's dispatch (route.ts), on a body parsed by the route's schema. */
function optimize(body: unknown): LayoutOptimizationResult {
  const data = optimizationInputSchema.parse(body);
  const { enclosures } = data;
  if (enclosures) return optimizeEnclosureLayout({ ...data, enclosures });
  return data.firstUnit?.mount === "wall" ? optimizeWallMountLayout(data) : optimizeLayout(data);
}
/** Candidates of a result, asserted non-empty so an "every candidate" check cannot pass vacuously. */
function candidatesOf(result: LayoutOptimizationResult): LayoutCandidate[] {
  expect(result.candidates.length).toBeGreaterThanOrEqual(1);
  return result.candidates;
}
/** A plain body: 0.6 × 0.6 × 1.2 m units, 48 V, "balanced". */
function plainBody(room: { length: number; width: number; height: number }, count: number, enclosed: boolean): unknown {
  return buildOptimizeBody({
    room, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 1.2,
    batteryCount: count, systemVoltage: V, sectorPreset: "balanced", enclosed,
  });
}
const ROOM_433 = { length: 4, width: 3, height: 3 };
const ROOM_863 = { length: 8, width: 6, height: 3 };
/** 600 × 1200 × 600 mm cabinet: the bridged footprint equals the 0.6 × 0.6 m the engine placed. */
const CABINET_600: CabinetTemplate = {
  name: "Enclosed 600x1200x600", type: "floor_standing", width: 600, height: 1200, depth: 600, wall_thickness: 3,
};
const BATTERY_MM = { width: 137, height: 213, depth: 228 };

/** Optimize a plain 3-unit body in `room` and bridge its best candidate with the 600 mm cabinet. */
function bridgeBest(
  room: { length: number; width: number; height: number }, enclosed: boolean,
): { candidate: LayoutCandidate; scene: SceneData } {
  const result = optimize(plainBody(room, 3, enclosed));
  const candidate = candidatesOf(result)[0];
  return { candidate, scene: bridgeCandidateToScene(candidate, room, BATTERY_MM, 3, result.roomAnalysis, CABINET_600) };
}
/** The scene with every C3 flag removed (an old, undeclared scene). */
function unflag(scene: SceneData): SceneData {
  return {
    ...scene,
    cabinets: scene.cabinets.map((c) => {
      const copy = { ...c };
      delete copy.enclosed;
      return copy;
    }),
  };
}

describe("EBATT-632 S1: the studio's side of the enclosed cabinet rule", () => {
  it("should flag a candidate as placed-enclosed iff the request declared batteryUnits, for all three engines", () => {
    // Plain body ⇒ optimizeLayout.
    expect(candidatesOf(optimize(plainBody(ROOM_433, 3, true))).every(placedEnclosed)).toBe(true);
    expect(candidatesOf(optimize(plainBody(ROOM_433, 3, false))).some(placedEnclosed)).toBe(false);
    // `enclosures` body ⇒ optimizeEnclosureLayout (cabinet 0.6 × 0.5 × 1.2, CUSTOM_600 × 3).
    const cabinet = buildOptimizeBody({
      room: ROOM_863, batteryWidth: 0.6, batteryDepth: 0.5, batteryHeight: 1.2,
      batteryCount: 1, systemVoltage: V, sectorPreset: "balanced",
    });
    const enclosures = { footprint: { width: 0.6, depth: 0.6, height: 1.2 }, count: 3 };
    expect(candidatesOf(optimize({ ...cabinet, enclosures, batteryUnits: DECL })).every(placedEnclosed)).toBe(true);
    expect(candidatesOf(optimize({ ...cabinet, enclosures })).some(placedEnclosed)).toBe(false);
    // `firstUnit` wall body ⇒ optimizeWallMountLayout; k = batteryCount − 1 enclosed units.
    const wall = (count: number): unknown => ({
      ...buildOptimizeBody({
        room: ROOM_863, batteryWidth: 0.6, batteryDepth: 0.6, batteryHeight: 0.7,
        batteryCount: count, systemVoltage: V, sectorPreset: "balanced", enclosed: true,
      }),
      firstUnit: { mount: "wall" },
    });
    expect(candidatesOf(optimize(wall(3))).every(placedEnclosed)).toBe(true);
    expect(candidatesOf(optimize(wall(1))).some(placedEnclosed)).toBe(false); // k = 0: no enclosed unit
  });

  it("should mark every bridged unit enclosed for a declared candidate and none for an undeclared one", () => {
    const declared = bridgeBest(ROOM_433, true).scene;
    expect(declared.cabinets.length).toBeGreaterThanOrEqual(1);
    expect(declared.cabinets.every((c) => c.enclosed === true)).toBe(true);
    const undeclared = bridgeBest(ROOM_433, false).scene;
    expect(undeclared.cabinets.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(undeclared)).not.toContain('"enclosed"');
  });

  it("should list flagged units in scene order with north at rotation 0 and east at a quarter turn", () => {
    const flagged = bridgeBest(ROOM_433, true).scene;
    expect(flagged.cabinets.length).toBe(3);
    const plain = unflag(flagged);
    expect(enclosedUnitsOf(plain)).toEqual([]);
    const mixed: SceneData = {
      ...flagged,
      cabinets: [plain.cabinets[0], flagged.cabinets[1], { ...flagged.cabinets[2], rotation: Math.PI / 2 }],
    };
    expect(enclosedUnitsOf(mixed)).toEqual([{ index: 1, front: "north" }, { index: 2, front: "east" }]);
    expect(enclosedUnitsOf(flagged)).toEqual([0, 1, 2].map((index) => ({ index, front: "north" })));
  });

  it("should reproduce candidate.violations when re-validating an un-dragged declared scene (T1)", () => {
    const revalidate = (scene: SceneData): ClearanceViolation[] =>
      validateWithEnclosedUnits(sceneToValidationInput(scene, V), wallUnitOf(scene), enclosedUnitsOf(scene));
    // One row at y = 0.1 in a 1.2 m deep room: 1.2 − 0.7 = 0.5 m < 0.914 m of front clear depth.
    const tight = bridgeBest({ length: 4, width: 1.2, height: 3 }, true);
    expect(tight.candidate.violations.length).toBeGreaterThanOrEqual(1);
    expect(tight.candidate.violations.some((v) => v.type === "maintenance_access" || v.type === "aisle_width"))
      .toBe(false);
    expect(revalidate(tight.scene)).toEqual(tight.candidate.violations);
    const roomy = bridgeBest(ROOM_433, true);
    expect(roomy.candidate.violations).toEqual([]);
    expect(revalidate(roomy.scene)).toEqual([]);
  });

  it("should report a front working-space violation, never maintenance access, when a unit is dragged into an enclosed front band", () => {
    const { scene } = bridgeBest(ROOM_433, true);
    expect(scene.cabinets.length).toBe(3);
    const rack1 = sceneToValidationInput(scene, V).placements[0];
    const moved = scene.cabinets[2];
    // The moved unit's rear lands 0.5 m in front of rack-1's front plane, on rack-1's centre line.
    const overrides = {
      [moved.rackId]: {
        x: scene.cabinets[0].position.x + scene.room.length / 2,
        y: rack1.y + rack1.depth + 0.5 + moved.data.cabinet.depth / 2,
      },
    };
    const dragged = applyOverridesToScene(scene, overrides, V);
    expect(dragged.cabinets[0].violations.some(
      (v) => v.type === "working_space" && v.suggestion.includes("front working space"),
    )).toBe(true);
    const banned = (s: SceneData): boolean => s.cabinets.some((c) => c.violations.some(
      (v) => v.type === "maintenance_access" || v.type === "aisle_width",
    ));
    expect(banned(dragged)).toBe(false);
    // Control: the same drag on the unflagged scene runs today's open-rack rule.
    const control = applyOverridesToScene(unflag(scene), overrides, V);
    expect(control.cabinets.flatMap((c) => c.violations).filter((v) => v.type === "maintenance_access").length)
      .toBeGreaterThanOrEqual(1);
  });

  it("should leave an unflagged drag result identical to the pre-change wall-unit validation", () => {
    // The T4 fixture of placement-overrides.test.ts, copied.
    const room = { length: 5, width: 4, height: 3 };
    const positions = [
      { x: 0.2, y: 0.3, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
      { x: 2.5, y: 2.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 1 },
    ];
    const candidate: LayoutCandidate = {
      id: "layout-1", arrangement: "LINEAR", positions, rackCount: 2, requestedCount: 2, batteriesPerRow: 1,
      scores: { spaceUtilization: 0.6, accessibility: 0.8, compliance: 0.5, composite: 0.62 },
      effectiveRackWidth: 0.6, effectiveRackDepth: 0.4, violations: [], isValid: true,
    };
    const analysis: RoomAnalysis = {
      aspectRatio: 1.25, totalArea: 20, usableArea: 16.65, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
    };
    const override: CabinetTemplate = {
      name: "Parity 600x400", type: "floor_standing", width: 600, height: 2000, depth: 400, wall_thickness: 3,
    };
    const scene = bridgeCandidateToScene(candidate, room, { width: 600, height: 213, depth: 400 }, 2, analysis, override);
    expect(JSON.stringify(scene)).not.toContain('"enclosed"');
    // The T4 drag (mid-room, compliant) and a wall-tight drag (violating), so the compare is not vacuous.
    const drags = [{ x: 1.0, y: 1.5 }, { x: 0.35, y: 0.25 }];
    const counts = drags.map((drag) => {
      const result = applyOverridesToScene(scene, { "rack-1": drag }, V);
      const moved: SceneData = {
        ...scene,
        cabinets: scene.cabinets.map((c, i) => (i === 0
          ? { ...c, position: { x: drag.x - room.length / 2, y: c.position.y, z: drag.y - room.width / 2 } } : c)),
      };
      const expected = validateWithWallUnit(sceneToValidationInput(moved, V), wallUnitOf(moved)); // the pre-change call
      const at = (i: number): ClearanceViolation[] => expected.filter((v) => v.placementIndex === i);
      expect(result.cabinets).toEqual(moved.cabinets.map((c, i) => ({
        ...c, isCompliant: at(i).length === 0, violations: at(i),
      })));
      return expected.length;
    });
    expect(counts[0]).toBe(0);
    expect(counts[1]).toBeGreaterThanOrEqual(1);
  });

  it("should append batteryUnits as the last key only when enclosed is true, and keep undeclared bodies' bytes", () => {
    const body = buildOptimizeBody({ ...CAB, enclosed: true });
    expect(body.batteryUnits).toEqual(DECL);
    expect(Object.keys(body).at(-1)).toBe("batteryUnits");
    expect(optimizationInputSchema.safeParse(body).success).toBe(true);
    for (const enclosed of [undefined, false]) {
      expect(sha(buildOptimizeBody({ ...CAB, enclosed }))).toBe(PIN_CAB);
      expect(sha(buildOptimizeBody({ ...RACK, enclosed }))).toBe(PIN_RACK);
      expect(sha(buildOptimizeBody({ ...DC, enclosed }))).toBe(PIN_DC);
    }
    expect(sha(buildOptimizeBody(CAB))).toBe(PIN_CAB);
    expect(sha(buildOptimizeBody(RACK))).toBe(PIN_RACK);
    expect(sha(buildOptimizeBody(DC))).toBe(PIN_DC);
  });
});
