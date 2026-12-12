/**
 * Pure computation module for battery system single-line diagram layout.
 * Converts IEEE 485 sizing results to positioned SLD element descriptors.
 * No @react-pdf imports — this module is testable in isolation.
 *
 * Layout is vertical (top to bottom):
 *   DC bus bar → disconnect switch → battery string → circuit breaker → charger → ground
 *
 * EBATT-045 Sprint 2.
 */
import { getBatteryStringHeight, getBatteryTypeLabel } from './sld-symbols';

/** A4 portrait page dimensions in points. */
const PAGE_WIDTH = 595;
const PAGE_HEIGHT = 842;
const PAGE_MARGIN = 60;

/** Drawing area within the page. */
const DRAW_WIDTH = PAGE_WIDTH - PAGE_MARGIN * 2;
const DRAW_HEIGHT = PAGE_HEIGHT - PAGE_MARGIN * 2 - 120; // extra for header/footer/notes

/** Centerline X for the single-line path. */
const CENTER_X = DRAW_WIDTH / 2;

/** Element sizing constants. */
const BUS_BAR_LENGTH = 200;
const CELL_WIDTH = 30;
const CELL_HEIGHT = 14;
const CELL_GAP = 2;
const SWITCH_SIZE = 24;
const BREAKER_WIDTH = 28;
const BREAKER_HEIGHT = 28;
const CHARGER_SIZE = 40;
const GROUND_SIZE = 24;

/** Vertical spacing between elements. */
const ELEMENT_SPACING = 16;

/** Input parameters for SLD layout computation. */
export interface SLDLayoutInput {
  systemVoltage: number;
  batteryType: string;
  cellsInSeries: number;
  stringCapacity: number;
  requiredCellCapacity: number;
  peakCurrent: number;
  avgCurrent: number;
}

/** Positioned element descriptor. */
export interface SLDElement {
  type: 'busBar' | 'disconnectSwitch' | 'batteryString' | 'circuitBreaker' | 'charger' | 'ground';
  x: number;
  y: number;
  width: number;
  height: number;
  label: string;
}

