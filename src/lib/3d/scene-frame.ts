/**
 * One corner-to-centre mapping for every scene bridge (EBATT-619; ebatt-ai/ebatt#1505).
 *
 * The spatial optimizer and the clearance validator place a unit by its footprint's minimum corner
 * (clearance-validator.ts computeWallClearances: west = x, south = y), in a corner-origin room
 * (x along length, y along width). The scene draws a unit about its footprint centre (SpatialCabinet,
 * EquipmentRack, OpenRack, scene-invariants unitFootprint, the drag snap, scene-to-room-plan), in a
 * centre-origin room (X = length, Z = width). Every bridge maps corner → centre here, and the drag
 * re-validation maps back here, so the drawn footprint is the validated one.
 */
import type { LayoutCandidate } from "@/lib/spatial/types";

/** A plan footprint as placed — after any quarter turn — in metres (width along X, depth along Z). */
export interface PlacedFootprint {
  width: number;
  depth: number;
}

/** The slot the optimizer placed and validated: the candidate's effective rack dims, which already
 *  account for its quarter turn (layout-optimizer.ts buildLayout rackW / rackD). */
export function validatedSlotOf(
  candidate: Pick<LayoutCandidate, "effectiveRackWidth" | "effectiveRackDepth">,
): PlacedFootprint {
  return { width: candidate.effectiveRackWidth, depth: candidate.effectiveRackDepth };
}

/** Optimizer corner (corner-origin metres) → scene position of the footprint centre (centre-origin). */
export function optimizerCornerToSceneCentre(
  corner: { x: number; y: number },
  footprint: PlacedFootprint,
  room: { length: number; width: number },
): { x: number; z: number } {
  return {
    x: corner.x + footprint.width / 2 - room.length / 2,
    z: corner.y + footprint.depth / 2 - room.width / 2,
  };
}

/** Inverse of optimizerCornerToSceneCentre for the same footprint and room (round trip within
 *  floating-point error; the validator rounds clearances to the millimetre). */
export function sceneCentreToOptimizerCorner(
  centre: { x: number; z: number },
  footprint: PlacedFootprint,
  room: { length: number; width: number },
): { x: number; y: number } {
  return {
    x: centre.x + room.length / 2 - footprint.width / 2,
    y: centre.z + room.width / 2 - footprint.depth / 2,
  };
}
