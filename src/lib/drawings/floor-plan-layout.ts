/**
 * Pure computation module for floor plan PDF layout.
 * Converts spatial engine data (meters) to @react-pdf SVG coordinates (points).
 * No @react-pdf imports — this module is testable in isolation.
 *
 * EBATT-045 Sprint 1.
 */
import type { BatteryPosition } from '../spatial/types';
import type { ClearanceViolation } from '../spatial/clearance-validator';
import { IEEE_484 } from '../spatial/constants';

/** PDF page dimensions in points (A4 landscape). */
const PAGE_WIDTH = 842; // A4 landscape width in points
const PAGE_HEIGHT = 595; // A4 landscape height in points
const PAGE_MARGIN = 60;  // margins for header/footer/legend
const DRAWING_MARGIN = 30; // padding within the drawing area

/** Available drawing area in points. */
const DRAW_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2 - DRAWING_MARGIN * 2;
const DRAW_HEIGHT = PAGE_HEIGHT - PAGE_MARGIN * 2 - DRAWING_MARGIN * 2 - 60; // extra 60 for header

/** Scaled rectangle representing a positioned element. */
export interface ScaledRect {
  x: number; y: number; width: number; height: number;
}

/** Cabinet rectangle with compliance status and label. */
export interface CabinetRect extends ScaledRect {
  rackId: string;
  rackIndex: number;
  isCompliant: boolean;
}

/** Clearance zone with IEEE 484 dimension labels. */
export interface ClearanceZoneRect extends ScaledRect {
  rackId: string;
  labels: { text: string; position: 'top' | 'bottom' | 'left' | 'right' }[];
}

/** Dimension annotation with leader lines. */
export interface DimensionAnnotation {
  x1: number; y1: number;
  x2: number; y2: number;
  label: string;
  side: 'top' | 'bottom' | 'left' | 'right';
}

/** Scale bar properties. */
export interface ScaleBarInfo {
  x: number; y: number;
  lengthPt: number;
  lengthM: number;
}

/** Complete floor plan layout ready for PDF rendering. */
export interface FloorPlanLayout {
  scale: number;
  roomRect: ScaledRect;
  offsetX: number;
  offsetY: number;
  cabinets: CabinetRect[];
  clearanceZones: ClearanceZoneRect[];
  dimensions: DimensionAnnotation[];
  scaleBar: ScaleBarInfo;
  roomLengthM: number;
  roomWidthM: number;
  rackWidthM: number;
  rackDepthM: number;
}

/** Input for floor plan computation. */
export interface FloorPlanInput {
  room: { length: number; width: number };
  positions: BatteryPosition[];
  rackWidth: number;
  rackDepth: number;
  violations: ClearanceViolation[];
}

/**
 * Compute uniform scale factor to fit room within drawing area.
 * Preserves aspect ratio — room is centered in available space.
 */
export function computeScale(
  roomLengthM: number,
  roomWidthM: number
): { scale: number; offsetX: number; offsetY: number } {
  // Guard against zero/negative/NaN room dimensions
  const safeLength = Number.isFinite(roomLengthM) && roomLengthM > 0 ? roomLengthM : 1;
  const safeWidth = Number.isFinite(roomWidthM) && roomWidthM > 0 ? roomWidthM : 1;
  const scaleX = DRAW_WIDTH / safeLength;
  const scaleY = DRAW_HEIGHT / safeWidth;
  const scale = Math.min(scaleX, scaleY);

  // Center the room in the drawing area
  const scaledWidth = safeLength * scale;
  const scaledHeight = safeWidth * scale;
  const offsetX = PAGE_MARGIN + DRAWING_MARGIN + (DRAW_WIDTH - scaledWidth) / 2;
  const offsetY = PAGE_MARGIN + DRAWING_MARGIN + 60 + (DRAW_HEIGHT - scaledHeight) / 2;

  return { scale, offsetX, offsetY };
}

/**
 * Convert cabinet positions from meters to PDF points.
 * Marks each cabinet as compliant or non-compliant based on violations.
 */
export function computeCabinetRects(
  positions: BatteryPosition[],
  rackWidth: number,
  rackDepth: number,
  violations: ClearanceViolation[],
  scale: number
): CabinetRect[] {
  return positions.map((pos) => {
    const vCount = violations.filter(
      (v) => v.placementIndex === pos.rackIndex
    ).length;

    return {
      x: pos.x * scale,
      y: pos.y * scale,
      width: rackWidth * scale,
      height: rackDepth * scale,
      rackId: pos.rackId,
      rackIndex: pos.rackIndex,
      isCompliant: vCount === 0,
    };
  });
}

