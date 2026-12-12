/**
 * EBATT-629 (ENCLCLEAR, #1567, R1 seam): the clearance rule of an enclosed front-access battery cabinet.
 * Its sides and rear are closed and it is serviced from the front only, so the IEEE 484 open-rack checks
 * (610 mm maintenance access at the rear and sides, in-row gaps, aisles) do not apply to it. It keeps the
 * front working space: depth (IEEE 484 914 mm, then the NEC 480 voltage band) and width (NEC 110.26(A)(2)).
 * Pure: no D1, no KV. Client-safe: no server-only import; every import is already in the client bundle
 * through src/lib/3d/placement-overrides.ts.
 */
import type { ClearanceViolation } from "./clearance-validator";
import { DEFAULT_NEC_CONDITION, IEEE_484, getNec480WorkingSpace, type NecCondition } from "./constants";
import {
  overlaps, spanOf, validateWithWallUnit, type WallUnit, type WallUnitFront,
} from "./wall-mount-rules";
import type { BatteryPlacement, ClearanceValidationInput } from "./schemas";

/** Rear gap to the wall behind an enclosed cabinet (m). JUDGEMENT (C5): a placement figure; the rule does not
 *  check the rear. */
export const ENCLOSED_REAR_GAP_M = 0.1;
/** Minimum front working space width (m): 30 in, NEC 110.26(A)(2) as the owner cites it (#1567); not checked against
 *  the standard's text (constants.ts header). The band is the wider of this and the unit. */
export const NEC_110_26_A2_MIN_WIDTH_M = 0.762;

/** An enclosed unit of a placement set and the way its front faces (C2). */
export interface EnclosedUnit { index: number; front: WallUnitFront }

/** 1 mm: clearance-validator.ts CLEARANCE_EPSILON (module-private there). */
const EPS_M = 0.001;
/** The validator's types an enclosed unit's own rule replaces; ventilation and overhead (tiers) are kept. */
const REPLACED: ReadonlySet<ClearanceViolation["type"]> = new Set(["working_space", "maintenance_access", "aisle_width"]);
const mm = (m: number): string => (m * 1000).toFixed(0);

/** The front working space's band along the rear wall: max(762 mm, unit width) wide, centred on the unit and shifted
 *  to stay inside the room; narrower only when the room is. */
export function frontBand(
  room: { length: number; width: number }, p: BatteryPlacement, front: WallUnitFront,
): { a0: number; a1: number } {
  const s = spanOf(p, front);
  const along = front === "north" ? room.length : room.width;
  const width = Math.max(NEC_110_26_A2_MIN_WIDTH_M, s.a1 - s.a0);
  const a0 = Math.max(0, Math.min((s.a0 + s.a1 - width) / 2, along - width));
  return { a0, a1: Math.min(along, a0 + width) };
}

/** Clear depth in front of unit `index` (m): front plane to the opposite wall or to the nearest unit that reaches past
 *  that plane across the band. A unit wholly behind the front plane (its own row, a deeper row) never counts. */
export function frontClearDepthM(
  room: { length: number; width: number }, placements: readonly BatteryPlacement[], index: number, front: WallUnitFront,
): number {
  const s = spanOf(placements[index], front);
  const band = frontBand(room, placements[index], front);
  let depth = (front === "north" ? room.width : room.length) - s.o1;
  placements.forEach((q, i) => {
    const t = spanOf(q, front);
    if (i === index || t.o1 <= s.o1 + EPS_M || !overlaps(band.a0, band.a1, t.a0, t.a1)) return;
    depth = Math.min(depth, Math.max(0, t.o0 - s.o1));
  });
  return depth;
}

/** The enclosed unit's own violations: front working space depth (IEEE 484 914 mm, then the NEC 480 voltage band) and
 *  width (NEC 110.26(A)(2)). Never maintenance_access, never aisle_width (#1567 rule 5). */
export function enclosedUnitViolations(
  room: { length: number; width: number }, placements: readonly BatteryPlacement[], systemVoltage: number,
  unit: EnclosedUnit, condition: NecCondition = DEFAULT_NEC_CONDITION,
): ClearanceViolation[] {
  const p = placements[unit.index];
  const label = p.label ?? `Rack ${unit.index + 1}`;
  const depth = frontClearDepthM(room, placements, unit.index, unit.front);
  const band = frontBand(room, p, unit.front);
  const width = Math.max(NEC_110_26_A2_MIN_WIDTH_M, unit.front === "north" ? p.width : p.depth);
  const nec = getNec480WorkingSpace(systemVoltage, condition);
  const out: ClearanceViolation[] = [];
  const add = (standard: ClearanceViolation["standard"], required: number, actual: number, suggestion: string): void => {
    out.push({ type: "working_space", standard, placementIndex: unit.index, placementLabel: label,
      requiredClearance: required, actualClearance: Math.round(actual * 1000) / 1000, direction: unit.front, suggestion });
  };
  if (depth < IEEE_484.WORKING_SPACE - EPS_M) add("IEEE-484", IEEE_484.WORKING_SPACE, depth,
    `Keep ${mm(IEEE_484.WORKING_SPACE)}mm of front working space clear in front of ${label} (IEEE 484)`);
  // Above 1000 V there is no modelled NEC depth (A2): run no NEC-480 depth check.
  if (nec != null && depth < nec - EPS_M) add("NEC-480", nec, depth,
    `${systemVoltage}V system requires ${mm(nec)}mm of front working space in front of ${label} at Condition ${condition} per NEC Table 110.26(A)(1)`);
  if (band.a1 - band.a0 < width - EPS_M) add("NEC-480", width, band.a1 - band.a0,
    `The front working space of ${label} must be at least ${mm(width)}mm wide per NEC 110.26(A)(2)`);
  return out;
}

/** validateWithWallUnit's violations with each enclosed unit's working-space, maintenance-access and aisle violations
 *  replaced by its own rule. The wall unit is never enclosed. Empty `enclosed` ⇒ validateWithWallUnit's array. */
export function validateWithEnclosedUnits(
  input: ClearanceValidationInput, wall: WallUnit | null, enclosed: readonly EnclosedUnit[],
): ClearanceViolation[] {
  const base = validateWithWallUnit(input, wall);
  const units = enclosed.filter((u) => u.index !== wall?.index);
  if (units.length === 0) return base;
  const condition = input.condition ?? DEFAULT_NEC_CONDITION;
  const idx = new Set(units.map((u) => u.index));
  return [
    ...units.flatMap((u) => enclosedUnitViolations(input.room, input.placements, input.systemVoltage, u, condition)),
    ...base.filter((v) => !(idx.has(v.placementIndex) && REPLACED.has(v.type))),
  ];
}
