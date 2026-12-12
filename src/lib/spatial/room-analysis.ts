/**
 * Room analysis engine for battery room spatial optimization.
 * Pure calculation — no D1, no KV, no external dependencies.
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { RoomDimensionsInput } from "./schemas";
import {
  ARRANGEMENT_THRESHOLDS,
  ROOM_CLEARANCES,
  IEEE_484,
  DEFAULT_BATTERY_DIMS,
} from "./constants";

export interface RoomAnalysisOptions {
  /** Battery rack width in meters (default: 0.6m). */
  batteryWidth?: number;
  /** Battery rack depth in meters (default: 0.4m). */
  batteryDepth?: number;
}

/**
 * Analyze a room's characteristics for battery placement.
 * Returns aspect ratio, usable area, recommended arrangement, and estimated max battery count.
 */
export function analyzeRoom(
  room: RoomDimensionsInput,
  options?: RoomAnalysisOptions,
): RoomAnalysis {
  const { length, width } = room;
  const batteryWidth = options?.batteryWidth ?? DEFAULT_BATTERY_DIMS.WIDTH;
  const batteryDepth = options?.batteryDepth ?? DEFAULT_BATTERY_DIMS.DEPTH;

  const longer = Math.max(length, width);
  const shorter = Math.min(length, width);
  const aspectRatio = round2(longer / shorter);
  const totalArea = round2(length * width);

  const usableArea = computeUsableArea(room);
  const recommendedArrangement = getArrangement(aspectRatio);
  const maxBatteryCount = estimateMaxBatteries(
    usableArea,
    batteryWidth,
    batteryDepth,
    shorter,
    longer,
  );

  return {
    aspectRatio,
    totalArea,
    usableArea,
    recommendedArrangement,
    maxBatteryCount,
  };
}

/** Compute usable area after subtracting perimeter clearances and obstacles. */
function computeUsableArea(room: RoomDimensionsInput): number {
  const perim = ROOM_CLEARANCES.PERIMETER;
  const usableLength = Math.max(0, room.length - 2 * perim);
  const usableWidth = Math.max(0, room.width - 2 * perim);
  let area = usableLength * usableWidth;

  for (const obs of room.obstacles) {
    area -= obs.width * obs.depth;
  }

  return round2(Math.max(0, area));
}

/** Determine recommended arrangement from room aspect ratio. */
function getArrangement(
  aspectRatio: number,
): RoomAnalysis["recommendedArrangement"] {
  if (aspectRatio > ARRANGEMENT_THRESHOLDS.LINEAR_MIN) return "LINEAR";
  if (aspectRatio >= ARRANGEMENT_THRESHOLDS.L_SHAPED_MIN) return "L_SHAPED";
  if (aspectRatio >= ARRANGEMENT_THRESHOLDS.U_SHAPED_MIN) return "U_SHAPED";
  return "ISLAND";
}

/**
 * Estimate maximum battery count using row-based packing.
 * Rows run along the longer dimension; rows stack in the shorter dimension.
 */
function estimateMaxBatteries(
  _usableArea: number,
  batteryWidth: number,
  batteryDepth: number,
  shorterDim: number,
  longerDim: number,
): number {
  const perim = ROOM_CLEARANCES.PERIMETER;
  const effectiveShorter = Math.max(0, shorterDim - 2 * perim);
  const effectiveLonger = Math.max(0, longerDim - 2 * perim);

  const rowDepth = batteryDepth + IEEE_484.WORKING_SPACE;
  if (rowDepth <= 0 || effectiveShorter <= 0) return 0;

  const numRows = Math.max(
    0,
    1 + Math.floor((effectiveShorter - rowDepth) / (rowDepth + IEEE_484.AISLE_WIDTH)),
  );

  const slotWidth = batteryWidth + IEEE_484.MAINTENANCE_ACCESS;
  const batteriesPerRow = slotWidth > 0 ? Math.floor(effectiveLonger / slotWidth) : 0;

  return numRows * batteriesPerRow;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}
