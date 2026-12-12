// door-geometry.ts — EBATT-800 (PRD S4-3, OD-2)
// Pure drawing-frame geometry for a door the project carries: its wall opening, leaf, swing and label point.
// Frame: model mm, +y north, datum at the south-west corner — the frame projectRoomPlan emits (EBATT-BUGFIX-2373).
// North/south walls run along x from the west end, east/west along drawn y from the south wall, which is
// doorMarker's world placement mapped through the mirror (src/components/3d/canvas/PlanViewOverlays.tsx:127-150).
// No Date.now(), Math.random() or trigonometry: the arc uses the invented door's fixed chord fractions.
import type { Point2 } from './sheet-model';

export interface PlanDoor {
  wall: 'north' | 'south' | 'east' | 'west';
  /** Metres from the wall's left/bottom corner to the door's centre (`doorMarker`'s convention, operator
   *  amendment A1): the west end of a north/south wall, the south end of an east/west wall. */
  offset: number;
  /** Door width, metres. */
  width: number;
}

export interface DoorGeometryMm {
  /** The wall opening: the hinge (lower coordinate along the wall) and the far jamb. */
  opening: { from: Point2; to: Point2 };
  /** The leaf, drawn open 90° into the room: hinge → tip. */
  leaf: [Point2, Point2];
  /** The swing, tip → far jamb: four chords of the quarter circle. */
  swing: Point2[];
  /** The DOOR label point: half a width along the opening, half a width into the room. */
  labelAt: Point2;
}

const M_TO_MM = 1000;
/** Chord points in (along, inward) units of the door width, tip → far jamb. The invented door's fractions. */
const SWING_CHORDS: ReadonlyArray<readonly [number, number]> = [[0.38, 0.92], [0.71, 0.71], [0.92, 0.38]];

/** The door's geometry in the drawing frame, or null when its opening does not fit its wall (the opening's hinge
 *  coordinate `o` < 0, width ≤ 0, or `o + width` past the wall's end): a door that is not wholly on a wall is not
 *  drawn. A1: `offset` is the opening's centre, so `o = offset·1000 − width·1000/2` is the hinge. */
export function doorGeometryMm(door: PlanDoor, roomLengthMm: number, roomWidthMm: number): DoorGeometryMm | null {
  const w = door.width * M_TO_MM;
  const o = door.offset * M_TO_MM - w / 2;
  const wallLenMm = door.wall === 'north' || door.wall === 'south' ? roomLengthMm : roomWidthMm;
  if (!(w > 0) || o < 0 || o + w > wallLenMm) return null;
  const hinge: Point2 =
    door.wall === 'north' ? { x: o, y: roomWidthMm }
    : door.wall === 'south' ? { x: o, y: 0 }
    : door.wall === 'west' ? { x: 0, y: o }
    : { x: roomLengthMm, y: o };
  const along: Point2 = door.wall === 'north' || door.wall === 'south' ? { x: 1, y: 0 } : { x: 0, y: 1 };
  const inward: Point2 =
    door.wall === 'north' ? { x: 0, y: -1 }
    : door.wall === 'south' ? { x: 0, y: 1 }
    : door.wall === 'west' ? { x: 1, y: 0 }
    : { x: -1, y: 0 };
  // `u` = units along the wall from the hinge, `v` = units into the room; both × the door width.
  const at = (u: number, v: number): Point2 =>
    ({ x: hinge.x + w * (u * along.x + v * inward.x), y: hinge.y + w * (u * along.y + v * inward.y) });
  return {
    opening: { from: hinge, to: at(1, 0) },
    leaf: [hinge, at(0, 1)],
    swing: [at(0, 1), ...SWING_CHORDS.map(([u, v]) => at(u, v)), at(1, 0)],
    labelAt: at(0.5, 0.5),
  };
}
