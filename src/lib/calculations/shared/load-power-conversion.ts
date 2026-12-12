/**
 * Convert a DC load in watts to amps given a nominal system voltage.
 *
 * A = W / V. For AC loads, use the existing calculateCurrentFromPower helper
 * in IEEE485SizingCalculator which accounts for power factor and inverter
 * efficiency — this helper is DC-only and intentionally simple (#41).
 */
export function wattsToAmps(watts: number, voltage: number): number {
  if (!Number.isFinite(voltage) || voltage <= 0) {
    throw new RangeError(
      `wattsToAmps: voltage must be a positive finite number (got ${voltage})`,
    );
  }
  return watts / voltage;
}
