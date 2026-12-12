/**
 * Pure-geometry half of clearance-validator.ts: wall clearances, inter-rack gaps, tier-stack
 * grouping and measurements, plus the violation factory. Moved verbatim in EBATT-811 Sprint 2
 * (amendment A5); no logic changed. Every value is deterministic and unit-tested through the
 * validator suite.
 */
import type { BatteryPlacement } from "./schemas";
import type { ClearanceViolation } from "./clearance-validator";
import { NEC_480, ROOM_CLEARANCES } from "./constants";

/** Wall clearances for a single placement (meters). */
export interface WallClearances {
  north: number;
  south: number;
  east: number;
  west: number;
}

export type Direction = "north" | "south" | "east" | "west";

/** Tier checks for one stack (original indices sorted by base elevation).
 *  Stacks are formed ONLY among placements carrying tierIndex — untiered
 *  placements never enter a stack, so existing callers see identical output. */
export function checkTierStack(
  placements: BatteryPlacement[],
  stack: number[],
  roomHeight: number,
  violations: ClearanceViolation[],
): void {
  // Tier-to-tier ventilation (NEC 480, 152 mm between battery top and tier above)
  for (let s = 1; s < stack.length; s++) {
    const below = placements[stack[s - 1]];
    const above = placements[stack[s]];
    const gap = (above.z ?? 0) - ((below.z ?? 0) + below.height);
    if (gap < NEC_480.VENTILATION_CLEARANCE - CLEARANCE_EPSILON) {
      violations.push(makeViolation("ventilation", "NEC-480", stack[s],
        above.label ?? `Rack ${stack[s] + 1}`,
        NEC_480.VENTILATION_CLEARANCE, gap, "between_tiers",
        `Increase tier pitch: tier ${above.tierIndex ?? s} leaves ${gapMm(NEC_480.VENTILATION_CLEARANCE, Math.max(0, gap))}mm too little ventilation`));
    }
  }
  // Top-of-stack maintenance reach / overhead (IEEE 484 room guidance, 2.1 m)
  const topIdx = stack[stack.length - 1];
  const top = placements[topIdx];
  const overhead = roomHeight - ((top.z ?? 0) + top.height);
  if (overhead < ROOM_CLEARANCES.OVERHEAD - CLEARANCE_EPSILON) {
    violations.push(makeViolation("overhead", "IEEE-484", topIdx,
      top.label ?? `Rack ${topIdx + 1}`,
      ROOM_CLEARANCES.OVERHEAD, overhead, "overhead",
      `Top tier leaves ${(Math.max(0, overhead) * 1000).toFixed(0)}mm overhead; ${(ROOM_CLEARANCES.OVERHEAD * 1000).toFixed(0)}mm required for maintenance reach`));
  }
}

/** Group tierIndex-carrying placements into stacks of original indices,
 *  keyed by shared footprint origin (|Δx|, |Δy| < FOOTPRINT_TOLERANCE vs the
 *  first-seen member). Members sort by base elevation ascending with
 *  deterministic tie-breaks (tierIndex, then original index), so stack[0]
 *  is the lowest tier and stack[length - 1] the top. A tierIndex-carrying
 *  placement with a unique footprint forms a 1-member stack: no tier-gap
 *  iterations, but the top-of-stack overhead check still applies. */
export function formTierStacks(placements: BatteryPlacement[]): number[][] {
  const stacks: number[][] = [];
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    if (p.tierIndex == null) continue;
    const stack = stacks.find((s) => {
      const anchor = placements[s[0]];
      return Math.abs(anchor.x - p.x) < FOOTPRINT_TOLERANCE &&
        Math.abs(anchor.y - p.y) < FOOTPRINT_TOLERANCE;
    });
    if (stack) stack.push(i);
    else stacks.push([i]);
  }
  for (const stack of stacks) {
    stack.sort((a, b) =>
      ((placements[a].z ?? 0) - (placements[b].z ?? 0)) ||
      ((placements[a].tierIndex ?? 0) - (placements[b].tierIndex ?? 0)) ||
      (a - b));
  }
  return stacks;
}

// --- Helpers ---

export function computeWallClearances(
  p: BatteryPlacement, roomLength: number, roomWidth: number,
): WallClearances {
  return {
    north: roomWidth - (p.y + p.depth),
    south: p.y,
    east: roomLength - (p.x + p.width),
    west: p.x,
  };
}

