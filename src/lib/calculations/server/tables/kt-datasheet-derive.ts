/**
 * EBATT-450 Sprint 1 (P23a) — cell-specific datasheet `Kt` derivation.
 *
 * WIRED. The calculate route derives a curve for a selected product and the
 * engine consults it; this module applies the chemistry dispatch and delegates
 * the gates and arithmetic to the shared curve module (`kt-datasheet-curve.ts`),
 * which it also re-exports the types from. Sprint 3 (EBATT-946) dispatches NiCd
 * to its own IEEE 1115 Annex C C.1 derivation (`kt-nicad-derive.ts`), passing
 * the printed C5 rated capacity the route reads from the row. Lithium and any
 * unknown chemistry are still refused here.
 *
 * WHAT A CAPACITY RATING FACTOR IS. ADR-016 ruling (g) rules `Kt` "a
 * CELL-SPECIFIC, MANUFACTURER-DERIVED QUANTITY, KEYED TO A POSITIVE-PLATE
 * DESIGN AND A MINIMUM CELL VOLTAGE", and records that `R_t` and `K_t` are
 * distinct quantities in distinct units — `R_t != 1/K_t`. Two consequences
 * bind this module: the curve must be keyed to ONE end-of-discharge
 * voltage (Gate 2), and it must come from THAT product's own rows, never a
 * neighbouring group's.
 *
 * CHEMISTRY SCOPE. ADR-016 ruling (j.ii): `nicad` and `lithium` may not
 * carry an IEEE 485 attribution at all; `vla` may carry the method but not
 * the shipped generic values. This module derives values from the
 * product's OWN datasheet rows, so the (j.ii) `vla` values defect does not
 * reach it — `vla` is admissible when the product carries measured rows of
 * its own. `lithium` is refused outright here (Gate 1); NiCd is dispatched to
 * its own IEEE 1115 derivation (`kt-nicad-derive.ts`, Annex C C.1) before the
 * lead-acid gate.
 *
 * THE LITHIUM REFUSAL IS A DATA-AVAILABILITY FACT, NOT A PHYSICS CLAIM.
 * `LITHIUM_EODV_SENTINEL = 0` (`src/lib/validation/rules/discharge-rules.ts`)
 * records only that the catalogue holds no per-cell lithium end voltage.
 * ADR-019 ruling (a.2) supplies 2.80 V/cell recommended, 2.50 V/cell
 * absolute floor, and states this supersedes the sentinel, "which recorded
 * only that the catalogue holds no per-cell lithium end voltage — a
 * data-provenance fact, never a claim that none exists." Gate 1 refuses
 * `lithium` here regardless, because #702 established that lithium's
 * catalogue rows are synthetic `C/t` fill-in (delivered Ah held constant),
 * so Gate 3's provenance check would refuse them a second time even if
 * Gate 1 did not.
 *
 * THE NORMALISATION RULE — THE ONE WHOSE VIOLATION SILENTLY INVALIDATES
 * THE RESULT. Normalise each product to ITS OWN long-duration reference
 * row; never divide by nameplate capacity. A per-product ratio cancels the
 * ~2x systematic offset EBATT-408 measured in the amps column, while
 * dividing by nameplate imports that offset whole. The shared curve module
 * applies this rule; this module supplies the 480-minute anchor and does not
 * read, or import, any nameplate capacity value.
 *
 * THE ANCHOR IS 480 MINUTES AND THAT IS A PRODUCT CHOICE — owner-verify
 * marker retained (ADR-016 ruling (a)). This module adopts the same
 * anchor the shipped table and the per-class envelope resolver use, so
 * `fractions[480] === 1.0` by construction and a future consumer comparing
 * this curve against either of those compares commensurable numbers. A
 * series with no 480-minute row is REFUSED, not defaulted to its longest
 * row — mirroring the offline audit script's own null-on-missing-anchor
 * behaviour.
 *
 * EXTRAPOLATION IS FORBIDDEN; SILENT CLAMPING IS ALSO FORBIDDEN. Two
 * different rulings govern two different questions. ADR-020 ruling (m)
 * item 2 forbids extrapolating the Kt curve past its last measured key,
 * "here and in any successor item". ADR-019 ruling (d) forbids silent
 * clamping: "Clamping conceals an engineer's error behind a valid-looking
 * report and destroys traceability." This module only derives the curve;
 * resolution against it reuses the shared clamping interpolator and reports
 * which regime produced the value, satisfying both rulings without
 * hand-rolled arithmetic.
 *
 * PROVENANCE AUTHORITY. `classifyRateSeries` is the sole verdict authority
 * for Gate 3 in the shared curve module — the derivation adds no tolerance
 * and no second verdict branch, so the shared `CONSTANT_AH_TOLERANCE`
 * governs. A series below the shared minimum-points threshold falls out of
 * that detector's `"unknown"` provenance and is refused by Gate 3 like any
 * other non-measured series.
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

import type { IEEE485BatteryType } from "../../shared/types";
import type { DischargeRateMap } from "@/lib/batteries/schemas";
import {
  deriveCurve,
  type DatasheetDerivation,
} from "./kt-datasheet-curve";
import { deriveNicadCurve } from "./kt-nicad-derive";

export type {
  DatasheetCurve,
  DatasheetDerivation,
  DatasheetRefusalReason,
} from "./kt-datasheet-curve";

/** ADR-016 (a): a PRODUCT choice, not a standard requirement. Owner-verify marker retained. */
export const DATASHEET_ANCHOR_MINUTES = 480;

