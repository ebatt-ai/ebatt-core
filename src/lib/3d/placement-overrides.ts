/**
 * Placement overrides — EBATT-309 (Design Studio V2 P3, P03).
 *
 * Pure, client-safe placement lib for drag-to-edit: the scene→validator
 * adapter (`sceneToValidationInput`), override application
 * (`applyOverridesToScene`), and drag geometry — snap/clamp
 * (`snapAndClampRenderPosition`), commit conversion
 * (`renderPositionToOverride`), rotation-aware footprint (`footprintOf`).
 * No D1, no KV, no R3F — importable from both client components and tests.
 * Sprints 1–2 of 6.
 * EBATT-614: wall-mounted equipment cabinets are re-validated by the wall-unit
 * rules (`wall-mount-rules.ts`).
 * EBATT-619: every unit is re-validated at its drawn footprint (scene-frame.ts).
 * EBATT-632: units flagged enclosed (C3) are re-validated by the enclosed rule (enclosed-rules.ts, R1).
 */
import type { ClearanceViolation } from "@/lib/spatial/clearance-validator";
import type { WallUnit } from "@/lib/spatial/wall-mount-rules";
import { validateWithEnclosedUnits, type EnclosedUnit } from "@/lib/spatial/enclosed-rules";
import type { BatteryPlacement, ClearanceValidationInput } from "@/lib/spatial/schemas";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { sceneCentreToOptimizerCorner } from "@/lib/3d/scene-frame";
import { footprintTurned, unitFront } from "@/lib/3d/unit-front";

/** One committed manual placement: the drawn footprint centre in corner-origin
 *  room metres (X = length, Y = width), i.e. the scene position + half the room.
 *  Not an optimizer corner (#1505); stored verbatim, so a unit stays where it
 *  was dropped (EBATT-619 D3). */
export interface PlacementOverrideEntry {
  x: number;
  y: number;
}

/** rackId → override. Entries whose rackId is absent from the scene are
 *  ignored at application time (§2.4 pruned view; state untouched). */
export type PlacementOverrides = Readonly<Record<string, PlacementOverrideEntry>>;

/** Module-level identity constant: the reducer's initial value and the
 *  client's ref-compare baseline must be the SAME object (§4.5). */
export const EMPTY_OVERRIDES: PlacementOverrides = Object.freeze({});

/** EBATT-614: a wall-mounted equipment cabinet, which the equipment bridge draws on its true footprint. */
const isWallUnit = (c: SceneData["cabinets"][number]): boolean =>
  c.kind === "equipmentRack" && c.elevation.wallMounted;

/** EBATT-614: the scene's wall cabinet as the validator's wall unit (the first one; the equipment bridge emits
 *  at most one per scene). Its front is unitFront's: rotation 0 faces +y ("north"), a quarter turn +x ("east"); any
 *  other turn throws UnsupportedRotationError (unit-front.ts, OD-3). */
export function wallUnitOf(scene: SceneData): WallUnit | null {
  const index = scene.cabinets.findIndex(isWallUnit);
  return index < 0 ? null : { index, front: unitFront(scene.cabinets[index]) === "+x" ? "east" : "north" };
}

/** EBATT-632 (C3, R1): the scene's flagged units as the rule's EnclosedUnit list, in scene order (= the validator's
 *  placement order). Front: unitFront's, as wallUnitOf. */
export function enclosedUnitsOf(scene: SceneData): EnclosedUnit[] {
  return scene.cabinets.flatMap((c, index) =>
    (c.enclosed ? [{ index, front: unitFront(c) === "+x" ? ("east" as const) : ("north" as const) }] : []));
}

/** Inverse of the bridges' mapping (scene-frame.ts optimizerCornerToSceneCentre, #1505): a unit's
 *  position is its drawn footprint centre, so its validated corner lies half its rotation-aware drawn
 *  footprint back. An un-dragged scene reproduces the optimizer's validated placements, so client
 *  validateClearances output equals candidate.violations (parity test T1). Height uses the processed
 *  cabinet height (metres) — differs from the optimizer's batteryHeight input, which is immaterial for
 *  the untiered per-placement violation set (§2.1) and disclosed here rather than papered over. */
