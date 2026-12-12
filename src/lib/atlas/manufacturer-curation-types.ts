/**
 * EBATT-241 Sprint 1 — types for the ebatt-owned manufacturer-tier curation overlay.
 *
 * Tier is an operator-curated allowlist rank consumed by the Atlas confidence
 * model (atlas engine maps 1->100, 2->75, 3->50, 4->25; >4 or null -> 0.0).
 * It lives in atlas_manufacturer_curation, NOT on atlas_manufacturers (which the
 * atlas INSERT OR REPLACE emit would clobber).
 */

/** Best (highest-trust) tier. Engine scores tier 1 at 100. */
export const MIN_TIER = 1;
/** Lowest curated tier. Engine scores tier 4 at 25; >4 or null -> 0.0. */
export const MAX_TIER = 4;

/** A row of the atlas_manufacturer_curation overlay table. */
export interface ManufacturerCurationRow {
  manufacturer_id: string;
  /** Curated allowlist rank 1..4, or null when cleared / never set (-> 0.0). */
  tier: number | null;
  /** Identity of the operator who last set the tier (audit). */
  tier_set_by: string | null;
  /** Free-text justification for the curated tier (audit). */
  tier_rationale: string | null;
  /** ISO-8601 timestamp of the last write. */
  updated_at: string;
}
