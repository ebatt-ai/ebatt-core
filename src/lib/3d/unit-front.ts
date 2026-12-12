// unit-front.ts — EBATT-767 (PRD S4-1, OD-3)
// The one place a scene unit's rotation becomes its front, in the RoomPlanInputs input frame (x east, y from the
// north wall southwards): rotation 0 faces +y (rack-local +Z, the 3D front); a quarter turn (π/2) faces +x. The scene
// bridges emit only these two (spatial-bridge.ts, dc-scene-bridge.ts, equipment-scene-bridge.ts). Any other angle
// throws UnsupportedRotationError naming the unit: OD-3 fails closed rather than drawing an unturned front.
// Pure and client-safe.

/** A unit's front in the input frame. The validator calls these "north" and "east" (wall-mount-rules.ts). */
export type UnitFront = "+y" | "+x";

const TAU = 2 * Math.PI;
/** A rotation within this of 0 or π/2 (mod 2π) is taken as exactly that turn (radians). */
export const ROTATION_TOLERANCE_RAD = 1e-6;
/** |sin θ| above this is nearer ±90° than 0°/180°: the footprint's width and depth swap. */
const FOOTPRINT_SWAP_SIN = 0.5;
const RAD_TO_DEG = 180 / Math.PI;
const DEGREE_DECIMALS = 1;

/** `rotation` reduced to [0, 2π); NaN stays NaN. */
const normalise = (rotation: number): number => ((rotation % TAU) + TAU) % TAU;
const near = (a: number, b: number): boolean => Math.abs(a - b) <= ROTATION_TOLERANCE_RAD;

/** Thrown for a unit turned by an angle the drawings do not support (OD-3). The message is shown to the user. */
export class UnsupportedRotationError extends Error {
  readonly rackId: string;
  readonly rotation: number;

  constructor(rackId: string, rotation: number) {
    const degrees = Number((normalise(rotation) * RAD_TO_DEG).toFixed(DEGREE_DECIMALS));
    super(`Unit ${rackId} is turned ${degrees}°. Drawings support units turned 0° or 90° only; no drawing was made.`);
    this.name = "UnsupportedRotationError";
    this.rackId = rackId;
    this.rotation = rotation;
  }
}

/**
 * The unit's front from its rotation (radians about +Y): "+y" at 0, "+x" at π/2, both mod 2π within
 * ROTATION_TOLERANCE_RAD.
 * @throws UnsupportedRotationError for any other angle, a non-finite one included.
 */
export function unitFront(unit: { rackId: string; rotation: number }): UnitFront {
  const turn = normalise(unit.rotation);
  if (near(turn, 0) || near(turn, TAU)) return "+y";
  if (near(turn, Math.PI / 2)) return "+x";
  throw new UnsupportedRotationError(unit.rackId, unit.rotation);
}

/** Whether a turn swaps the footprint's width and depth. Never throws: a half turn keeps the footprint, so
 *  placement geometry (`footprintOf`) stays defined for every angle; only the front is restricted. */
export function footprintTurned(rotation: number): boolean {
  return Math.abs(Math.sin(rotation)) > FOOTPRINT_SWAP_SIN;
}