export function sceneToValidationInput(
  scene: SceneData,
  systemVoltage: number,
): ClearanceValidationInput {
  const placements: BatteryPlacement[] = scene.cabinets.map((c) => {
    const { width, depth } = footprintOf(c);
    const corner = sceneCentreToOptimizerCorner(c.position, { width, depth }, scene.room);
    return { x: corner.x, y: corner.y, width, depth, height: c.data.cabinet.height, label: c.rackId };
  });
  return {
    room: { ...scene.room, doors: [], obstacles: [] },
    placements,
    systemVoltage,
  };
}

/** Apply overrides by rackId and re-validate the whole scene client-side.
 *  Returns the input scene BY REFERENCE when no override matches a live
 *  rackId — the un-dragged path keeps the server's compliance verdicts
 *  byte-identical and stays memo-stable. */
export function applyOverridesToScene(
  scene: SceneData,
  overrides: PlacementOverrides,
  systemVoltage: number,
): SceneData {
  if (!scene.cabinets.some((c) => overrides[c.rackId] != null)) return scene;

  const moved: SceneData = {
    ...scene,
    cabinets: scene.cabinets.map((c) => {
      const o = overrides[c.rackId];
      if (!o) return c;
      return {
        ...c,
        position: {
          x: o.x - scene.room.length / 2,
          y: c.position.y,
          z: o.y - scene.room.width / 2,
        },
      };
    }),
  };

  // EBATT-632 (R1): flagged units are re-validated under the enclosed rule; none flagged ⇒ validateWithWallUnit's array.
  const violations = validateWithEnclosedUnits(
    sceneToValidationInput(moved, systemVoltage), wallUnitOf(moved), enclosedUnitsOf(moved));
  const byIndex = new Map<number, ClearanceViolation[]>();
  for (const v of violations) {
    const list = byIndex.get(v.placementIndex) ?? [];
    list.push(v);
    byIndex.set(v.placementIndex, list);
  }
  return {
    ...moved,
    cabinets: moved.cabinets.map((c, i) => ({
      ...c,
      isCompliant: (byIndex.get(i) ?? []).length === 0,
      violations: byIndex.get(i) ?? [],
    })),
  };
}

/** Grid pitch for drag snapping, metres. Spec-level constant with tests. */
export const SNAP_GRID_M = 0.05;
/** Wall-flush snap capture distance, metres. Spec-level constant with tests. */
export const WALL_SNAP_M = 0.15;

/** Render-space (three.js centre-origin) snap + clamp: grid first, then
 *  wall-flush capture, then clamp the rendered footprint inside the room. */
export function snapAndClampRenderPosition(
  proposed: { x: number; z: number },
  footprint: { width: number; depth: number },
  room: { length: number; width: number },
): { x: number; z: number } {
  const halfL = room.length / 2;
  const halfW = room.width / 2;
  const halfFw = footprint.width / 2;
  const halfFd = footprint.depth / 2;

  let x = Math.round(proposed.x / SNAP_GRID_M) * SNAP_GRID_M;
  let z = Math.round(proposed.z / SNAP_GRID_M) * SNAP_GRID_M;

  if (Math.abs((x - halfFw) - (-halfL)) <= WALL_SNAP_M) x = -halfL + halfFw;
  if (Math.abs(halfL - (x + halfFw)) <= WALL_SNAP_M) x = halfL - halfFw;
  if (Math.abs((z - halfFd) - (-halfW)) <= WALL_SNAP_M) z = -halfW + halfFd;
  if (Math.abs(halfW - (z + halfFd)) <= WALL_SNAP_M) z = halfW - halfFd;

  x = Math.min(Math.max(x, -halfL + halfFw), halfL - halfFw);
  z = Math.min(Math.max(z, -halfW + halfFd), halfW - halfFd);
  return { x, z };
}

/** Render-space commit → stored override (scene position + half the room). */
export function renderPositionToOverride(
  pos: { x: number; z: number },
  room: { length: number; width: number },
): PlacementOverrideEntry {
  return { x: pos.x + room.length / 2, y: pos.z + room.width / 2 };
}

/** Rotation-aware rendered footprint of a scene unit, metres. */
export function footprintOf(
  cabinet: SceneData["cabinets"][number],
): { width: number; depth: number } {
  const turned = footprintTurned(cabinet.rotation);
  return {
    width: turned ? cabinet.data.cabinet.depth : cabinet.data.cabinet.width,
    depth: turned ? cabinet.data.cabinet.width : cabinet.data.cabinet.depth,
  };
}
