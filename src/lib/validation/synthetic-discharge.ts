/**
 * EBATT-408 / #702 — measured vs synthesised discharge-series detection.
 *
 * A synthetic `C/t` fill-in holds DELIVERED AH constant at every duration:
 *   amps = capacity / (duration_minutes / 60)  =>  amps * duration / 60 = const.
 * Real cells deliver LESS charge at higher rates, so delivered Ah RISES with
 * duration. That rise is the signal; DR-MON-001's falling-amps assertion is
 * satisfied by both cases and cannot distinguish them (see SPEC §2.6).
 *
 * This module is the SINGLE shared predicate. The Sprint 2 audit classification
 * (`scripts/audit/EBATT-408-classify.ts`) and the Sprint 4 ingest rule
 * (`DR-SYN-001`) both call it, so the recorded classification and the shipped
 * guard cannot disagree.
 *
 * Deliberately free of `import 'server-only'` and of Node builtins: the audit
 * script imports it from a plain `tsx` process, where `server-only` resolves to
 * the throwing build.
 */

export interface DischargePoint {
  durationMinutes: number;
  amps: number;
}

export type Provenance = "measured" | "derived" | "unknown";

export interface ClassificationResult {
  provenance: Provenance;
  /** (max - min) / median of delivered Ah across the series. */
  relativeSpread: number;
  /** Delivered Ah, ordered by ascending duration. */
  deliveredAh: number[];
  /** Number of DISTINCT durations, not the input array length. */
  pointCount: number;
  /** Human-readable justification, quoted verbatim into the finding. */
  reason: string;
}

/**
 * Tolerance below which delivered Ah counts as constant.
 *
 * Re-checked against Sprint 1's production capture before this module shipped,
 * as SPEC §4.1 requires. Running `scripts/audit/EBATT-408-classify.ts` over
 * `scripts/audit/data/EBATT-408-raw-output.json` (2 813 rows, 224 series) shows
 * this value sits between the two populations with margin on both sides: no
 * VRLA series falls at or below it, and every LiFePO4 series sits many orders of
 * magnitude beneath it. The exact margins are in that script's output, which is
 * the evidence Sprint 3 cites — not this comment.
 */
export const CONSTANT_AH_TOLERANCE = 0.01;

/** Minimum distinct durations before a verdict is possible (plan: "three or more"). */
export const MIN_POINTS_FOR_VERDICT = 3;

/**
 * Classify a discharge series as measured datasheet data, synthetic `C/t`
 * fill-in, or indeterminate. The verdict table is SPEC §4.1's, implemented
 * without latitude:
 *
 * | Condition                                                | Verdict    |
 * |----------------------------------------------------------|------------|
 * | fewer than MIN_POINTS_FOR_VERDICT distinct durations      | `unknown`  |
 * | relativeSpread <= tolerance                               | `derived`  |
 * | relativeSpread > tolerance and delivered Ah non-decreasing | `measured` |
 * | relativeSpread > tolerance and delivered Ah not monotone   | `unknown`  |
 *
 * Does not mutate `points`.
 *
 * Degenerate case, documented rather than fixed: when the median delivered Ah is
 * 0 the spread is `Infinity`, which falls through to the monotonicity branch, so
 * an all-zero series returns `measured`. Unreachable through any ingest path —
 * `dischargeRateImportRowSchema` and `extractedDischargeRateSchema` both require
 * positive `amps` and positive `duration_minutes`. SPEC §4.1 fixes this
 * algorithm, so it is not deviated from here; if a guard is ever wanted it
 * belongs with `DR-SYN-001` in Sprint 4, not in this shared predicate.
 */
export function classifyDischargeSeries(
  points: DischargePoint[],
  tolerance: number = CONSTANT_AH_TOLERANCE,
): ClassificationResult {
  const sorted = [...points].sort((a, b) => a.durationMinutes - b.durationMinutes);
  const deliveredAh = sorted.map((p) => (p.amps * p.durationMinutes) / 60);
  const pointCount = new Set(sorted.map((p) => p.durationMinutes)).size;

  if (pointCount < MIN_POINTS_FOR_VERDICT) {
    return {
      provenance: "unknown",
      relativeSpread: NaN,
      deliveredAh,
      pointCount,
      reason:
        `Only ${pointCount} distinct duration(s); at least ` +
        `${MIN_POINTS_FOR_VERDICT} are needed to tell a curve from a point.`,
    };
  }

  const min = Math.min(...deliveredAh);
  const max = Math.max(...deliveredAh);
  const ordered = [...deliveredAh].sort((a, b) => a - b);
  const mid = Math.floor(ordered.length / 2);
  const median =
    ordered.length % 2 ? ordered[mid] : (ordered[mid - 1] + ordered[mid]) / 2;
  const relativeSpread = median > 0 ? (max - min) / median : Infinity;

  if (relativeSpread <= tolerance) {
    return {
      provenance: "derived",
      relativeSpread,
      deliveredAh,
      pointCount,
      reason:
        `Delivered Ah is constant to within ${(relativeSpread * 100).toFixed(3)}% ` +
        `across ${pointCount} durations — the signature of C/t fill-in (#702), ` +
        `not of a measured discharge curve.`,
    };
  }

  // Real cells deliver MORE charge at lower rates, so delivered Ah rises with
  // duration. A series that spreads without rising is neither pattern.
  const rises = deliveredAh.every((ah, i) => i === 0 || ah >= deliveredAh[i - 1]);
  return rises
    ? {
        provenance: "measured",
        relativeSpread,
        deliveredAh,
        pointCount,
        reason:
          `Delivered Ah rises with duration (spread ` +
          `${(relativeSpread * 100).toFixed(1)}%), consistent with a measured curve.`,
      }
    : {
        provenance: "unknown",
        relativeSpread,
        deliveredAh,
        pointCount,
        reason:
          `Delivered Ah varies by ${(relativeSpread * 100).toFixed(1)}% but is ` +
          `not monotone in duration; neither C/t fill-in nor a well-formed curve.`,
      };
}
