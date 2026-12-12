/**
 * EBATT-946 Sprint 2 — NiCd capacity-fraction derivation under IEEE Std 1115-2025.
 *
 * THE METHOD IS ANNEX C EQUATION C.1 (owner ruling, 2026-12-10; ADR-081). The
 * fraction at each printed duration is `current(t, V) × t / 60 / ratedAh`, where
 * `ratedAh` is one printed rated capacity per cell and `V` is the selected
 * exact end-of-discharge voltage. The rated-capacity rule does not force the
 * 5-hour fraction to 1 at every end voltage, so derating above the rated
 * voltage stays visible.
 *
 * THE ANCHOR IS C5 (300 MINUTES) — the NiCd rating basis (EN 50272-2:2001
 * cl. 8.2; shared/types.ts) and the rating the printed capacity uses
 * (NICD-README.md). It is a PRODUCT choice, as the 480-minute lead-acid anchor
 * is (ADR-016 (a)); ADR-081 records it.
 *
 * NO NAMEPLATE READ. `ratedAh` arrives as an explicit parameter from the
 * caller. This module does not import the catalogue reader and never reads a
 * nameplate column; the inertness guard proves it.
 *
 * NO IEEE 485 ATTRIBUTION. The notes name IEEE Std 1115-2025 only; a NiCd
 * result's `sizingProvenance` stays `out-of-scope-chemistry`.
 *
 * WIRED SINCE SPRINT 3. kt-datasheet-derive.ts dispatches NiCd here.
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { DischargeRateMap } from "@/lib/batteries/schemas";
import { CELL_SPECIFIC_FACTOR_NOTE_PREFIX } from "@/lib/calculations/shared/capacity-rating-basis";
import { deriveCurve, type DatasheetDerivation } from "./kt-datasheet-curve";

/**
 * C5 — the NiCd rating basis (EN 50272-2:2001 cl. 8.2) and the rating the
 * printed nominal capacity uses. A PRODUCT choice, as the 480-minute lead-acid
 * anchor is (ADR-016 (a)); ADR-081 records it.
 */
export const NICAD_ANCHOR_MINUTES = 300;

export const NICAD_IEEE1115_KT_BASIS =
  "NiCd capacity rating factor from this product's own printed discharge table " +
  "for at least one duty-cycle period under the governing section, per IEEE " +
  "Std 1115-2025 6.5.2 (Annex C, C.1); periods where the printed factor is " +
  "above the shipped generic NiCd factor keep the generic factor.";

export const NICAD_IEEE1115_DATASHEET_NOTE =
  `${CELL_SPECIFIC_FACTOR_NOTE_PREFIX} for NiCd duty-cycle periods under the ` +
  "end of the governing section, the capacity rating factor was derived from " +
  "THIS product's own printed NiCd discharge table at the selected " +
  "end-of-discharge voltage, normalised to its printed 5-hour (C5) rated " +
  "capacity per IEEE Std 1115-2025 Annex C (C.1); it is applied only where it " +
  "is at or below the shipped generic NiCd factor and only at durations inside " +
  "the product's own printed range. No float-charging correction factor applied " +
  "(IEEE 1115-2025 Annex C, C.2): the datasheet does not state its charging basis.";

/**
 * Derive the NiCd capacity-fraction curve for one product's printed rows at one
 * exact end-of-discharge voltage, normalised per Annex C equation C.1.
 */
export function deriveNicadCurve(
  rates: DischargeRateMap,
  endOfDischargeVoltage: number,
  ratedAh: number,
): DatasheetDerivation {
  return deriveCurve(rates, endOfDischargeVoltage, {
    kind: "rated-capacity",
    ratedAh,
    anchorMinutes: NICAD_ANCHOR_MINUTES,
  });
}
