/**
 * Mathematical utility functions for battery calculations.
 * Interpolation, temperature correction, and unit conversion.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

/**
 * Logarithmic interpolation between two points.
 * Used for Kt factor interpolation between table keys.
 */
export function logarithmicInterpolate(
  x: number,
  x1: number,
  x2: number,
  y1: number,
  y2: number,
): number {
  if (x1 <= 0 || x2 <= 0 || x <= 0) return y1;
  if (x1 === x2) return y1;
  const logRatio = Math.log(x / x1) / Math.log(x2 / x1);
  return y1 + (y2 - y1) * logRatio;
}

/**
 * Look up a value from a numeric-keyed table with logarithmic interpolation.
 * Clamps to table bounds at extremes.
 */
export function interpolateFromTable(
  table: Record<number, number>,
  value: number,
): number {
  const durations = Object.keys(table)
    .map(Number)
    .sort((a, b) => a - b);

  if (durations.length === 0) return 1.0;
  if (value <= durations[0]) return table[durations[0]];
  if (value >= durations[durations.length - 1])
    return table[durations[durations.length - 1]];

  for (let i = 0; i < durations.length - 1; i++) {
    if (value >= durations[i] && value <= durations[i + 1]) {
      return logarithmicInterpolate(
        value,
        durations[i],
        durations[i + 1],
        table[durations[i]],
        table[durations[i + 1]],
      );
    }
  }

  return 1.0;
}
