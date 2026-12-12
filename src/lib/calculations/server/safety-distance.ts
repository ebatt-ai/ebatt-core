/**
 * EN 50272-2:2001 cl. 8.7 / Annex B — the safety distance d.
 *
 *   d = 28.8 · ∛N · ∛I_gas · ∛C_rt   (mm)
 *
 * N is the number of vent openings per cell. OD-6 fixes it at 1 and this
 * programme adds no input for it; footnote 5's monobloc multiplier is a
 * reader caveat, not an engine parameter.
 *
 * Pure arithmetic — no I/O, no engine state. server-only because the engine
 * result it feeds never leaves the server except through the API envelope.
 */
import "server-only";

/** OD-6: one vent opening per cell. */
export const VENT_OPENINGS_PER_CELL = 1;

/** Annex B coefficient for d in millimetres. */
export const SAFETY_DISTANCE_COEFFICIENT_MM = 28.8;

/**
 * d in millimetres, NOT rounded. The Figure B.1 anchors are checked against
 * this (1 mA/Ah at 1 Ah gives 28.8 mm). 0 when either input is not positive.
 */
export function calculateSafetyDistanceMmExact(
  gasEvolutionCurrent: number,
  ratedCapacityAh: number,
): number {
  if (gasEvolutionCurrent <= 0 || ratedCapacityAh <= 0) return 0;
  return (
    SAFETY_DISTANCE_COEFFICIENT_MM *
    Math.cbrt(VENT_OPENINGS_PER_CELL) *
    Math.cbrt(gasEvolutionCurrent) *
    Math.cbrt(ratedCapacityAh)
  );
}

/** d in millimetres, rounded to the nearest mm — the value the API reports. */
export function calculateSafetyDistanceMm(
  gasEvolutionCurrent: number,
  ratedCapacityAh: number,
): number {
  return Math.round(
    calculateSafetyDistanceMmExact(gasEvolutionCurrent, ratedCapacityAh),
  );
}
