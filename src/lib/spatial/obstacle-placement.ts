/**
 * EBATT-623 (ENCLSRV, DP4): obstacle-aware floor placement. The floor engine places its slots uncapped, then
 * drops every slot a room obstacle overlaps, keeps the first `count` and renumbers them. Pure: no D1, no KV.
 */
import type { Obstacle } from "./schemas";
import type { BatteryPosition } from "./types";

/** An obstacle's floor rectangle (m): x/y from the room origin, width along x, depth along y. */
export type ObstacleRect = Pick<Obstacle, "x" | "y" | "width" | "depth">;

/** 1 mm: an overlap no longer than this on either axis is a touch, not a hit (wall-mount-rules.ts EPS_M). */
const OVERLAP_TOL_M = 0.001;

/**
 * Does the rackW × rackD slot at `p` overlap `o` by more than 1 mm on both axes?
 * @param p - The slot's minimum corner (m)
 * @param rackW - Slot extent along x (m)
 * @param rackD - Slot extent along y (m)
 * @param o - The obstacle's floor rectangle
 */
export function slotHitsObstacle(
  p: Pick<BatteryPosition, "x" | "y">, rackW: number, rackD: number, o: ObstacleRect,
): boolean {
  return Math.min(p.x + rackW, o.x + o.width) - Math.max(p.x, o.x) > OVERLAP_TOL_M
    && Math.min(p.y + rackD, o.y + o.depth) - Math.max(p.y, o.y) > OVERLAP_TOL_M;
}

/**
 * Drop every slot an obstacle hits, keep the first `count`, and renumber rackId/rackIndex in order.
 * rowIndex (and every other field, in its original key order) is kept.
 * @param positions - Slots in the engine's fill order
 * @param obstacles - Room obstacles to avoid
 * @param rackW - Slot extent along x (m)
 * @param rackD - Slot extent along y (m)
 * @param count - Maximum number of slots to keep
 */
export function avoidObstacles(
  positions: readonly BatteryPosition[], obstacles: readonly ObstacleRect[],
  rackW: number, rackD: number, count: number,
): BatteryPosition[] {
  return positions
    .filter((p) => !obstacles.some((o) => slotHitsObstacle(p, rackW, rackD, o)))
    .slice(0, count)
    .map((p, i) => ({ ...p, rackId: `rack-${i + 1}`, rackIndex: i }));
}
