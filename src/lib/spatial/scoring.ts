/**
 * Layout scoring engine for battery room optimization.
 * Three criteria: space utilization, accessibility, compliance.
 * Composite = weighted average (default 0.4/0.3/0.3).
 */
import type { BatteryPosition, LayoutScores } from "./types";
import type { ClearanceViolation } from "./clearance-validator";
import { IEEE_484 } from "./constants";

/** Default scoring weights — from Planner spec. */
export const SCORING_WEIGHTS = {
  SPACE_UTILIZATION: 0.4,
  ACCESSIBILITY: 0.3,
  COMPLIANCE: 0.3,
} as const;

/**
 * Score a layout candidate.
 * @param positions - Placed rack positions
 * @param violations - Clearance violations for this layout
 * @param usableArea - Room usable area in square meters
 * @param rackWidth - Individual rack width in meters
 * @param rackDepth - Individual rack depth in meters
 * @param minAisleWidth - Minimum aisle width found in layout (meters)
 * @param weights - Optional custom scoring weights
 */
export function scoreLayout(
  positions: BatteryPosition[],
  violations: ClearanceViolation[],
  usableArea: number,
  rackWidth: number,
  rackDepth: number,
  minAisleWidth: number,
  weights?: Partial<Pick<LayoutScores, "spaceUtilization" | "accessibility" | "compliance">>,
): LayoutScores {
  const spaceUtilization = computeSpaceUtilization(positions, usableArea, rackWidth, rackDepth);
  const accessibility = computeAccessibility(minAisleWidth);
  const compliance = computeCompliance(positions.length, violations);

  const w = normalizeWeights(weights);
  const composite = round3(
    w.spaceUtilization * spaceUtilization +
    w.accessibility * accessibility +
    w.compliance * compliance,
  );

  return { spaceUtilization, accessibility, compliance, composite };
}

/** Floor area used by racks / total usable area (0-1). */
function computeSpaceUtilization(
  positions: BatteryPosition[],
  usableArea: number,
  rackWidth: number,
  rackDepth: number,
): number {
  if (usableArea <= 0 || positions.length === 0) return 0;
  const rackArea = positions.length * rackWidth * rackDepth;
  return round3(Math.min(1, rackArea / usableArea));
}

/** Min actual aisle width / required aisle width (0-1, capped at 1). */
function computeAccessibility(minAisleWidth: number): number {
  if (minAisleWidth === Infinity || minAisleWidth <= 0) return 0;
  return round3(Math.min(1, minAisleWidth / IEEE_484.AISLE_WIDTH));
}

/** Fraction of placements with zero violations (0-1). */
function computeCompliance(
  totalPlacements: number,
  violations: ClearanceViolation[],
): number {
  if (totalPlacements === 0) return 0;
  const violatedIndices = new Set(violations.map((v) => v.placementIndex));
  const compliant = totalPlacements - violatedIndices.size;
  return round3(compliant / totalPlacements);
}

/** Normalize weights to sum to 1. Falls back to defaults for missing keys. */
function normalizeWeights(
  weights?: Partial<Pick<LayoutScores, "spaceUtilization" | "accessibility" | "compliance">>,
): { spaceUtilization: number; accessibility: number; compliance: number } {
  const raw = {
    spaceUtilization: weights?.spaceUtilization ?? SCORING_WEIGHTS.SPACE_UTILIZATION,
    accessibility: weights?.accessibility ?? SCORING_WEIGHTS.ACCESSIBILITY,
    compliance: weights?.compliance ?? SCORING_WEIGHTS.COMPLIANCE,
  };
  const sum = raw.spaceUtilization + raw.accessibility + raw.compliance;
  if (sum <= 0) {
    return {
      spaceUtilization: SCORING_WEIGHTS.SPACE_UTILIZATION,
      accessibility: SCORING_WEIGHTS.ACCESSIBILITY,
      compliance: SCORING_WEIGHTS.COMPLIANCE,
    };
  }
  return {
    spaceUtilization: raw.spaceUtilization / sum,
    accessibility: raw.accessibility / sum,
    compliance: raw.compliance / sum,
  };
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
