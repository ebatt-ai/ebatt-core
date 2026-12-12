/**
 * EBATT-315 Sprint 5 — D1 queries for the append-only Atlas→catalog promotion
 * audit log (`atlas_promotions`, created by migration 0066). Raw parameterized
 * SQL, mirroring kb-writer.ts / manufacturer-curation-queries.ts. Append-only:
 * `id` (PK) makes every promotion a distinct row, so re-promoting the same
 * product simply appends a second audit entry — there is no upsert/dedup here.
 * Dark module: the writer is EBATT-317 (promotion engine), the readers are
 * EBATT-317/319 (surfacing). Every nullable column binds `?? null` because D1
 * rejects `undefined` (see kb-writer.ts).
 */
import type { D1Database } from "@/lib/cloudflare-types";

/** One `atlas_promotions` row (SPEC.md §4 verbatim). Nullable cols are `| null`. */
export interface PromotionRow {
  id: string;
  atlas_product_id: string;
  atlas_manufacturer_id: string;
  battery_id: number | null; // plain column, NO FK — the log must survive battery deletion
  promoted_by: string; // user id
  promoted_by_email: string;
  promoted_at: string; // ISO (atlas overlay convention, matches 0052 decided_at)
  chemistry_mapped: string;
  discharge_rows_copied: number;
  documents_mirrored: number;
  documents_linked: number;
  stage_flip_result: string | null; // 'already_approved' | 'flipped' | 'failed: <err>'
  prior_values_json: string | null; // snapshot when overwriting an existing catalog row
  notes: string | null;
}

/**
 * Append one promotion audit row. Plain INSERT (never upsert): the `id` PK is the
 * caller-supplied unique key, so two promotions of the same product produce two
 * rows. All 14 columns bind positionally; the 4 nullable columns use `?? null`.
 */
export async function insertPromotion(
  db: D1Database,
  row: PromotionRow,
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO atlas_promotions
         (id, atlas_product_id, atlas_manufacturer_id, battery_id, promoted_by,
          promoted_by_email, promoted_at, chemistry_mapped, discharge_rows_copied,
          documents_mirrored, documents_linked, stage_flip_result,
          prior_values_json, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      row.id,
      row.atlas_product_id,
      row.atlas_manufacturer_id,
      row.battery_id ?? null,
      row.promoted_by,
      row.promoted_by_email,
      row.promoted_at,
      row.chemistry_mapped,
      row.discharge_rows_copied,
      row.documents_mirrored,
      row.documents_linked,
      row.stage_flip_result ?? null,
      row.prior_values_json ?? null,
      row.notes ?? null,
    )
    .run();
}

/**
 * EBATT-317 Sprint 5 — record the final manufacturer stage-flip outcome on an
 * already-inserted promotion audit row (plan §3.D PRIMARY: the batch inserts a
 * provisional value, the best-effort flip runs AFTER a successful batch, then this
 * UPDATE stamps the final `'flipped'` / `'failed: <err>'`). Single bound UPDATE by PK.
 */
export async function updatePromotionStageFlipResult(
  db: D1Database,
  promotionId: string,
  result: string,
): Promise<void> {
  await db
    .prepare(`UPDATE atlas_promotions SET stage_flip_result = ? WHERE id = ?`)
    .bind(result, promotionId)
    .run();
}

/**
 * List every promotion for one atlas product, oldest first (`promoted_at, id`).
 * The raw D1 row maps 1:1 to PromotionRow (SQL NULL → JS null matches the `| null`
 * fields), so no conversion is needed. Empty array when the product was never promoted.
 */
export async function listPromotionsByProduct(
  db: D1Database,
  productId: string,
): Promise<PromotionRow[]> {
  const res = await db
    .prepare(
      `SELECT id, atlas_product_id, atlas_manufacturer_id, battery_id, promoted_by,
              promoted_by_email, promoted_at, chemistry_mapped, discharge_rows_copied,
              documents_mirrored, documents_linked, stage_flip_result,
              prior_values_json, notes
       FROM atlas_promotions
       WHERE atlas_product_id = ?
       ORDER BY promoted_at, id`,
    )
    .bind(productId)
    .all<PromotionRow>();
  return res.results ?? [];
}

/**
 * Count how many DISTINCT atlas products a manufacturer has ever had promoted.
 * Uses COUNT(DISTINCT ...) so multiple promotions of the same product count once.
 * Returns 0 when the manufacturer has no promotions.
 */
export async function promotedProductCountForManufacturer(
  db: D1Database,
  manufacturerId: string,
): Promise<number> {
  const row = await db
    .prepare(
      `SELECT COUNT(DISTINCT atlas_product_id) AS n
       FROM atlas_promotions
       WHERE atlas_manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .first<{ n: number }>();
  return row?.n ?? 0;
}
