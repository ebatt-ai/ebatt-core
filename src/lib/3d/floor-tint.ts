// floor-tint.ts — EBATT-BUGFIX-1629 (#1629)
//
// The room floor's green clearance tint, derived from the clearance rule each unit was placed under, so the 3D/Plan
// tint and the issued drawing's CLEARANCE hatch show the same region.
//   - A unit flagged `enclosed` (ADR-043, EBATT-632 C3) tints its front working space only: the frontBand width ×
//     the voltage's working-space depth, exactly as clearance-region.ts frontRegion hatches it.
//   - The uniform IEEE 484 wall inset is kept iff the scene has no units or at least one unit without the flag
//     (an open-rule unit).
// Geometry is shared, not copied: sceneToRoomPlan gives the corner and `enclosedFront`, frontBand gives the band.
// Parity with the drawing is pinned as an ADR-035 decision-1 invariant in
// src/components/3d/__tests__/room-envelope.test.ts. Bands are not clipped to the room (parity with the hatch).
// Pure + deterministic: no React, no I/O.
import type { SceneData } from "./spatial-bridge";
import { sceneToRoomPlan } from "./scene-to-room-plan";
import { frontBand } from "@/lib/spatial/enclosed-rules";

/** One enclosed unit's front working-space band: centre in scene centre-origin metres, extents along X and Z. */
export interface FloorTintBand {
  x: number;
  z: number;
  width: number;
  depth: number;
}

/** What RoomEnvelope tints: the uniform wall inset (open-rule units) and one band per enclosed unit. */
export interface FloorTint {
  inset: boolean;
  bands: FloorTintBand[];
}

/**
 * The floor tint for `scene` at `systemVoltage` (#1629). A scene with no enclosed unit returns before any geometry
 * is computed, so every undeclared scene keeps today's output (`{ inset: true, bands: [] }`).
 * @param systemVoltage the voltage the drag re-validation uses (Stage: `systemVoltage ?? 0`).
 */
export function floorTint(scene: SceneData, systemVoltage: number): FloorTint {
  const inset = scene.cabinets.length === 0 || scene.cabinets.some((u) => !u.enclosed);
  if (!scene.cabinets.some((u) => u.enclosed)) return { inset, bands: [] };

  const plan = sceneToRoomPlan(scene, systemVoltage);
  const room = { length: plan.roomLengthM, width: plan.roomWidthM };
  const bands: FloorTintBand[] = [];
  for (const c of plan.cabinets) {
    const f = c.enclosedFront;
    if (!f) continue;
    const { a0, a1 } = frontBand(room, { x: c.xM, y: c.yM, width: c.widthM, depth: c.depthM, height: 0 },
      f.facing === "+y" ? "north" : "east");
    // Plan-frame region (m, corner origin): the front plane outward by the working-space depth, across the band.
    const [x0, x1, y0, y1] = f.facing === "+y"
      ? [a0, a1, c.yM + c.depthM, c.yM + c.depthM + f.depthM]
      : [c.xM + c.widthM, c.xM + c.widthM + f.depthM, a0, a1];
    // sceneToRoomPlan's frame: plan x = X + L/2, plan y = Z + W/2.
    bands.push({ x: (x0 + x1) / 2 - room.length / 2, z: (y0 + y1) / 2 - room.width / 2, width: x1 - x0, depth: y1 - y0 });
  }
  return { inset, bands };
}
