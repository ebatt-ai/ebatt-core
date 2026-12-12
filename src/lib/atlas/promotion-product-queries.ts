/**
 * EBATT-317 Sprint 5 — D1 read loaders for the promote-product route.
 *
 * Four parameterized SELECT loaders the `POST /promote-product` route needs to
 * assemble a promotion but that no existing query provides at the right shape:
 *   - the full atlas product row (incl. the atlas TEXT `manufacturer_id` +
 *     `source_url` that `curation-queries.getAtlasProduct` omits),
 *   - the atlas manufacturer detail (stage + source-balance flag drive the gates),
 *   - the product's certificates joined to their citation `source_url`
 *     (document-candidate building), and
 *   - the existing core-catalog battery by natural key (overwrite protection +
 *     prior-values snapshot).
 *
 * Kept OUT of `curation-queries.ts` (already 210 lines; the four loaders + their
 * types would push it over the 300-line file gate — plan §3.F fallback F-queries).
 * Read-only: no writes here. Every value is bound; no string interpolation.
 */
import type { D1Database } from "@/lib/cloudflare-types";

/**
 * Full atlas product row for promotion. A superset of `AtlasProductSpecSource`
 * (EBATT-316) — the same object also feeds `deriveReadiness`. `manufacturer_id`
 * is the atlas TEXT id (distinct from the core numeric `manufacturers.id`).
 */
export interface AtlasPromotionProduct {
  manufacturer_id: string;
  model_number: string;
  chemistry: string;
  application_type: string;
  voltage_nominal: number | null;
  capacity_ah: number | null;
  source_url: string | null;
}

/** Atlas manufacturer detail the route resolves + gates on. */
export interface AtlasPromotionManufacturer {
  manufacturer_id: string;
  name: string;
  country: string | null;
  web_url: string | null;
  atlas_stage: string;
  source_balance_satisfied: 0 | 1;
}

/** One atlas certificate row + its citation `source_url` (LEFT JOIN, null on miss). */
export interface PromotionCertRow {
  certificate_id: string;
  product_id: string | null;
  cert_type: string;
  issuer: string;
  issued_date: string | null;
  expires_date: string | null;
  document_url: string | null;
  citation_id: string | null;
  citation_source_url: string | null;
}

/** Existing core-catalog battery snapshot for overwrite protection (plan §3.E). */
export interface ExistingCatalogBattery {
  id: number;
  row: Record<string, unknown>;
  discharge_row_count: number;
}

/**
 * Load the full atlas product row for promotion; null when the id is unknown
 * (drives the route's 404). Selects the promotion superset of the readiness
 * fields plus the atlas `manufacturer_id` and `source_url`.
 */
export async function getAtlasProductForPromotion(
  db: D1Database,
  productId: string,
): Promise<AtlasPromotionProduct | null> {
  const row = await db
    .prepare(
      `SELECT manufacturer_id, model_number, chemistry, application_type,
              voltage_nominal, capacity_ah, source_url
       FROM atlas_products WHERE product_id = ?`,
    )
    .bind(productId)
    .first<AtlasPromotionProduct>();
  return row ?? null;
}

/**
 * Load the atlas manufacturer detail driving the resolve + gates; null when the
 * (atlas TEXT) id is unknown.
 */
export async function getManufacturerForPromotion(
  db: D1Database,
  manufacturerId: string,
): Promise<AtlasPromotionManufacturer | null> {
  const row = await db
    .prepare(
      `SELECT manufacturer_id, name, country, web_url, atlas_stage,
              source_balance_satisfied
       FROM atlas_manufacturers WHERE manufacturer_id = ?`,
    )
    .bind(manufacturerId)
    .first<AtlasPromotionManufacturer>();
  return row ?? null;
}

/**
 * Load the certificates relevant to one product: those scoped to the product AND
 * the manufacturer-level ones (`product_id IS NULL`), each joined to its citation
 * `source_url` so a cert with no `document_url` can still resolve a link. Empty
 * array when none.
 */
export async function getProductPromotionCerts(
  db: D1Database,
  manufacturerId: string,
  productId: string,
): Promise<PromotionCertRow[]> {
  const res = await db
    .prepare(
      `SELECT c.certificate_id, c.product_id, c.cert_type, c.issuer,
              c.issued_date, c.expires_date, c.document_url, c.citation_id,
              cit.source_url AS citation_source_url
       FROM atlas_certificates c
       LEFT JOIN atlas_citations cit ON cit.citation_id = c.citation_id
       WHERE c.manufacturer_id = ? AND (c.product_id = ? OR c.product_id IS NULL)`,
    )
    .bind(manufacturerId, productId)
    .all<PromotionCertRow>();
  return res.results ?? [];
}

/**
 * Find the existing core-catalog battery for a (numeric manufacturer_id,
 * model_name) natural key and count its discharge rows, for overwrite protection
 * and the prior-values snapshot. Null when no such battery exists.
 */
export async function getExistingCatalogBattery(
  db: D1Database,
  manufacturerId: number,
  modelName: string,
): Promise<ExistingCatalogBattery | null> {
  const row = await db
    .prepare(`SELECT * FROM batteries WHERE manufacturer_id = ? AND model_name = ?`)
    .bind(manufacturerId, modelName)
    .first<Record<string, unknown>>();
  if (!row) return null;
  const id = Number(row.id);
  const countRow = await db
    .prepare(`SELECT COUNT(*) AS n FROM discharge_rates WHERE battery_id = ?`)
    .bind(id)
    .first<{ n: number }>();
  return { id, row, discharge_row_count: countRow?.n ?? 0 };
}