/**
 * Compute clearance zone rectangles for each cabinet.
 * Uses IEEE 484 working space (front) and maintenance access (sides/rear).
 */
export function computeClearanceZones(
  positions: BatteryPosition[],
  rackWidth: number,
  rackDepth: number,
  scale: number
): ClearanceZoneRect[] {
  const workingSpace = IEEE_484.WORKING_SPACE;
  const maintenanceAccess = IEEE_484.MAINTENANCE_ACCESS;

  return positions.map((pos) => {
    const zoneX = (pos.x - maintenanceAccess) * scale;
    const zoneY = (pos.y - maintenanceAccess) * scale;
    const zoneW = (rackWidth + maintenanceAccess * 2) * scale;
    const zoneH = (rackDepth + workingSpace + maintenanceAccess) * scale;

    return {
      x: zoneX,
      y: zoneY,
      width: zoneW,
      height: zoneH,
      rackId: pos.rackId,
      labels: [
        {
          text: `${(workingSpace * 1000).toFixed(0)}mm`,
          position: 'bottom' as const,
        },
        {
          text: `${(maintenanceAccess * 1000).toFixed(0)}mm`,
          position: 'left' as const,
        },
      ],
    };
  });
}

/**
 * Compute dimension annotations for room walls.
 * Placed outside the room outline with leader lines.
 */
export function computeDimensionAnnotations(
  roomLengthM: number,
  roomWidthM: number,
  scale: number
): DimensionAnnotation[] {
  const roomW = roomLengthM * scale;
  const roomH = roomWidthM * scale;
  const offset = 20; // points offset from room edge

  return [
    // Top wall — room length
    {
      x1: 0,
      y1: -offset,
      x2: roomW,
      y2: -offset,
      label: `${roomLengthM.toFixed(1)}m`,
      side: 'top' as const,
    },
    // Left wall — room width
    {
      x1: -offset,
      y1: 0,
      x2: -offset,
      y2: roomH,
      label: `${roomWidthM.toFixed(1)}m`,
      side: 'left' as const,
    },
  ];
}

/**
 * Compute a scale reference bar.
 * Picks a round meter value that fits nicely (1m, 2m, or 5m).
 */
export function computeScaleBar(
  scale: number,
  roomLengthM: number
): ScaleBarInfo {
  // Pick scale bar length: ~15-25% of room length, rounded to nice value
  const targetM = roomLengthM * 0.2;
  let barM: number;

  if (targetM <= 1) barM = 1;
  else if (targetM <= 2.5) barM = 2;
  else if (targetM <= 7.5) barM = 5;
  else barM = 10;

  // Clamp to actual room size
  barM = Math.min(barM, Math.floor(roomLengthM));
  if (barM < 1) barM = 1;

  const barPt = barM * scale;

  return {
    x: 0,
    y: 0, // Caller positions it
    lengthPt: barPt,
    lengthM: barM,
  };
}

/**
 * Compute complete floor plan layout from spatial engine data.
 * Main entry point — pure function, no side effects.
 */
export function computeFloorPlanLayout(input: FloorPlanInput): FloorPlanLayout {
  const { room, positions, rackWidth, rackDepth, violations } = input;

  const { scale, offsetX, offsetY } = computeScale(room.length, room.width);

  const roomRect: ScaledRect = {
    x: 0,
    y: 0,
    width: room.length * scale,
    height: room.width * scale,
  };

  const cabinets = computeCabinetRects(
    positions, rackWidth, rackDepth, violations, scale
  );

  const clearanceZones = computeClearanceZones(
    positions, rackWidth, rackDepth, scale
  );

  const dimensions = computeDimensionAnnotations(
    room.length, room.width, scale
  );

  const scaleBar = computeScaleBar(scale, room.length);

  return {
    scale,
    roomRect,
    offsetX,
    offsetY,
    cabinets,
    clearanceZones,
    dimensions,
    scaleBar,
    roomLengthM: room.length,
    roomWidthM: room.width,
    rackWidthM: rackWidth,
    rackDepthM: rackDepth,
  };
}
