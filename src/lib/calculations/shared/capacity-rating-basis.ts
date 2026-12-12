/**
 * EBATT-724 (MT_DV_S8; OD-39, DV-3, DV-13) — client-safe copy for
 * `IEEE485Result.capacityRatingBasis`. States the basis THIS calculation used;
 * never a requirement of IEEE 485 (ADR-016 ruling (a) makes unity at 480 minutes a
 * product choice; ruling (j) stays open and nothing here reconciles the need's
 * basis with a catalogue battery's own).
 *
 * A3 (operator, 2026-11-16): the false-case note depends on WHICH periods used a
 * voltage-independent source, so `describeCapacityRatingBasis` takes a context the
 * caller derives from the result (`disclosesCellSpecificFactor`). `sizingProvenance`
 * alone cannot answer it: it names only the governing period's tier.
 */
import type { CapacityRatingBasis } from "./types";
import type { SizingProvenance } from "./sizing-provenance";

/** EBATT-724: the heading every surface prints above the basis sentences. */
export const CAPACITY_RATING_BASIS_HEADING = "Capacity rating basis";

/**
 * The opening bytes of the engine's cell-specific disclosure note (the datasheet
 * resolver module under `server/tables/`). Copied as a literal, never imported:
 * this module is client-safe, and naming that module under `src/lib` would trip the
 * datasheet inertness guard. The coupling is pinned against REAL engine output by
 * `__tests__/tools/capacity-rating-basis-copy.test.ts`.
 */
export const CELL_SPECIFIC_FACTOR_NOTE_PREFIX = "Cell-specific datasheet factor applied:";

/** What a caller must supply so the false-case sentence is true (A3). */
export interface RatingBasisCopyContext {
  /**
   * True when the result discloses that at least one governing-section period took
   * its factor from the voltage-dependent cell-specific curve. False means every
   * governing period used a source that does not vary with end voltage.
   */
  readonly anyPeriodTookCellSpecificFactor: boolean;
}

const isFiniteNumber = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);

/**
 * The basis on a result, or null. A result stored before EBATT-724 has no field,
 * and a field that does not have the declared shape is treated the same: no stated
 * basis. Never invent one.
 */
export function readCapacityRatingBasis(result: unknown): CapacityRatingBasis | null {
  if (typeof result !== "object" || result === null) return null;
  const b = (result as { capacityRatingBasis?: unknown }).capacityRatingBasis;
  if (typeof b !== "object" || b === null) return null;
  const { rateHours, refTempC, endCellVoltage, endVoltageAppliedToCapacity } =
    b as Record<string, unknown>;
  if (!isFiniteNumber(rateHours) || !isFiniteNumber(refTempC)) return null;
  if (endCellVoltage !== null && !isFiniteNumber(endCellVoltage)) return null;
  if (typeof endVoltageAppliedToCapacity !== "boolean") return null;
  return { rateHours, refTempC, endCellVoltage, endVoltageAppliedToCapacity };
}

/**
 * A3's discriminator, from the result's own disclosures. Either signal alone is
 * sufficient: the note says some governing-section period took the curve; the
 * label says the governing period did. A false flag plus either signal is exactly
 * A3 (ii) — some period did, some did not.
 */
export function disclosesCellSpecificFactor(result: unknown): boolean {
  if (typeof result !== "object" || result === null) return false;
  const r = result as { sizingProvenance?: unknown; complianceNotes?: unknown };
  if (r.sizingProvenance === ("datasheet-measured" satisfies SizingProvenance)) {
    return true;
  }
  if (!Array.isArray(r.complianceNotes)) return false;
  return r.complianceNotes.some(
    (note) =>
      typeof note === "string" &&
      note.startsWith(CELL_SPECIFIC_FACTOR_NOTE_PREFIX),
  );
}

/**
 * The sentences, from the field plus the context. Each states what this
 * calculation used; none attributes the 8-hour rate to IEEE 485 (ADR-016 (a)).
 */
export function describeCapacityRatingBasis(
  basis: CapacityRatingBasis,
  context: RatingBasisCopyContext,
): string[] {
  const rate = `${basis.rateHours}-hour rate`;
  const temp = `${basis.refTempC} °C`;
  if (basis.endCellVoltage === null) {
    return [
      `Required capacity is stated at the ${rate} at ${temp}, the basis this calculation used.`,
      "No end-of-discharge voltage was applied to this calculation, so the basis states none.",
    ];
  }
  const volts = `${basis.endCellVoltage.toFixed(2)} V per cell`;
  const stated =
    `Required capacity is stated at the ${rate} to ${volts} at ${temp}, ` +
    "the basis this calculation used.";
  if (basis.endVoltageAppliedToCapacity) return [stated];
  if (context.anyPeriodTookCellSpecificFactor) {
    // A3 (ii), the mixed case: at least one period took the curve, at least one
    // did not, so the figure was not computed wholly at this voltage.
    return [
      stated,
      `${volts} is the design end voltage; the figure was not computed wholly at ` +
        "it, because at least one period took its factor from a table that does " +
        "not vary with end voltage.",
    ];
  }
  // A3 (i): no period took a voltage-dependent source.
  return [
    stated,
    `The capacity table used does not vary with end voltage; ${volts} is the design ` +
      "end voltage, and the figure was not computed at it.",
  ];
}