/**
 * ADR-016 (j.ii): only these two chemistries may carry a datasheet-derived
 * IEEE 485 factor. Declared as `readonly IEEE485BatteryType[]`, NOT `as
 * const` — a `readonly ["vrla","vla"]` tuple would narrow `.includes`'s
 * parameter to `"vrla" | "vla"`, rejecting the full `IEEE485BatteryType`
 * union `chemistry` is typed as.
 */
const DATASHEET_CHEMISTRIES: readonly IEEE485BatteryType[] = ["vrla", "vla"];

/**
 * Derive a cell-specific capacity-fraction curve from one product's own
 * discharge rows at one end-of-discharge voltage.
 *
 * REFUSES rather than degrades. For NiCd, Annex C C.1 needs one printed rated
 * capacity per cell; for the lead-acid chemistries the gates run in order:
 * chemistry scope (ADR-016 (j.ii)), exact EODV-group match (ADR-016 (g)),
 * measured provenance (EBATT-408), and the presence of the anchor row.
 */
export function deriveDatasheetCurve(
  chemistry: IEEE485BatteryType,
  rates: DischargeRateMap,
  endOfDischargeVoltage: number,
  /**
   * EBATT-946 S3: Annex C C.1 needs one printed rated capacity per cell. Defaulted,
   * NOT optional (`?`): TypeScript erases `?` and the emitted function would have
   * Function.length 4, failing the pin at ieee485-datasheet-derive.test.ts:80. A
   * defaulted parameter keeps length 3; NaN refuses at the shared helper with
   * `no-anchor-row` (the lead-acid own-row path ignores this argument).
   */
  ratedAh: number = Number.NaN,
): DatasheetDerivation {
  if (chemistry === "nicad") {
    return deriveNicadCurve(rates, endOfDischargeVoltage, ratedAh);
  }
  if (!DATASHEET_CHEMISTRIES.includes(chemistry)) {
    return {
      ok: false,
      reason: "chemistry-out-of-scope",
      detail:
        `IEEE 485 is a lead-acid standard (ADR-016 (j.ii)); "${chemistry}" ` +
        "may not carry a 485 attribution, so no datasheet factor is derived for it.",
    };
  }

  return deriveCurve(rates, endOfDischargeVoltage, {
    kind: "own-row",
    minutes: DATASHEET_ANCHOR_MINUTES,
  });
}
