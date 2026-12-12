/**
 * EBATT-614 (dsc-mount-polish WALLMOUNT): the clearance rules of a wall-mounted equipment cabinet.
 * Its rear is flush to a wall, which carries it, so the IEEE 484 battery rules do not apply to it:
 * no 610 mm maintenance access at the rear or sides (clearance-validator.ts checkPlacementIEEE484).
 * It keeps the front working space the battery path applies for the system voltage, plus a side
 * clearance to walls and other units. Pure: no D1, no KV.
 */
import { validateClearances, type ClearanceViolation } from "./clearance-validator";
import {
  DEFAULT_NEC_CONDITION, IEEE_484, NEC_110_26_A1, getNec480WorkingSpace, type NecCondition,
} from "./constants";
import type { BatteryPlacement, ClearanceValidationInput } from "./schemas";

/** Side clearance from a wall cabinet to a wall or another unit (m). JUDGEMENT, not read from a
 *  standard: door swing on the hinge side and side ventilation. Listed for owner review (EBATT-614 §2.3). */
export const WALL_CABINET_SIDE_CLEARANCE_M = 0.1;

/** 1 mm: clearance-validator.ts CLEARANCE_EPSILON (module-private there). */
const EPS_M = 0.001;

/** The way the cabinet front faces, in the validator's direction names (computeWallClearances:
 *  "north" is +y, "east" is +x). The rear wall is y = 0 for "north" and x = 0 for "east". */
export type WallUnitFront = "north" | "east";

/** The wall-mounted unit of a placement set. */
export interface WallUnit { index: number; front: WallUnitFront }

/** The front working space the battery path applies for `systemVoltage`: the larger of the IEEE 484
 *  914 mm and the NEC 480 voltage band (layout-optimizer.ts getEffectiveWallOffset). Above 1000 V
 *  the NEC lookup is null (A2), so the 601-1000 V cell is used as conservative placeholder spacing
 *  only — it is never presented as an NEC requirement. */
export function wallUnitWorkingSpaceM(
  systemVoltage: number,
  condition: NecCondition = DEFAULT_NEC_CONDITION,
): number {
  return Math.max(IEEE_484.WORKING_SPACE,
    getNec480WorkingSpace(systemVoltage, condition) ?? NEC_110_26_A1.BAND_601_1000[condition]);
}

/** A footprint in the wall unit's frame: [a0, a1] along its wall, [o0, o1] out from that wall. */
type Span = { a0: number; a1: number; o0: number; o1: number };
export const spanOf = (p: BatteryPlacement, front: WallUnitFront): Span => front === "north"
  ? { a0: p.x, a1: p.x + p.width, o0: p.y, o1: p.y + p.depth }
  : { a0: p.y, a1: p.y + p.depth, o0: p.x, o1: p.x + p.width };
/** An overlap longer than 1 mm. */
export const overlaps = (a0: number, a1: number, b0: number, b1: number): boolean => Math.min(a1, b1) - Math.max(a0, b0) > EPS_M;
const mm = (m: number): string => (m * 1000).toFixed(0);

/** Rule 4: does floor placement `q` stand in the wall unit's keep-out zone? The zone spans the cabinet's
 *  width, from its rear plane to the end of its front working space, so it includes the floor under it. */
export function intrudesWallUnitZone(
  wall: BatteryPlacement, front: WallUnitFront, q: BatteryPlacement, systemVoltage: number,
  condition: NecCondition = DEFAULT_NEC_CONDITION,
): boolean {
  const w = spanOf(wall, front);
  const s = spanOf(q, front);
  return overlaps(w.a0, w.a1, s.a0, s.a1)
    && overlaps(w.o0, w.o1 + wallUnitWorkingSpaceM(systemVoltage, condition), s.o0, s.o1);
}

/** The wall unit's own violations (rules 2 and 3). The front working space is measured from the front plane
 *  to the opposite wall or the nearest unit across the cabinet's width, and is compared exactly as the battery
 *  front check compares it (IEEE 484 914 mm, then the NEC 480 band). Side clearance is measured to the walls
 *  along it and to units beside it. Never maintenance_access, never aisle_width (rule 5). */
export function wallUnitViolations(
  room: { length: number; width: number }, placements: BatteryPlacement[], systemVoltage: number, wall: WallUnit,
  condition: NecCondition = DEFAULT_NEC_CONDITION,
): ClearanceViolation[] {
  const p = placements[wall.index];
  const label = p.label ?? `Rack ${wall.index + 1}`;
  const north = wall.front === "north";
  const w = spanOf(p, wall.front);
  let front = (north ? room.width : room.length) - w.o1;
  let beside = Infinity;
  placements.forEach((q, i) => {
    const s = spanOf(q, wall.front);
    if (i === wall.index || s.o1 <= w.o0 + EPS_M) return; // itself, or wholly behind its rear plane
    if (overlaps(w.a0, w.a1, s.a0, s.a1)) front = Math.min(front, Math.max(0, s.o0 - w.o1));
    else if (overlaps(w.o0, w.o1, s.o0, s.o1)) beside = Math.min(beside, Math.max(s.a0 - w.a1, w.a0 - s.a1));
  });
  const out: ClearanceViolation[] = [];
  const add = (type: ClearanceViolation["type"], standard: ClearanceViolation["standard"], required: number,
    actual: number, direction: ClearanceViolation["direction"], suggestion: string): void => {
    out.push({ type, standard, placementIndex: wall.index, placementLabel: label, requiredClearance: required,
      actualClearance: Math.round(actual * 1000) / 1000, direction, suggestion });
  };
  const nec = getNec480WorkingSpace(systemVoltage, condition);
  if (front < IEEE_484.WORKING_SPACE) add("working_space", "IEEE-484", IEEE_484.WORKING_SPACE, front, wall.front,
    `Keep ${mm(IEEE_484.WORKING_SPACE)}mm clear in front of ${label}`);
  // Above 1000 V there is no modelled NEC depth (A2): run no NEC-480 check rather than claim one.
  if (nec != null && front < nec) add("working_space", "NEC-480", nec, front, wall.front,
    `${systemVoltage}V system requires ${mm(nec)}mm working space at Condition ${condition} per NEC Table 110.26(A)(1)`);
  const wallLen = north ? room.length : room.width;
  const sides: [number, ClearanceViolation["direction"]][] = [
    [w.a0, north ? "west" : "south"], [wallLen - w.a1, north ? "east" : "north"], [beside, "between_racks"],
  ];
  for (const [gap, direction] of sides) {
    if (gap < WALL_CABINET_SIDE_CLEARANCE_M - EPS_M) add("side_clearance", "design-judgement",
      WALL_CABINET_SIDE_CLEARANCE_M, gap, direction,
      `Keep ${mm(WALL_CABINET_SIDE_CLEARANCE_M)}mm beside ${label} for door swing and side ventilation`);
  }
  return out;
}

/** validateClearances' violations, with the wall unit's replaced by its own rules. With `wall` null, the
 *  validator's array is returned as it is. Floor units keep today's IEEE 484 / NEC 480 checks over the whole
 *  set, with the wall unit included as a neighbour (rule 4). */
export function validateWithWallUnit(input: ClearanceValidationInput, wall: WallUnit | null): ClearanceViolation[] {
  const { violations } = validateClearances(input);
  if (!wall) return violations;
  const condition = input.condition ?? DEFAULT_NEC_CONDITION;
  return [
    ...wallUnitViolations(input.room, input.placements, input.systemVoltage, wall, condition),
    ...violations.filter((v) => v.placementIndex !== wall.index),
  ];
}
