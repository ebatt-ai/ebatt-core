/**
 * Placement half of the greedy row/arrangement layout engine, moved verbatim from
 * `layout-optimizer.ts` in EBATT-811 Sprint 3 (amendment A5). EBATT-811 adds the NEC
 * Condition parameter to each function so wall spacing follows the requested Condition.
 * Pure: no D1, no KV, no external dependencies.
 */
import type { RoomAnalysis } from "../../../generated/types";
import type { RoomDimensionsInput } from "./schemas";
import type { BatteryPosition } from "./types";
import {
  IEEE_484, NEC_110_26_A1, getNec480WorkingSpace, type NecCondition,
} from "./constants";

/**
 * Get effective wall offset based on system voltage and NEC Condition.
 * Uses the larger of IEEE 484 working space and NEC 480 voltage-based requirement. Above 1000 V
 * the NEC lookup is null (A2), so the 601-1000 V cell at the requested Condition is used as
 * conservative placeholder spacing so a layout never gets tighter as voltage rises; it is never
 * presented as an NEC requirement.
 */
export function getEffectiveWallOffset(systemVoltage: number, condition: NecCondition): number {
  return Math.max(IEEE_484.WORKING_SPACE,
    getNec480WorkingSpace(systemVoltage, condition) ?? NEC_110_26_A1.BAND_601_1000[condition]);
}

/**
 * Place batteries based on arrangement type.
 * Returns up to batteryCount positions.
 */