export function sortedDirections(wc: WallClearances): { dir: Direction; clearance: number }[] {
  return [
    { dir: "north" as const, clearance: wc.north },
    { dir: "south" as const, clearance: wc.south },
    { dir: "east" as const, clearance: wc.east },
    { dir: "west" as const, clearance: wc.west },
  ].sort((a, b) => b.clearance - a.clearance);
}

/** Tolerance for detecting same-row/column placement (10mm). */
const SAME_ROW_TOLERANCE = 0.01;

/** Floating-point tolerance for clearance comparisons (1mm). */
export const CLEARANCE_EPSILON = 0.001;

/** Tolerance for same-footprint (stacked-tier) detection, meters
 *  (judgement: mirrors SAME_ROW_TOLERANCE, above). */
const FOOTPRINT_TOLERANCE = 0.01;

/** Check if two placements share a row (same Y) or column (same X). */
function areSameRowOrColumn(a: BatteryPlacement, b: BatteryPlacement): boolean {
  return Math.abs(a.y - b.y) < SAME_ROW_TOLERANCE || Math.abs(a.x - b.x) < SAME_ROW_TOLERANCE;
}

/**
 * Compute minimum inter-rack gaps, split by same-row vs cross-row.
 * Same-row: racks sharing a coordinate (side-by-side, need maintenance access).
 * Cross-row: racks in different rows/columns (forming an aisle, need full aisle width).
 */
export function computeInterRackGaps(
  placements: BatteryPlacement[], index: number,
): { sameRow: number; crossRow: number } {
  const p = placements[index];
  let sameRow = Infinity;
  let crossRow = Infinity;

  for (let i = 0; i < placements.length; i++) {
    if (i === index) continue;
    const o = placements[i];
    const xOverlap = !(p.x + p.width <= o.x || o.x + o.width <= p.x);
    const yOverlap = !(p.y + p.depth <= o.y || o.y + o.depth <= p.y);
    const sameGroup = areSameRowOrColumn(p, o);

    if (xOverlap) {
      const yGap = Math.max(o.y - (p.y + p.depth), p.y - (o.y + o.depth));
      if (yGap >= 0) {
        if (sameGroup) sameRow = Math.min(sameRow, yGap);
        else crossRow = Math.min(crossRow, yGap);
      }
    }
    if (yOverlap) {
      const xGap = Math.max(o.x - (p.x + p.width), p.x - (o.x + o.width));
      if (xGap >= 0) {
        if (sameGroup) sameRow = Math.min(sameRow, xGap);
        else crossRow = Math.min(crossRow, xGap);
      }
    }
  }

  return { sameRow, crossRow };
}

export function computeGlobalMinFrontClearance(
  placements: BatteryPlacement[], roomLength: number, roomWidth: number,
): number {
  let min = Infinity;
  for (const p of placements) {
    const wc = computeWallClearances(p, roomLength, roomWidth);
    const maxDir = Math.max(wc.north, wc.south, wc.east, wc.west);
    min = Math.min(min, maxDir);
  }
  return min === Infinity ? 0 : min;
}

export function computeGlobalMinSideClearance(
  placements: BatteryPlacement[], roomLength: number, roomWidth: number,
): number {
  let min = Infinity;
  for (const p of placements) {
    const wc = computeWallClearances(p, roomLength, roomWidth);
    const sorted = [wc.north, wc.south, wc.east, wc.west].sort((a, b) => a - b);
    min = Math.min(min, sorted[0]);
  }
  return min === Infinity ? 0 : min;
}

export function computeOverhead(placements: BatteryPlacement[], roomHeight: number): number {
  // Tier-aware: top of a unit is its base elevation plus its height.
  // z absent ⇒ 0, so untiered inputs are unchanged (EBATT-299).
  return roomHeight - Math.max(...placements.map((p) => (p.z ?? 0) + p.height));
}

export function makeViolation(
  type: ClearanceViolation["type"],
  standard: ClearanceViolation["standard"],
  index: number, label: string,
  required: number, actual: number,
  direction: ClearanceViolation["direction"],
  suggestion: string,
): ClearanceViolation {
  return { type, standard, placementIndex: index, placementLabel: label,
    requiredClearance: required, actualClearance: r3(actual), direction, suggestion };
}

export function gapMm(required: number, actual: number): string {
  return ((required - actual) * 1000).toFixed(0);
}

export function r1(n: number): number { return Math.round(n * 10) / 10; }
export function r3(n: number): number { return Math.round(n * 1000) / 1000; }
