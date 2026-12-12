/**
 * Container Layout Calculator (EBATT-054 Sprint 3, Phase 1).
 *
 * Computes 2D positions for pallets within ISO containers and
 * battery grid layout within each pallet. The containerizer
 * (EBATT-042) computes *counts*; this module computes *positions*
 * for visual rendering in PDF and SVG.
 */

import type {
  BatteryDimensions,
  ContainerLoadResult,
  ContainerType,
  PalletType,
} from '@/lib/logistics/types';
import { CONTAINER_SPECS, PALLET_SPECS, PALLETS_PER_CONTAINER } from '@/lib/logistics/constants';

/** 2D position of a pallet within a container (top-down view, mm). */
export interface PalletPosition {
  /** Pallet index (0-based). */
  index: number;
  /** X offset from container left wall (mm). */
  xMm: number;
  /** Y offset from container front wall (mm). */
  yMm: number;
  /** Pallet footprint width in this orientation (mm). */
  widthMm: number;
  /** Pallet footprint length in this orientation (mm). */
  lengthMm: number;
  /** Whether the pallet is rotated 90° from its natural orientation. */
  rotated: boolean;
}

/** Battery grid arrangement within a single pallet layer. */
export interface BatteryGridInfo {
  /** Number of battery columns (across pallet width). */
  columns: number;
  /** Number of battery rows (along pallet length). */
  rows: number;
  /** Batteries per single layer. */
  perLayerCount: number;
  /** Number of stacking levels. */
  stackingLevels: number;
  /** Total batteries on this pallet. */
  totalPerPallet: number;
  /** Whether batteries are rotated 90° for better fit. */
  batteriesRotated: boolean;
}

/** Full container layout result. */
export interface ContainerLayoutResult {
  /** Container type used. */
  containerType: ContainerType;
  /** Container internal dimensions (mm). */
  containerWidthMm: number;
  containerLengthMm: number;
  /** Pallet positions within one container. */
  palletPositions: PalletPosition[];
  /** Battery grid info (same for all pallets). */
  batteryGrid: BatteryGridInfo;
  /** Number of containers needed. */
  containersRequired: number;
  /** Pallets loaded in last container (may be fewer). */
  palletsInLastContainer: number;
}

/**
 * Place pallets in a single column with one orientation.
 * Returns positions and the width consumed by this column.
 */
function placeColumn(
  palletW: number,
  palletL: number,
  containerLengthMm: number,
  xStart: number,
  rotated: boolean,
  startIndex: number,
  maxCount: number
): { positions: PalletPosition[]; widthUsed: number } {
  const positions: PalletPosition[] = [];
  let yOffset = 0;
  let placed = 0;

  while (placed < maxCount && yOffset + palletL <= containerLengthMm) {
    positions.push({
      index: startIndex + placed,
      xMm: xStart,
      yMm: yOffset,
      widthMm: palletW,
      lengthMm: palletL,
      rotated,
    });
    placed++;
    yOffset += palletL;
  }

  return { positions, widthUsed: palletW };
}

/**
 * Try a mixed two-zone layout: zone A uses one orientation, zone B
 * uses the other, side by side across the container width.
 * Returns the total positions achievable.
 */
function tryMixedLayout(
  pallet: { lengthMm: number; widthMm: number },
  containerWidthMm: number,
  containerLengthMm: number,
  count: number
): PalletPosition[] {
  // Zone A: natural orientation (widthMm across container width)
  const aW = pallet.widthMm;
  const aL = pallet.lengthMm;
  const aCols = Math.floor(containerWidthMm / aW);
  const aRows = Math.floor(containerLengthMm / aL);

  // Zone B: rotated orientation (lengthMm across container width)
  const bW = pallet.lengthMm;
  const bL = pallet.widthMm;

  let bestPositions: PalletPosition[] = [];

  // Try varying how many columns of zone A vs zone B
  for (let aColCount = 0; aColCount <= aCols; aColCount++) {
    const aWidthUsed = aColCount * aW;
    const remainingWidth = containerWidthMm - aWidthUsed;
    const bColCount = Math.floor(remainingWidth / bW);

    const aTotal = aColCount * aRows;
    const bRows = Math.floor(containerLengthMm / bL);
    const bTotal = bColCount * bRows;
    const total = aTotal + bTotal;

    if (total <= bestPositions.length) continue;

    // Build positions for this arrangement
    const positions: PalletPosition[] = [];
    let idx = 0;

    // Place zone A columns
    for (let c = 0; c < aColCount && idx < count; c++) {
      const col = placeColumn(aW, aL, containerLengthMm, c * aW, false, idx, Math.min(aRows, count - idx));
      for (const p of col.positions) positions.push(p);
      idx = positions.length;
    }

    // Place zone B columns
    for (let c = 0; c < bColCount && idx < count; c++) {
      const col = placeColumn(bW, bL, containerLengthMm, aWidthUsed + c * bW, true, idx, Math.min(bRows, count - idx));
      for (const p of col.positions) positions.push(p);
      idx = positions.length;
    }

    if (positions.length > bestPositions.length) {
      bestPositions = positions;
    }
  }

  return bestPositions.slice(0, count);
}

