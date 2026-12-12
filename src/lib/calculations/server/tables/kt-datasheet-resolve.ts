/**
 * EBATT-450 Sprint 3 (P23a) — resolve a `Kt` value from a derived
 * cell-specific datasheet curve at a requested duration.
 *
 * WIRED, NOT YET REACHABLE (EBATT-455/P23c Sprint 1). `engine-ieee485.ts`'s
 * `resolveKtAt` now imports and calls `resolveDatasheetKt` directly, so this
 * module is no longer "nothing imports it" — but no production caller
 * supplies a `curve` yet (`route.ts` is Sprint 3's change), so no
 * customer-visible number moves as a result of this commit. The engine is
 * also the only authorised consumer of this module under `src/lib/` besides
 * the two datasheet modules themselves — a static guard elsewhere in this
 * repository enforces that.
 *

 * NO NEW ARITHMETIC. All interpolation is delegated to the shared
 * `interpolateFromTable`, which log-interpolates between measured keys and
 * clamps at both ends (`utils-math.ts:39` low, `:40-41` high) rather than
 * extrapolating. That clamp-not-extrapolate behaviour is exactly ADR-020
 * (m).2's rule: "extrapolating the Kt curve past its last measured key is
 * forbidden."
 *
 * WHY THE CLAMP IS REPORTED, NOT HIDDEN. ADR-019 (d): "Never silently
 * clamp. Clamping conceals an engineer's error behind a valid-looking
 * report and destroys traceability." `basis` and `outsideMeasuredRange`
 * are disclosures of which regime produced the value, not error signals.
 *
 * `Kt` IS A DIVISOR (`ieee485-section-walk.ts:90`), so a SMALLER `Kt` is
 * the conservative direction — noted here so a future reader does not
 * "fix" the clamp direction in either this module or its caller.
 *
 * NOT RELATED TO, AND MUST NEVER NAME, THE PER-CLASS ENVELOPE MODULE.
 * This module and the per-class envelope resolver (reached only via
 * `resolveClassEnvelopeKt`) are siblings under the same `tables/`
 * directory but are otherwise unconnected — this module does not import,
 * call, or fall back to it. A static guard elsewhere in this repository
 * asserts that no file under `src/lib/` other than the envelope's own two
 * modules and the engine names that module's path, so this docblock
 * refers to it only by its exported symbol, never by file name.
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import { interpolateFromTable } from "../utils-math";
import type { DatasheetCurve } from "./kt-datasheet-derive";

/**
 * Which regime produced a resolved `Kt`. `measured` means the requested
 * duration fell inside the curve's own span; the two `clamped-*` values are
 * disclosures (ADR-019 (d)), not errors.
 */
export type DatasheetKtBasis = "measured" | "clamped-short" | "clamped-long";

export interface DatasheetKtLookup {
  kt: number;
  basis: DatasheetKtBasis;
  /** True whenever `basis !== "measured"` — surfaced separately so a
   * caller can flag it without string-comparing `basis`. ADR-019 (d). */
  outsideMeasuredRange: boolean;
}

/**
 * Slack, in minutes, at each end of a curve's printed span. The engine derives
 * a period's duration by subtracting float duty-cycle times
 * (`ieee485-section-walk.ts:95`), so a step that ends exactly on a printed
 * duration can land a hair outside it: 300.083333 - 300 = 0.0833329999999819
 * against a printed 5-second key of 0.083333 minutes. Without slack that
 * measured point is misclassified as clamped-short and the engine falls back
 * to the generic table. 1e-6 min (60 µs) is orders of magnitude above IEEE-754
 * subtraction error at these magnitudes and far below any printed duration, so
 * it cannot reclassify a genuinely out-of-range step.
 */
const MEASURED_RANGE_TOLERANCE_MINUTES = 1e-6;

/**
 * Resolve `Kt` from a derived datasheet curve at `durationMinutes`.
 *
 * No empty-`fractions` guard: `deriveDatasheetCurve` refuses with
 * `no-anchor-row` unless the 480-minute row exists, so every curve it
 * returns carries at least one entry — this input is unreachable through
 * the only producer. A guard here would be policy this module has no
 * authority to set, and would drift from the producer's own rule.
 *
 * `measuredRange` is trusted rather than recomputed from `fractions`: the
 * producer computes both from the same map inside one function
 * (`kt-datasheet-derive.ts:176-197`), so they cannot disagree via the only
 * path that constructs a `DatasheetCurve`. Recomputing here would duplicate
 * the producer's rule in a second place.
 */
export function resolveDatasheetKt(
  curve: DatasheetCurve,
  durationMinutes: number,
): DatasheetKtLookup {
  const { minMinutes, maxMinutes } = curve.measuredRange;
  const basis: DatasheetKtBasis =
    durationMinutes < minMinutes - MEASURED_RANGE_TOLERANCE_MINUTES
      ? "clamped-short"
      : durationMinutes > maxMinutes + MEASURED_RANGE_TOLERANCE_MINUTES
        ? "clamped-long"
        : "measured";

  return {
    kt: interpolateFromTable(curve.fractions, durationMinutes),
    basis,
    outsideMeasuredRange: basis !== "measured",
  };
}

/**
 * EBATT-455 (P23c) §4.4 — the disclosure for a period whose `Kt` came from
 * THIS product's own measured datasheet curve, rather than the class
 * envelope or the shipped catalogue table. Mutually exclusive per period
 * with the sub-hour floor's own disclosure (`SUB_HOUR_FLOOR_NOTE`,
 * `kt-floor-lead-acid.ts`) — see `engine-ieee485.ts`'s note-channel gate —
 * though both can appear on one multi-period duty cycle.
 */
export const DATASHEET_KT_NOTE =
  "Cell-specific datasheet factor applied: for VRLA and VLA duty cycle " +
  "periods keyed " +
  "under the end of the governing section this battery was sized on (the " +
  "t-to-section-end column of the duty cycle table, not the end of your duty " +
  "cycle), the capacity rating factor was derived from THIS product's own " +
  "measured manufacturer discharge curve at the selected end-of-discharge " +
  "voltage, normalised to its own 480-minute row — not from the conservative " +
  "envelope over the catalogue population. It is applied only where it is at " +
  "or below the shipped catalogue factor, and only at durations inside the " +
  "product's own measured range. The 480-minute normalisation anchor is a " +
  "product choice pending ADR-016 ruling (a).";
