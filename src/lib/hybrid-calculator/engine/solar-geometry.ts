// SPDX-License-Identifier: GPL-3.0-only
// Based on Julius Susanto's synthetic-solar (GPL-3.0),
// https://github.com/susantoj/synthetic-solar
import 'server-only';

/**
 * Solar Geometry Utilities
 *
 * Pure math functions for solar position calculations.
 * Based on Spencer (1972) and standard astronomical formulas.
 */

const DEG_TO_RAD = Math.PI / 180;

/**
 * Solar declination angle in radians for a given day of year.
 *
 * Uses the accurate approximation:
 *   δ = -arcsin(0.39779 · cos(0.98565·(n+10) + 1.914·sin(0.98565·(n-2))))
 *
 * where quantities inside cos/sin are in degrees.
 *
 * @param dayOfYear Day of year (1 = January 1)
 * @returns Declination in radians (positive = north)
 */
export function declination(dayOfYear: number): number {
  const innerSin = Math.sin(DEG_TO_RAD * 0.98565 * (dayOfYear - 2));
  const arg = DEG_TO_RAD * (0.98565 * (dayOfYear + 10) + 1.914 * innerSin);
  return -Math.asin(0.39779 * Math.cos(arg));
}

/**
 * Sunrise/sunset hour angle in radians.
 *
 *   ω = arccos(-tan(δ) · tan(φ))
 *
 * Guards against polar day/night: if the argument exceeds [-1, 1],
 * returns π (polar day, 24h sun) or 0 (polar night, 0h sun).
 *
 * @param delta Solar declination in radians
 * @param latitude Site latitude in radians
 * @returns Hour angle in radians (0 to π)
 */
export function sunriseAngle(delta: number, latitude: number): number {
  const arg = -Math.tan(delta) * Math.tan(latitude);
  if (arg < -1) return Math.PI; // polar day
  if (arg > 1) return 0;        // polar night
  return Math.acos(arg);
}

/**
 * Earth eccentricity correction factor (Spencer 1972).
 *
 *   B = 2π(n-1)/365
 *   ε = 1.00011 + 0.034221·cos(B) + 0.00128·sin(B)
 *       + 0.000719·cos(2B) + 0.000077·sin(2B)
 *
 * @param dayOfYear Day of year (1 = January 1)
 * @returns Eccentricity correction factor (~0.967 to ~1.034)
 */
export function eccentricity(dayOfYear: number): number {
  const B = (2 * Math.PI * (dayOfYear - 1)) / 365;
  return (
    1.00011 +
    0.034221 * Math.cos(B) +
    0.00128 * Math.sin(B) +
    0.000719 * Math.cos(2 * B) +
    0.000077 * Math.sin(2 * B)
  );
}

/**
 * Replicates NumPy np.digitize semantics.
 *
 * Returns index i such that bins[i-1] <= value < bins[i].
 * Returns 0 for values below first bin, bins.length for values >= last bin.
 *
 * @param value Scalar value to bin
 * @param bins Sorted ascending bin edges
 * @returns Bin index (0 to bins.length inclusive)
 */
export function digitize(value: number, bins: number[]): number {
  for (let i = 0; i < bins.length; i++) {
    if (value < bins[i]) return i;
  }
  return bins.length;
}