/**
 * Calculate 2D pallet positions within one container.
 *
 * Uses a mixed-orientation approach: tries all combinations of
 * natural and rotated pallet columns to maximize fit, matching
 * the pre-computed PALLETS_PER_CONTAINER counts.
 */
export function calculatePalletPositions(
  containerType: ContainerType,
  palletType: PalletType,
  palletsToPlace: number
): PalletPosition[] {
  const container = CONTAINER_SPECS[containerType];
  const pallet = PALLET_SPECS[palletType];
  const maxPallets = PALLETS_PER_CONTAINER[containerType][palletType];
  const count = Math.min(palletsToPlace, maxPallets);

  if (count <= 0) return [];

  return tryMixedLayout(
    pallet,
    container.internalWidthMm,
    container.internalLengthMm,
    count
  );
}

/**
 * Calculate battery grid arrangement within a pallet.
 *
 * Tries both battery orientations and picks the one yielding more
 * batteries per layer (mirrors containerizer logic).
 */
export function calculateBatteryGrid(
  battery: BatteryDimensions,
  palletType: PalletType,
  stackingLevels: number
): BatteryGridInfo {
  const pallet = PALLET_SPECS[palletType];

  // Natural orientation
  const colsA = Math.floor(pallet.widthMm / battery.widthMm);
  const rowsA = Math.floor(pallet.lengthMm / battery.lengthMm);
  const fitA = colsA * rowsA;

  // Rotated orientation
  const colsB = Math.floor(pallet.widthMm / battery.lengthMm);
  const rowsB = Math.floor(pallet.lengthMm / battery.widthMm);
  const fitB = colsB * rowsB;

  const useRotated = fitB > fitA;
  const columns = useRotated ? colsB : colsA;
  const rows = useRotated ? rowsB : rowsA;
  const perLayerCount = columns * rows;

  return {
    columns,
    rows,
    perLayerCount,
    stackingLevels,
    totalPerPallet: perLayerCount * stackingLevels,
    batteriesRotated: useRotated,
  };
}

/**
 * Build a complete container layout from containerization results.
 *
 * Takes the numeric outputs from the containerizer and computes
 * spatial positions for visual rendering.
 */
export function buildContainerLayout(
  containerization: ContainerLoadResult,
  batteryDimensions: BatteryDimensions,
  palletType: PalletType = 'EUR'
): ContainerLayoutResult {
  const container = CONTAINER_SPECS[containerization.containerType];

  const palletPositions = calculatePalletPositions(
    containerization.containerType,
    palletType,
    Math.min(containerization.palletsRequired, containerization.palletsPerContainer)
  );

  const batteryGrid = calculateBatteryGrid(
    batteryDimensions,
    palletType,
    containerization.stackingLevels
  );

  const palletsInLastContainer =
    containerization.containersRequired > 1
      ? containerization.palletsRequired % containerization.palletsPerContainer || containerization.palletsPerContainer
      : containerization.palletsRequired;

  return {
    containerType: containerization.containerType,
    containerWidthMm: container.internalWidthMm,
    containerLengthMm: container.internalLengthMm,
    palletPositions,
    batteryGrid,
    containersRequired: containerization.containersRequired,
    palletsInLastContainer,
  };
}
