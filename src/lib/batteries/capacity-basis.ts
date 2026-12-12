/**
 * EBATT-804 — IEEE 485 Table 1 capacity-basis conversion for the battery
 * selection engine.
 *
 * The catalogue's VLA (OPzS) rows print their capacity and discharge tables at
 * 20 °C (`batteries.capacity_ref_temp_c`), while the selection engine compares
 * against a 25 °C-basis requirement. A cell rated `Q` at a colder reference
 * delivers less there, so its 25 °C-basis rating is `Q × factor`: Table 1 gives
 * 1.056 at 20.0 °C and 1.000 at 25.0 °C (IEEE 485-2020 §6.3.2, transcribed at
 * `src/lib/calculations/server/tables/temperature-correction-table.ts`).
 *
 * NO `import "server-only"` here: `selection-engine.ts` and its tests load this
 * module. `capacity-basis.test.ts` cross-checks the two factors against
 * `temperature-correction-table.ts` by mocking `server-only` itself.
 *
 * Scope is VLA only (OD-4: "D's conversion concerns the OPzS capacity data
 * only"). `read-rows.ts:88-92` publishes `rating_basis` only when all three
 * basis columns are non-null, so a row carrying only a temperature is left
 * unconverted. Only 20 °C and 25 °C are tabulated because those are the only
 * rating temperatures `batteries.capacity_ref_temp_c` records today; any other
 * stored value is left on its own basis (never interpolated to a factor Table 1
 * does not print); `rating_basis.capacity_ref_temp_c` still discloses it.
 */
import type { DischargeRateMap } from "./schemas";

export const REFERENCE_TEMPERATURE_CELSIUS = 25;

/** IEEE 485-2020 §6.3.2 Table 1: 20.0 °C → 1.056, 25.0 °C → 1.000. */
const FACTOR_BY_CELSIUS: Readonly<Record<number, number>> = { 20: 1.056, 25: 1.0 };

/** The LARGEST factor in FACTOR_BY_CELSIUS; the window widening divides by it. */
export const MAX_REFERENCE_BASIS_FACTOR = 1.056;

/**
 * Table 1 factor for a row's rating temperature, or 1 when the row is not VLA
 * or its temperature is absent/untabulated.
 */
export function referenceBasisFactor(
  refTempC: number | null | undefined,
  chemistry: string | null | undefined,
): number {
  if (chemistry !== "VLA") return 1;
  if (refTempC == null) return 1;
  return FACTOR_BY_CELSIUS[refTempC] ?? 1;
}

/** Express a capacity (Ah) rated at `refTempC` on the IEEE 485 25 °C basis. */
export function capacityAtReferenceBasis(
  ah: number,
  refTempC: number | null | undefined,
  chemistry: string | null | undefined,
): number {
  return ah * referenceBasisFactor(refTempC, chemistry);
}

/**
 * Express a published ampacity map (A) rated at `refTempC` on the 25 °C basis.
 * Returns the SAME reference when the factor is 1; otherwise a new map, so the
 * served `BatteryRow`'s rates are never mutated.
 */
export function rateMapAtReferenceBasis(
  rates: DischargeRateMap,
  refTempC: number | null | undefined,
  chemistry: string | null | undefined,
): DischargeRateMap {
  const factor = referenceBasisFactor(refTempC, chemistry);
  if (factor === 1) return rates;
  const out: DischargeRateMap = {};
  for (const [voltage, byDuration] of Object.entries(rates)) {
    const scaled: Record<string, number> = {};
    for (const [duration, amps] of Object.entries(byDuration)) scaled[duration] = amps * factor;
    out[voltage] = scaled;
  }
  return out;
}
