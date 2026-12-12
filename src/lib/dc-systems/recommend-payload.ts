/**
 * Recommendation → API payload (EBATT-670): the FR-402 gate fields plus the
 * publisher, brand and version of the recommended dc_systems row, and the
 * OD-39 rating basis of the row (EBATT-725). Shared by
 * POST /api/v1/dc-systems/recommend and the configureDcSystem AI tool.
 * Client-safe plain plumbing (no `server-only`).
 */
import type { DcRecommendedSystem } from "@/lib/calculations/shared/dc-system-types";
import { ratingBasisOf, type DcRecommendedSystemPayload, type DcSystemCandidateRow } from "./types";

export function decorateRecommendation(
  rec: DcRecommendedSystem | null,
  rowsById: ReadonlyMap<number, DcSystemCandidateRow>,
): DcRecommendedSystemPayload | null {
  if (rec === null) return null;
  const row = rowsById.get(rec.system.id);
  // rowsById is built from the rows the candidates were mapped from, so a miss
  // is a programming error, not a data state: fail loudly (outer catch → 500 envelope).
  if (row === undefined) throw new Error(`recommended dc_systems id ${rec.system.id} missing from prefilter rows`);
  return {
    ...rec,
    reviewStatus: row.review_status,
    dataVintage: row.data_vintage,
    priceIndicative: true as const,
    // Unreachable in practice: the prefilter's inner join on organisations
    // excludes NULL owners. `?? ""` only satisfies the nullable column type.
    publisherOrgId: row.publisher_org_id ?? "",
    publisherName: row.publisher_name,
    brandName: row.brand_name,
    systemVersion: row.version,
    ratingBasis: ratingBasisOf(row),
  };
}
