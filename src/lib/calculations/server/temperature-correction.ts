/**
 * IEEE 485-2020 §6.3.2 temperature correction — ADR-017 (h.1), ADR-017 (h.2),
 * ADR-018 (k) as applied to temperature by the owner on 2026-09-02 (recorded at
 * docs/references/IEEE485-SOURCES.md:110-112, not in ADR-018 itself).
 *
 * Reads the transcribed Table 1 rows and returns a correction factor together
 * with the rule that produced it. EBATT-461 Sprint 2: pure and inert — nothing
 * but this module's own test imports it. The engine still evaluates the retired
 * closed form until Sprint 3.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import {
  TEMPERATURE_CORRECTION_TABLE,
  TABLE_MIN_CELSIUS,
  TABLE_MIN_FACTOR,
  REFERENCE_CELSIUS,
} from "./tables/temperature-correction-table";

// The table's warm-bound constant (48.9 °C) is deliberately NOT imported
// (§5.0 D3). The `T >= 25` guard below fires before the table is ever
// consulted, so the warm bound is unreachable; importing it would imply an
// upper-clamp path that must not exist. Naming it here only in prose keeps the
// reviewer's literal grep for that identifier clean.

/**
 * Prefix for the below-table warning. Sprint 3 assembles the full sentence; the
 * prefix is authored here because Sprint 5's §8.A RA-4 asserts the assembled
 * warning names "4.4" and contains none of "Peukert", "§6.3.2" or
 * "per IEEE 485" — a violation introduced here would fail three sprints later,
 * far from its cause, so the test pins those four constraints on the constant.
 */
export const BELOW_TABLE_WARNING_PREFIX =
  "Ambient temperature is below the coldest IEEE 485-2020 Table 1 row (4.4 °C)";

/** Which rule produced the factor. Never widened to carry a numeric claim. */
export type TemperatureBasis =
  /** T >= 25 °C. Flat 1.0 — CONFORMING per ADR-017 (h.2). Not a table read. */
  | "at-or-above-reference"
  /** T landed exactly on a tabulated row in [4.4, 25). */
  | "tabulated"
  /** T fell between two tabulated rows in (4.4, 25). */
  | "interpolated"
  /** T < 4.4 °C. Clamped to TABLE_MIN_FACTOR; NOT an IEEE 485 value. */
  | "clamped-below-table";

export interface TemperatureCorrectionVerdict {
  /** The multiplier applied to required capacity at engine-ieee485.ts:737. */
  factor: number;
  basis: TemperatureBasis;
  /**
   * TRUE only for "clamped-below-table". The gate for the new warning AND for
   * every "per §6.3.2" claim: when this is true the value is NOT from the
   * standard and must not be attributed to it.
   */
  outsideStandard: boolean;
}

/**
 * D2: the ONE place §6.3.2's two-decimal rule is applied. Flip here, nowhere
 * else. Uniform rounding is deliberate — rounding only *unlisted* temperatures
 * would put a downward spike of 0.004 exactly at 20.0 °C, the round number a
 * user is most likely to type. Moves 10 of the 18 operative rows off their
 * printed value by at most 0.004, five of them downward, and that is intended.
 */
function roundToTablePrecision(factor: number): number {
  return Math.round(factor * 100) / 100;
}

/**
 * Correction factor for `temperature` per IEEE 485-2020 §6.3.2 Table 1.
 *
 * **Guard order is the correctness property.** The `T >= 25` check must come
 * first: it is what makes the table's sub-1.0 rows structurally unreachable, so
 * no path above the reference can read one (ADR-017 (h.2), §5.0 D3). It is
 * written as a negated `<` rather than `>=` so that a `NaN` input takes this
 * branch and yields a defined 1.0 instead of falling through to the terminal
 * throw. The below-table clamp comes second, the table scan last.
 *
 * **Interpolation is LINEAR and written inline, deliberately.** Do not "DRY"
 * this onto `interpolateFromTable` (utils-math.ts:26-56): that helper is
 * LOGARITHMIC — built for the duration-keyed Kt factors — so it would bend the
 * straight line §6.3.2 requires; and it is keyed by object property, clamping
 * silently at both bounds without setting any flag, which would hide exactly
 * the disclosure ADR-018 (k) exists to force.
 *
 * The `1.0` returned above the reference is an exact literal, never a rounded
 * table read, so `(25)` and `(40)` stay pinned exactly.
 *
 * **The clamp below 4.4 °C.** ADR-018 (k), owner 2026-09-02. The standard has
 * NO row below 4.4 °C and §6.3.2 defers outside its range to the manufacturer,
 * so no extrapolated value may be produced. Clamp to the coldest row and flag
 * it as NOT an IEEE 485 value — that flag is what stops a later stage
 * attributing the clamped 1.300 to a clause that does not contain it.
 *
 * **The terminal throw is unreachable, and must stay a throw.** The guards
 * bracket (-inf, 4.4) and [25, +inf), and the loop covers [4.4, 25) because
 * 25.0 IS a tabulated row. Never soften it to `return 1.0`: a silent 1.0 here
 * would be an undersize of the procurement figure arrived at by accident — the
 * `getTableKtFactor` fallback defect at engine-ieee485.ts:84-98.
 */
export function evaluateTemperatureCorrection(
  temperature: number,
): TemperatureCorrectionVerdict {
  // ADR-017 (h.2): CONFORMING, and checked FIRST. Negated `<`, not `>=`.
  if (!(temperature < REFERENCE_CELSIUS)) {
    return {
      factor: 1.0,
      basis: "at-or-above-reference",
      outsideStandard: false,
    };
  }

  // ADR-018 (k), owner 2026-09-02 — clamp and flag; rationale in the JSDoc.
  if (temperature < TABLE_MIN_CELSIUS) {
    return {
      factor: TABLE_MIN_FACTOR,
      basis: "clamped-below-table",
      outsideStandard: true,
    };
  }

  // D1: interpolate on the transcribed °C column. Exact hit before span.
  for (let i = 0; i < TEMPERATURE_CORRECTION_TABLE.length - 1; i++) {
    const lo = TEMPERATURE_CORRECTION_TABLE[i];
    const hi = TEMPERATURE_CORRECTION_TABLE[i + 1];
    if (temperature === lo.celsius) {
      return {
        factor: roundToTablePrecision(lo.factor),
        basis: "tabulated",
        outsideStandard: false,
      };
    }
    if (temperature > lo.celsius && temperature < hi.celsius) {
      const span = hi.celsius - lo.celsius;
      const raw =
        lo.factor +
        ((hi.factor - lo.factor) * (temperature - lo.celsius)) / span;
      return {
        factor: roundToTablePrecision(raw),
        basis: "interpolated",
        outsideStandard: false,
      };
    }
  }

  // Unreachable by construction — see the JSDoc. Never soften to `return 1.0`.
  throw new Error(
    `IEEE 485 §6.3.2: temperature ${temperature} °C fell through Table 1 lookup`,
  );
}