/** Connecting line between elements. */
export interface SLDConnection {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

/** Annotation text positioned beside the diagram. */
export interface SLDAnnotation {
  x: number;
  y: number;
  label: string;
  value: string;
}

/** Complete SLD layout result. */
export interface SLDLayout {
  elements: SLDElement[];
  connections: SLDConnection[];
  annotations: SLDAnnotation[];
  batteryTypeLabel: string;
  svgWidth: number;
  svgHeight: number;
  startY: number;
}

/**
 * Compute the SLD layout from IEEE 485 sizing results.
 * Returns positioned elements, connecting lines, and annotations.
 */
export function computeSLDLayout(input: SLDLayoutInput): SLDLayout {
  const elements: SLDElement[] = [];
  const connections: SLDConnection[] = [];
  const batteryTypeLabel = getBatteryTypeLabel(input.batteryType);

  // Calculate battery string height first to determine total layout height
  const batteryHeight = getBatteryStringHeight(input.cellsInSeries, CELL_HEIGHT, CELL_GAP);

  // Calculate total required height for all elements
  const totalElementsHeight =
    8 +                  // bus bar height
    ELEMENT_SPACING +
    SWITCH_SIZE +        // disconnect switch
    ELEMENT_SPACING +
    batteryHeight +      // battery string
    ELEMENT_SPACING +
    BREAKER_HEIGHT +     // circuit breaker
    ELEMENT_SPACING +
    CHARGER_SIZE * 0.75 + // charger
    ELEMENT_SPACING +
    GROUND_SIZE * 0.6;  // ground symbol

  // Start Y: center the diagram vertically in available drawing area
  const startY = Math.max(20, (DRAW_HEIGHT - totalElementsHeight) / 2);
  let currentY = startY;

  // Element center X (all elements align to the center vertical line)
  const elementCenterX = CENTER_X;

  // 1. DC Bus Bar
  const busBarX = elementCenterX - BUS_BAR_LENGTH / 2;
  elements.push({
    type: 'busBar',
    x: busBarX,
    y: currentY,
    width: BUS_BAR_LENGTH,
    height: 8,
    label: `${input.systemVoltage}V DC`,
  });
  const busBarBottomY = currentY + 4; // center of bus bar
  currentY += 8 + ELEMENT_SPACING;

  // Connection: bus bar to disconnect switch
  connections.push({
    x1: elementCenterX, y1: busBarBottomY + 4,
    x2: elementCenterX, y2: currentY,
  });

  // 2. Disconnect Switch
  const switchX = elementCenterX - SWITCH_SIZE / 2;
  elements.push({
    type: 'disconnectSwitch',
    x: switchX,
    y: currentY,
    width: SWITCH_SIZE,
    height: SWITCH_SIZE,
    label: 'Disconnect',
  });
  const switchBottomY = currentY + SWITCH_SIZE;
  currentY += SWITCH_SIZE + ELEMENT_SPACING;

  // Connection: disconnect switch to battery string
  connections.push({
    x1: elementCenterX, y1: switchBottomY,
    x2: elementCenterX, y2: currentY,
  });

  // 3. Battery String
  const batteryX = elementCenterX - CELL_WIDTH / 2;
  elements.push({
    type: 'batteryString',
    x: batteryX,
    y: currentY,
    width: CELL_WIDTH,
    height: batteryHeight,
    label: `${input.cellsInSeries} cells`,
  });
  const batteryBottomY = currentY + batteryHeight;
  currentY += batteryHeight + ELEMENT_SPACING;

  // Connection: battery string to circuit breaker
  connections.push({
    x1: elementCenterX, y1: batteryBottomY,
    x2: elementCenterX, y2: currentY,
  });

  // 4. Circuit Breaker
  const breakerX = elementCenterX - BREAKER_WIDTH / 2;
  elements.push({
    type: 'circuitBreaker',
    x: breakerX,
    y: currentY,
    width: BREAKER_WIDTH,
    height: BREAKER_HEIGHT,
    label: 'Main CB',
  });
  const breakerBottomY = currentY + BREAKER_HEIGHT;
  currentY += BREAKER_HEIGHT + ELEMENT_SPACING;

  // Connection: circuit breaker to charger
  connections.push({
    x1: elementCenterX, y1: breakerBottomY,
    x2: elementCenterX, y2: currentY,
  });

  // 5. Charger
  const chargerX = elementCenterX - CHARGER_SIZE / 2;
  const chargerHeight = CHARGER_SIZE * 0.75;
  elements.push({
    type: 'charger',
    x: chargerX,
    y: currentY,
    width: CHARGER_SIZE,
    height: chargerHeight,
    label: `Charger (${input.peakCurrent.toFixed(0)}A)`,
  });
  const chargerBottomY = currentY + chargerHeight;
  currentY += chargerHeight + ELEMENT_SPACING;

  // Connection: charger to ground
  connections.push({
    x1: elementCenterX, y1: chargerBottomY,
    x2: elementCenterX, y2: currentY,
  });

  // 6. Ground Symbol
  const groundX = elementCenterX - GROUND_SIZE / 2;
  elements.push({
    type: 'ground',
    x: groundX,
    y: currentY,
    width: GROUND_SIZE,
    height: GROUND_SIZE * 0.6,
    label: '',
  });

  // Annotations (right side of diagram)
  const annotationX = elementCenterX + BUS_BAR_LENGTH / 2 + 30;
  const annotations = buildAnnotations(input, annotationX, startY, batteryTypeLabel);

  return {
    elements,
    connections,
    annotations,
    batteryTypeLabel,
    svgWidth: DRAW_WIDTH,
    svgHeight: DRAW_HEIGHT,
    startY,
  };
}

/** Build annotation list positioned along the right side. */
function buildAnnotations(
  input: SLDLayoutInput,
  x: number,
  startY: number,
  batteryTypeLabel: string
): SLDAnnotation[] {
  const lineHeight = 16;
  let y = startY + 10;
  const annotations: SLDAnnotation[] = [];

  const items: Array<{ label: string; value: string }> = [
    { label: 'System Voltage', value: `${input.systemVoltage}V DC` },
    { label: 'Battery Type', value: batteryTypeLabel },
    { label: 'Cells in Series', value: String(input.cellsInSeries) },
    { label: 'String Capacity', value: `${input.stringCapacity.toFixed(0)} Ah` },
    { label: 'Cell Capacity (req)', value: `${input.requiredCellCapacity.toFixed(0)} Ah` },
    { label: 'Peak Current', value: `${input.peakCurrent.toFixed(1)} A` },
    { label: 'Average Current', value: `${input.avgCurrent.toFixed(1)} A` },
  ];

  for (const item of items) {
    annotations.push({ x, y, label: item.label, value: item.value });
    y += lineHeight;
  }

  return annotations;
}

/** Exported constants for test assertions. */
export const SLD_CONSTANTS = {
  PAGE_WIDTH,
  PAGE_HEIGHT,
  PAGE_MARGIN,
  DRAW_WIDTH,
  DRAW_HEIGHT,
  CENTER_X,
  BUS_BAR_LENGTH,
  CELL_WIDTH,
  CELL_HEIGHT,
  CELL_GAP,
  SWITCH_SIZE,
  BREAKER_WIDTH,
  BREAKER_HEIGHT,
  CHARGER_SIZE,
  GROUND_SIZE,
  ELEMENT_SPACING,
} as const;
