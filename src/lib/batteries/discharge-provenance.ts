/**
 * EBATT-416 §4.3 — `DischargeRateMap` → EBATT-408 detector adapter.
 *
 * EBATT-408's `classifyDischargeSeries` is the SOLE verdict authority. This
 * module contains NO tolerance, NO threshold and NO verdict branch: it only
 * translates the display type (`DischargeRateMap`, string-keyed) into the
 * detector's type (`DischargePoint[]`, number-typed), so the classification a
 * user sees and the classification EBATT-408 recorded cannot diverge.
 *
 * Two constraints on any future edit to this file, both load-bearing:
 *
 * 1. Deliberately free of `import 'server-only'` and of Node builtins
 *    (`fs`/`path`/`os`/`child_process`). EBATT-416 Sprint 2 imports this module
 *    from a `'use client'` component, and `synthetic-discharge.ts:15-18`
 *    documents the same omission for itself. Adding either breaks the client
 *    surface, and `npm run guard:worker` will not catch it here because this is
 *    not itself a route/middleware/`server-only` module.
 * 2. `classifyDischargeSeries` is called with NO explicit `tolerance`, so
 *    `CONSTANT_AH_TOLERANCE` governs. Hard-coding a tolerance here would create
 *    the second source of truth EBATT-408's ruling exists to prevent; the
 *    Sprint 1 unit tests pin this and fail if it happens.
 *
 * `Number.parseInt(durationKey, 10)` deliberately mirrors
 * `DischargeRateTable.tsx:41`, so the series that is classified is the same
 * series that is rendered. It is intentionally unguarded: `duration_minutes` is
 * `INTEGER NOT NULL` in D1 (`migrations/0003_battery-tables.sql:39`) and
 * `z.number().int().positive()` at every ingest, so a fractional or non-numeric
 * key is unreachable. A guard here would be policy, which §4.3 forbids, and
 * would let classification drift from display.
 */

import {
  classifyDischargeSeries,
  type ClassificationResult,
  type DischargePoint,
} from "@/lib/validation/synthetic-discharge";
import type { DischargeRateMap } from "@/lib/batteries/schemas";

/**
 * Translate one `DischargeRateMap` end-voltage group (duration key → amps) into
 * the detector's point array. Order is not normalised — `classifyDischargeSeries`
 * sorts by duration internally.
 */
export function seriesPoints(group: Record<string, number>): DischargePoint[] {
  return Object.entries(group).map(([durationKey, amps]) => ({
    durationMinutes: Number.parseInt(durationKey, 10),
    amps,
  }));
}

/**
 * Classify a single end-voltage group. Thin wrapper; adds no policy and passes
 * no tolerance, so `CONSTANT_AH_TOLERANCE` governs the verdict.
 */
export function classifyRateSeries(
  group: Record<string, number>,
): ClassificationResult {
  return classifyDischargeSeries(seriesPoints(group));
}

/**
 * Classify every end-voltage group in a map, keyed by the same voltage key.
 *
 * One top-level key = one series = one classification = one `DischargeRateTable`
 * row (EBATT-416 §2), so the result can be indexed directly by the row's key.
 */
export function classifyRateMap(
  rates: DischargeRateMap,
): Record<string, ClassificationResult> {
  const out: Record<string, ClassificationResult> = {};
  for (const voltageKey of Object.keys(rates)) {
    out[voltageKey] = classifyRateSeries(rates[voltageKey]);
  }
  return out;
}
