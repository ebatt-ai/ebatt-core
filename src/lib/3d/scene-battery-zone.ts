/**
 * EBATT-BUGFIX-1534: the H2 battery zone, for the studio Safety panel, taken from the drawn scene.
 *
 * Frame: the `BatteryZone` / zone-calculator.ts frame — corner origin, x along the room length, y along the room
 * width, metres, north wall at y = W (`resolveWallPosition`). A scene unit's `position` is its Three.js centre about
 * the room centre, with x and z as the plan axes, so a footprint edge is `x = position.x ∓ w/2 + L/2` and
 * `y = W/2 − (position.z ± d/2)`: the mapping vent-port-geometry.ts and H2ZoneOverlay.tsx use (`worldZ = W/2 − y2D`).
 * The optimizer corner (scene-frame.ts, `z = y + d/2 − W/2`) has the opposite sign; do not "fix" this function back
 * to it, or the zone is mirrored onto the wall opposite the drawn battery and its vents (EBATT-779).
 *
 * Source: the drawn scene (drags and unsaved Generates included), not the saved `cabinetPlacements`. Those carry no
 * footprint and their `(x, y)` is the optimizer's minimum corner (scene-frame.ts), not a centre (#1534).
 *
 * Pure and client-safe: no React, no `server-only`, no Node builtins.
 */
import type { PositionedUnit, SceneData } from "./scene-types";
import type { BatteryZone } from "../h2-visualization/types";
import { footprintOf } from "./placement-overrides";

const MM_PER_M = 1000;
/** Round to 1 mm so float noise at a wall (−1e-16) cannot fail the route's `x, y ≥ 0`. No clamping. */
const mm = (v: number): number => Math.round(v * MM_PER_M) / MM_PER_M;

/**
 * Whether a drawn unit holds batteries (D1). An envelope charger (`batteryCount` 0) and an equipment cabinet with
 * no in-cabinet blocks are excluded; a charger clone drawn with batteries is included, because on an EN 50272-2
 * surface the zone must cover every drawn battery. `dcEnclosure` and `equipmentRack` carry `batteryCount` 0 by
 * construction, so they are decided by role and by the scene's in-cabinet summary.
 */
export function holdsBatteries(unit: PositionedUnit, scene: SceneData): boolean {
  switch (unit.kind) {
    case "cabinet":
    case "openRack":
    case "chargerCabinet":
      return unit.batteryCount > 0;
    case "dcEnclosure":
      return unit.role === "battery";
    case "equipmentRack":
      return (scene.equipmentRack?.batteriesInCabinet?.count ?? 0) > 0;
    default: {
      const unknownKind: never = unit;
      return unknownKind;
    }
  }
}

/**
 * The union of the plan footprints (`footprintOf`, quarter-turn aware) of the battery-holding units, in the
 * calculator's corner-origin frame, each bound rounded to 1 mm. `null` when no drawn unit holds batteries.
 */
export function batteryZoneFromScene(scene: SceneData): BatteryZone | null {
  const [hl, hw] = [scene.room.length / 2, scene.room.width / 2];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const unit of scene.cabinets) {
    if (!holdsBatteries(unit, scene)) continue;
    const { width, depth } = footprintOf(unit);
    x0 = Math.min(x0, unit.position.x - width / 2 + hl);
    x1 = Math.max(x1, unit.position.x + width / 2 + hl);
    // y2D = W/2 − worldZ: the scene's −Z (north) edge is the zone's far edge, as the vent ports and overlay draw it.
    y0 = Math.min(y0, hw - (unit.position.z + depth / 2));
    y1 = Math.max(y1, hw - (unit.position.z - depth / 2));
  }
  if (!Number.isFinite(x0)) return null;
  // Round the span from the rounded edges so a 5 m span never reads 4.999999.
  return { x: mm(x0), y: mm(y0), width: mm(mm(x1) - mm(x0)), depth: mm(mm(y1) - mm(y0)) };
}
