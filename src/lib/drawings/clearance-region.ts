// clearance-region.ts — EBATT-767 (extracted from project-room-plan.ts, which was at 285 of 300 lines)
// A unit's clearance-hatch region in the input frame (mm; y from the north wall), before projectRoomPlan mirrors it
// north-up (EBATT-BUGFIX-2373).
// Enclosed (EBATT-632, ADR-043): the front working space only, across the band the rule checks (frontBand).
// Open rule (IEEE 484): working space on the unit's front (EBATT-767: '+y' or '+x'), maintenance access on the other
// three sides; EBATT-780 (OD-4): four arms across the footprint's own span, corners out, as the open-rule placement
// check measures them (computeInterRackGaps, clearance-validator.ts). The zone is clipped to the room and every
// footprint is subtracted (rect-difference.ts).
import { IEEE_484 } from '../spatial/constants';
import { frontBand } from '../spatial/enclosed-rules';
import type { PlanCabinet, RoomPlanInputs } from './project-room-plan';
import { clipRect, subtractAll } from './rect-difference';
import type { Rect } from './sheet-model';

const M_TO_MM = 1000;
/** IEEE 484 working space (front) + maintenance access (sides/rear), in mm. */
const WORKING_SPACE_MM = IEEE_484.WORKING_SPACE * M_TO_MM;
const MAINTENANCE_MM = IEEE_484.MAINTENANCE_ACCESS * M_TO_MM;

/** EBATT-632: the enclosed unit's front working space (mm): depth × the band the rule checks (frontBand). Moved
 *  verbatim from project-room-plan.ts. */
function frontRegion(input: RoomPlanInputs, cab: PlanCabinet, ef: NonNullable<PlanCabinet['enclosedFront']>): Rect {
  const band = frontBand({ length: input.roomLengthM, width: input.roomWidthM },
    { x: cab.xM, y: cab.yM, width: cab.widthM, depth: cab.depthM, height: 0 }, ef.facing === '+y' ? 'north' : 'east');
  const depth = ef.depthM * M_TO_MM;
  return ef.facing === '+y'
    ? { x: band.a0 * M_TO_MM, y: (cab.yM + cab.depthM) * M_TO_MM, w: (band.a1 - band.a0) * M_TO_MM, h: depth }
    : { x: (cab.xM + cab.widthM) * M_TO_MM, y: band.a0 * M_TO_MM, w: depth, h: (band.a1 - band.a0) * M_TO_MM };
}

/** EBATT-780 (OD-4): the open-rule zone as the open-rule placement check measures it. Working space on the front and
 *  maintenance access at the rear and both sides, each across the footprint's own span. Corners are excluded, because
 *  computeInterRackGaps (clearance-validator.ts) measures a neighbour only when it overlaps the unit's span. Order:
 *  working space, rear, then the side with the lower coordinate first. An absent front is '+y'. */
function openRuleZone(cab: PlanCabinet): Rect[] {
  const x = cab.xM * M_TO_MM;
  const y = cab.yM * M_TO_MM;
  const w = cab.widthM * M_TO_MM;
  const d = cab.depthM * M_TO_MM;
  if (cab.front === '+x') {
    return [
      { x: x + w, y, w: WORKING_SPACE_MM, h: d },
      { x: x - MAINTENANCE_MM, y, w: MAINTENANCE_MM, h: d },
      { x, y: y - MAINTENANCE_MM, w, h: MAINTENANCE_MM },
      { x, y: y + d, w, h: MAINTENANCE_MM },
    ];
  }
  return [
    { x, y: y + d, w, h: WORKING_SPACE_MM },
    { x, y: y - MAINTENANCE_MM, w, h: MAINTENANCE_MM },
    { x: x - MAINTENANCE_MM, y, w: MAINTENANCE_MM, h: d },
    { x: x + w, y, w: MAINTENANCE_MM, h: d },
  ];
}

/** A unit's footprint in the input frame (mm). */
export function footprintMm(cab: PlanCabinet): Rect {
  return { x: cab.xM * M_TO_MM, y: cab.yM * M_TO_MM, w: cab.widthM * M_TO_MM, h: cab.depthM * M_TO_MM };
}

/** The unit's clearance zone in the input frame (mm): enclosed, its front working space (one rectangle); open rule,
 *  four arms (openRuleZone). */
export function clearanceZone(input: RoomPlanInputs, cab: PlanCabinet): Rect[] {
  return cab.enclosedFront ? [frontRegion(input, cab, cab.enclosedFront)] : openRuleZone(cab);
}

/** EBATT-780 (PRD S4-2, OD-4): the rectangles a unit hatches, input frame (mm). The zone is clipped to the room, then
 *  every footprint in `footprints` is subtracted (its own included), in zone order. A zone clipped to nothing gives []. */
export function clearanceHatchRects(input: RoomPlanInputs, cab: PlanCabinet, footprints: Rect[]): Rect[] {
  const room: Rect = { x: 0, y: 0, w: input.roomLengthM * M_TO_MM, h: input.roomWidthM * M_TO_MM };
  return subtractAll(clearanceZone(input, cab).flatMap((r) => clipRect(r, room) ?? []), footprints);
}