export function placeByArrangement(
  arrangement: RoomAnalysis["recommendedArrangement"],
  room: RoomDimensionsInput,
  rackW: number,
  rackD: number,
  maxCount: number,
  spacingMultiplier: number,
  systemVoltage: number,
  condition: NecCondition,
): BatteryPosition[] {
  switch (arrangement) {
    case "LINEAR":
      return placeSingleRow(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
    case "L_SHAPED":
      return placeLShape(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
    case "U_SHAPED":
      return placeUShape(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
    case "ISLAND":
      return placeDoubleRow(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
    default:
      return placeSingleRow(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
  }
}

/** Place batteries in a single row along the longer wall. */
function placeSingleRow(
  room: RoomDimensionsInput,
  rackW: number,
  rackD: number,
  maxCount: number,
  spacingMultiplier: number,
  systemVoltage: number,
  condition: NecCondition,
): BatteryPosition[] {
  const wallOffset = getEffectiveWallOffset(systemVoltage, condition);
  const gap = IEEE_484.MAINTENANCE_ACCESS * spacingMultiplier;
  const startX = wallOffset;
  const startY = wallOffset;
  const availableLength = room.length - 2 * wallOffset;
  const slotWidth = rackW + gap;

  if (slotWidth <= 0 || availableLength <= 0) return [];

  const maxPerRow = Math.floor((availableLength + gap) / slotWidth);
  const count = Math.min(maxCount, maxPerRow);
  const positions: BatteryPosition[] = [];

  for (let i = 0; i < count; i++) {
    positions.push({
      x: round3(startX + i * slotWidth),
      y: round3(startY),
      z: 0,
      rackId: `rack-${i + 1}`,
      rackIndex: i,
      rowIndex: 0,
    });
  }

  return positions;
}

/** Place batteries in two parallel rows with aisle between. */
function placeDoubleRow(
  room: RoomDimensionsInput,
  rackW: number,
  rackD: number,
  maxCount: number,
  spacingMultiplier: number,
  systemVoltage: number,
  condition: NecCondition,
): BatteryPosition[] {
  const wallOffset = getEffectiveWallOffset(systemVoltage, condition);
  const gap = IEEE_484.MAINTENANCE_ACCESS * spacingMultiplier;
  const aisleWidth = IEEE_484.AISLE_WIDTH;
  const startX = wallOffset;
  const row1Y = wallOffset;
  const row2Y = row1Y + rackD + aisleWidth;

  // Check if second row fits in room width
  if (row2Y + rackD + wallOffset > room.width) {
    return placeSingleRow(room, rackW, rackD, maxCount, spacingMultiplier, systemVoltage, condition);
  }

  const availableLength = room.length - 2 * wallOffset;
  const slotWidth = rackW + gap;
  if (slotWidth <= 0 || availableLength <= 0) return [];

  const maxPerRow = Math.floor((availableLength + gap) / slotWidth);
  const positions: BatteryPosition[] = [];
  let placed = 0;

  // Row 1
  for (let i = 0; i < maxPerRow && placed < maxCount; i++) {
    positions.push({
      x: round3(startX + i * slotWidth),
      y: round3(row1Y),
      z: 0,
      rackId: `rack-${placed + 1}`,
      rackIndex: placed,
      rowIndex: 0,
    });
    placed++;
  }

  // Row 2
  for (let i = 0; i < maxPerRow && placed < maxCount; i++) {
    positions.push({
      x: round3(startX + i * slotWidth),
      y: round3(row2Y),
      z: 0,
      rackId: `rack-${placed + 1}`,
      rackIndex: placed,
      rowIndex: 1,
    });
    placed++;
  }

  return positions;
}

/** Place batteries in L-shape: rows on south wall + east wall (perpendicular). */
function placeLShape(
  room: RoomDimensionsInput,
  rackW: number,
  rackD: number,
  maxCount: number,
  spacingMultiplier: number,
  systemVoltage: number,
  condition: NecCondition,
): BatteryPosition[] {
  const wallOffset = getEffectiveWallOffset(systemVoltage, condition);
  const gap = IEEE_484.MAINTENANCE_ACCESS * spacingMultiplier;
  const positions: BatteryPosition[] = [];
  let placed = 0;

  // East wall column X position (calculated first to reserve space for south leg)
  const eastX = room.length - wallOffset - rackW;

  // Leg 1: South wall row (along X axis)
  // Reserve aisle gap between south leg end and east leg for IEEE 484 maintenance access
  const southY = wallOffset;
  const availableLengthX = eastX - IEEE_484.AISLE_WIDTH - wallOffset;
  const slotWidthX = rackW + gap;
  if (slotWidthX > 0 && availableLengthX > 0) {
    const maxPerRow = Math.floor((availableLengthX + gap) / slotWidthX);
    for (let i = 0; i < maxPerRow && placed < maxCount; i++) {
      positions.push({
        x: round3(wallOffset + i * slotWidthX),
        y: round3(southY),
        z: 0,
        rackId: `rack-${placed + 1}`,
        rackIndex: placed,
        rowIndex: 0,
      });
      placed++;
    }
  }

  // Leg 2: East wall column (along Y axis, perpendicular)
  const slotDepthY = rackD + gap;
  if (eastX >= wallOffset && slotDepthY > 0) {
    const startY = southY + rackD + IEEE_484.AISLE_WIDTH;
    const endY = room.width - wallOffset - rackD;
    const usableY = endY - startY;
    if (usableY > 0) {
      const maxPerCol = Math.floor((usableY + gap) / slotDepthY);
      for (let i = 0; i < maxPerCol && placed < maxCount; i++) {
        positions.push({
          x: round3(eastX),
          y: round3(startY + i * slotDepthY),
          z: 0,
          rackId: `rack-${placed + 1}`,
          rackIndex: placed,
          rowIndex: 1,
        });
        placed++;
      }
    }
  }

  return positions;
}

/** Place batteries in U-shape: rows on south, east, and north walls. */
function placeUShape(
  room: RoomDimensionsInput,
  rackW: number,
  rackD: number,
  maxCount: number,
  spacingMultiplier: number,
  systemVoltage: number,
  condition: NecCondition,
): BatteryPosition[] {
  const wallOffset = getEffectiveWallOffset(systemVoltage, condition);
  const gap = IEEE_484.MAINTENANCE_ACCESS * spacingMultiplier;
  const positions: BatteryPosition[] = [];
  let placed = 0;

  // South wall row (along X axis, at bottom)
  const southY = wallOffset;
  const availableLengthX = room.length - 2 * wallOffset;
  const slotWidthX = rackW + gap;
  if (slotWidthX > 0 && availableLengthX > 0) {
    const maxPerRow = Math.floor((availableLengthX + gap) / slotWidthX);
    for (let i = 0; i < maxPerRow && placed < maxCount; i++) {
      positions.push({
        x: round3(wallOffset + i * slotWidthX),
        y: round3(southY),
        z: 0,
        rackId: `rack-${placed + 1}`,
        rackIndex: placed,
        rowIndex: 0,
      });
      placed++;
    }
  }

  // East wall row (along Y axis, at right side)
  const eastX = room.length - wallOffset - rackW;
  const slotDepthY = rackD + gap;
  if (eastX >= wallOffset && slotDepthY > 0) {
    const startY = southY + rackD + IEEE_484.AISLE_WIDTH;
    const endY = room.width - wallOffset - rackD;
    const usableY = endY - startY;
    if (usableY > 0) {
      const maxPerCol = Math.floor((usableY + gap) / slotDepthY);
      for (let i = 0; i < maxPerCol && placed < maxCount; i++) {
        positions.push({
          x: round3(eastX),
          y: round3(startY + i * slotDepthY),
          z: 0,
          rackId: `rack-${placed + 1}`,
          rackIndex: placed,
          rowIndex: 1,
        });
        placed++;
      }
    }
  }

  // North wall row (along X axis, at top)
  const northY = room.width - wallOffset - rackD;
  if (northY >= southY + rackD + IEEE_484.AISLE_WIDTH) {
    const maxPerRow = slotWidthX > 0 ? Math.floor((availableLengthX + gap) / slotWidthX) : 0;
    for (let i = 0; i < maxPerRow && placed < maxCount; i++) {
      positions.push({
        x: round3(wallOffset + i * slotWidthX),
        y: round3(northY),
        z: 0,
        rackId: `rack-${placed + 1}`,
        rackIndex: placed,
        rowIndex: 2,
      });
      placed++;
    }
  }

  return positions;
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
