/**
 * Orientation optimizer — compares normal vs 90°-rotated battery orientations
 * to determine which packs more batteries per cabinet.
 *
 * EBATT-060: Pure math, no side effects. Delegates to computeLayout().
 */
import { computeLayout, type LayoutInput, type LayoutResult } from "./layout-calculator";

export interface OrientationResult {
  /** The layout result for the winning orientation. */
  result: LayoutResult;
  /** True if the rotated orientation (width↔depth swapped) packs better. */
  rotated: boolean;
  /** Batteries per cabinet in normal orientation. */
  normalCapacity: number;
  /** Batteries per cabinet in rotated orientation. */
  rotatedCapacity: number;
}

/**
 * Computes layout for both normal and 90°-rotated battery orientations,
 * returning the one with higher blocksPerCabinet. Ties prefer normal
 * (user's intended orientation).
 */
export function computeOptimalOrientation(input: LayoutInput): OrientationResult {
  const { battery } = input;

  // Guard: zero or negative dimensions — return normal with 0 capacity
  if (battery.width <= 0 || battery.depth <= 0 || battery.height <= 0) {
    const normalResult = computeLayout(input);
    return {
      result: normalResult,
      rotated: false,
      normalCapacity: normalResult.blocksPerCabinet,
      rotatedCapacity: 0,
    };
  }

  const normalResult = computeLayout(input);

  // Square battery — rotation is identical, skip second computation
  if (battery.width === battery.depth) {
    return {
      result: normalResult,
      rotated: false,
      normalCapacity: normalResult.blocksPerCabinet,
      rotatedCapacity: normalResult.blocksPerCabinet,
    };
  }

  const rotatedInput: LayoutInput = {
    ...input,
    battery: {
      ...battery,
      width: battery.depth,
      depth: battery.width,
    },
  };
  const rotatedResult = computeLayout(rotatedInput);

  // Prefer normal on tie (user's intended orientation)
  const rotatedIsBetter = rotatedResult.blocksPerCabinet > normalResult.blocksPerCabinet;

  return {
    result: rotatedIsBetter ? rotatedResult : normalResult,
    rotated: rotatedIsBetter,
    normalCapacity: normalResult.blocksPerCabinet,
    rotatedCapacity: rotatedResult.blocksPerCabinet,
  };
}
