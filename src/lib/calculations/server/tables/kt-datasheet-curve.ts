/**
 * EBATT-946 Sprint 2 — the one home of the datasheet-curve shape, the refusal
 * vocabulary and the normalisation arithmetic.
 *
 * TWO NORMALISATION KINDS, ONE LOOP.
 *  - `own-row` divides each printed duration by the series' own anchor row
 *    (the 480-minute lead-acid rule). It cancels the ~2x systematic amps offset
 *    EBATT-408 measured; dividing by a nameplate value would import it whole.
 *  - `rated-capacity` divides by one printed rated capacity per cell, per IEEE
 *    Std 1115-2025 Annex C equation C.1 (NiCd). It does NOT force the anchor
 *    duration's fraction to 1 at every end voltage, so the end-voltage derating
 *    above the rated voltage stays visible.
 *
 * NO CHEMISTRY GATE. The caller decides scope; `chemistry-out-of-scope` stays
 * in the refusal union for the scoped derive module and its existing tests.
 *
 * ONE EXACT END VOLTAGE. The curve is keyed to exactly one end-of-discharge
 * voltage (ADR-016 (g)); a neighbouring group is a different quantity and is
 * never substituted. Resolution stays in the shared resolver, which clamps and
 * discloses rather than extrapolating (ADR-019 (d), ADR-020 (m).2).
 *
 * Server-only. Do NOT import from client code.
 */
import "server-only";

import type { DischargeRateMap } from "@/lib/batteries/schemas";
import { classifyRateSeries } from "@/lib/batteries/discharge-provenance";

export interface DatasheetCurve {
  /** The end-of-discharge voltage this curve is keyed to. ADR-016 (g). */
  endVoltageVpc: number;
  /** The rating anchor in minutes: 480 for the lead-acid rule, 300 (C5) for NiCd. */
  anchorMinutes: number;
  /** duration (minutes) -> capacity fraction. */
  fractions: Record<number, number>;
  /** The printed span. Outside it, resolution clamps and DISCLOSES — ADR-020 (m).2. */
  measuredRange: { minMinutes: number; maxMinutes: number };
  /** Distinct durations backing the curve. */
  pointCount: number;
}

export type DatasheetRefusalReason =
  | "chemistry-out-of-scope"
  | "no-matching-eodv-group"
  | "series-not-measured"
  | "no-anchor-row";

export type DatasheetDerivation =
  | { ok: true; curve: DatasheetCurve }
  | { ok: false; reason: DatasheetRefusalReason; detail: string };

/**
 * How a printed series is normalised to a capacity fraction.
 *
 * `own-row` is the lead-acid rule: one product, one anchor row. `rated-capacity`
 * is IEEE Std 1115-2025 Annex C equation C.1: one printed rated capacity per
 * cell, and an explicit anchor for the rating basis.
 */
export type CurveNormalisation =
  | { kind: "own-row"; minutes: number }
  | { kind: "rated-capacity"; ratedAh: number; anchorMinutes: number };

type ReferenceResolution =
  | { ok: true; reference: number; anchorMinutes: number }
  | { ok: false; reason: "no-anchor-row"; detail: string };

function resolveReference(
  group: Record<string, number>,
  normalisation: CurveNormalisation,
): ReferenceResolution {
  if (normalisation.kind === "own-row") {
    const anchorAmps: number | undefined = group[String(normalisation.minutes)];
    if (anchorAmps === undefined) {
      return {
        ok: false,
        reason: "no-anchor-row",
        detail:
          `No ${normalisation.minutes}-minute row; the series cannot be ` +
          "normalised to its own reference row, and dividing by nameplate " +
          "capacity would import the ~2x amps offset EBATT-408 measured.",
      };
    }
    return {
      ok: true,
      reference: (anchorAmps * normalisation.minutes) / 60,
      anchorMinutes: normalisation.minutes,
    };
  }
  const { ratedAh, anchorMinutes } = normalisation;
  if (!Number.isFinite(ratedAh) || ratedAh <= 0) {
    return {
      ok: false,
      reason: "no-anchor-row",
      detail:
        `No usable printed 5-hour (C5) rated capacity (received ${ratedAh}); ` +
        "the Annex C C.1 fraction cannot be formed without one.",
    };
  }
  return { ok: true, reference: ratedAh, anchorMinutes };
}

/**
 * Derive a capacity-fraction curve from one product's own discharge rows at one
 * end-of-discharge voltage under the caller's normalisation rule.
 *
 * REFUSES rather than degrades. In order: exact EODV-group match, measured
 * provenance (`classifyRateSeries` is the sole verdict authority), and a
 * usable normalisation reference.
 */
export function deriveCurve(
  rates: DischargeRateMap,
  endOfDischargeVoltage: number,
  normalisation: CurveNormalisation,
): DatasheetDerivation {
  const key = Object.keys(rates).find(
    (k) => Number.parseFloat(k) === endOfDischargeVoltage,
  );
  if (key === undefined) {
    return {
      ok: false,
      reason: "no-matching-eodv-group",
      detail:
        `No discharge group at exactly ${endOfDischargeVoltage} V/cell. A ` +
        "capacity rating factor is keyed to one minimum cell voltage " +
        "(ADR-016 (g)); a neighbouring group is a different quantity.",
    };
  }
  const group = rates[key];

  const verdict = classifyRateSeries(group);
  if (verdict.provenance !== "measured") {
    return { ok: false, reason: "series-not-measured", detail: verdict.reason };
  }

  const reference = resolveReference(group, normalisation);
  if (!reference.ok) return reference;

  const fractions: Record<number, number> = {};
  for (const [durationKey, amps] of Object.entries(group)) {
    /** Deliberately unguarded: `duration_minutes` is `INTEGER NOT NULL` in D1
     * and `z.number().int().positive()` at every ingest, so a non-numeric key
     * is unreachable; a guard would be policy and let this drift from
     * `classifyRateSeries`'s own read of the same rows. */
    const t = Number.parseInt(durationKey, 10);
    fractions[t] = (amps * t) / 60 / reference.reference;
  }
  const durations = Object.keys(fractions).map(Number);

  return {
    ok: true,
    curve: {
      endVoltageVpc: Number.parseFloat(key),
      anchorMinutes: reference.anchorMinutes,
      fractions,
      measuredRange: {
        minMinutes: Math.min(...durations),
        maxMinutes: Math.max(...durations),
      },
      pointCount: durations.length,
    },
  };
}
