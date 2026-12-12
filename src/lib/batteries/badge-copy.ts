/**
 * EBATT-319 §2 / EBATT-416 §4.2 — byte-exact badge copy (claim↔effect parity).
 *
 * Single source of truth for the five SPEC-normative user-facing strings
 * surfaced by the battery picker (CatalogBatteryTab), the AI result cards
 * (SearchBatteries/BatteryDetail/CompareBatteries) and the discharge-rate table
 * (DischargeRateTable). Every string uses an em-dash (U+2014, `—`), NOT a
 * hyphen — a hyphen substitution fails the exact-copy test. Imported at every
 * render site and asserted byte-exact in `incomplete-badge.test.tsx` and
 * `discharge-provenance.test.ts`, so the render sites can never drift.
 *
 * A battery is "incomplete" only when `has_discharge_data === false` (strict) —
 * an absent/undefined flag (old-shape / KV-cached rows) must NOT be flagged.
 * A battery is "deactivated" only when `deactivated === true` (strict).
 */

/** Rendered when `has_discharge_data === false`. */
export const INCOMPLETE_DISCHARGE_BADGE =
  "Incomplete — no discharge data; not valid for full IEEE485 selection ranking";

/** Rendered when `deactivated === true`. */
export const DEACTIVATED_BADGE = "Deactivated — retained for existing designs";

/** Rendered for a series classified `derived` (synthetic C/t fill-in, #702). */
export const SYNTHESISED_SERIES_BADGE =
  "Synthesised — constant-Ah fill-in, not measured datasheet data";

/** Rendered for a series classified `unknown` (spread present but not monotone). */
export const UNVERIFIED_SERIES_BADGE =
  "Unverified — curve shape inconsistent; treat these figures with caution";

/** Table-level footnote, rendered once when any series is not `measured`. */
export const NON_MEASURED_SERIES_FOOTNOTE =
  "Flagged rows are not manufacturer-measured values and must not be used as datasheet figures.";
