/**
 * D1 queries for the `cost_benchmarks` reference table — EBATT-227 Sprint 1.
 *
 * Read-only helpers consumed by the layered `resolveCostConfig` service
 * (Sprint 2). Pattern mirrors `src/lib/quotes/response-queries.ts`.
 *
 * Spec: docs/agent-comms/EBATT-227/SPEC.md §5 Sprint 1
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { CostBenchmarkRow } from './cost-data-types';

export interface ListBenchmarksArgs {
  /** ISO 3166-1 alpha-2 country code. */
  countryCode: string;
  /** Optional sub-national code; when supplied, both region-specific and national rows are returned. */
  regionCode?: string | null;
}

/**
 * List benchmark rows for a country. When `regionCode` is supplied the
 * result set covers both region-specific rows and national-fallback
 * rows (region_code IS NULL) in one round-trip; the caller filters by
 * technology and picks the first match per the layered resolver order.
 *
 * Ordering: region-specific rows precede national rows so the layer-2
 * cascade can `find` the first match without re-sorting. Within each
 * group, rows are ordered by source for deterministic preference.
 */
export async function listBenchmarks(
  db: D1Database,
  { countryCode, regionCode }: ListBenchmarksArgs,
): Promise<CostBenchmarkRow[]> {
  if (regionCode) {
    const result = await db
      .prepare(
        `SELECT id, country_code, region_code, technology, cost_per_unit, unit,
                currency, source, effective_date, expires_at, confidence
         FROM cost_benchmarks
         WHERE country_code = ?
           AND (region_code = ? OR region_code IS NULL)
         ORDER BY CASE WHEN region_code IS NULL THEN 1 ELSE 0 END, source`,
      )
      .bind(countryCode, regionCode)
      .all<CostBenchmarkRow>();
    return (result.results as CostBenchmarkRow[]) ?? [];
  }

  const result = await db
    .prepare(
      `SELECT id, country_code, region_code, technology, cost_per_unit, unit,
              currency, source, effective_date, expires_at, confidence
       FROM cost_benchmarks
       WHERE country_code = ? AND region_code IS NULL
       ORDER BY source`,
    )
    .bind(countryCode)
    .all<CostBenchmarkRow>();
  return (result.results as CostBenchmarkRow[]) ?? [];
}
