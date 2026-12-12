/**
 * Product registry reads (EBATT-687). Every read of `products` in src/ goes through
 * visibleProductClause (products-sql-confinement.test.ts); the Host never widens it.
 * Three deliberate exceptions: the `hidden` overlay term in ./overlays.ts reads `products`
 * without it because that term only subtracts rows; getProductIdForSpec returns an id
 * after the caller's own typed-table visibility check; and orgHasRegistryPresence asks
 * whether an organisation owns any product or brand, an existence test for account deletion
 * that never presents a row to a viewer (EBATT-889 §4.4).
 */
import type { AuthResultAllowAnon } from "@/lib/api/auth-middleware";
import type { D1Database } from "@/lib/cloudflare-types";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import { normalisedSql } from "./registry-writer";
import {
  ANON_READABLE_SPEC_TABLES, toProductView,
  type ProductCategory, type ProductRow, type ProductView, type ProductViewer, type SpecTable,
} from "./types";

const SELECT_FROM =
  "SELECT p.id, p.brand_id, br.name AS brand_name, p.model_number, p.category, p.name, p.spec_table, " +
  "p.spec_id, p.visibility, p.owner_org_id, p.trust_tier, p.review_status, p.data_vintage, p.source_citation, p.status " +
  "FROM products p LEFT JOIN brands br ON br.id = p.brand_id";

/**
 * SPEC amendment A2: `batteries.deactivated_at` is filtered out of today's battery reads
 * (batteries/queries.ts:107, 246), so its product must not resurrect it. Correlated on the PK.
 */
const NOT_DEACTIVATED_BATTERY =
  "NOT (p.spec_table = 'batteries' AND EXISTS (SELECT 1 FROM batteries b " +
  "WHERE b.id = CAST(p.spec_id AS INTEGER) AND b.deactivated_at IS NOT NULL))";

/** MT-P2-S3 (SPEC S-1, S-2): a pending product is never public; its owner sees it as org_private. */
const ACTIVE = "p.status = 'active'";

/**
 * The one registry visibility rule (ADR-046 decision 2; 02 I7; SPEC S-5 of EBATT-687; EBATT-689 S-2).
 * Since EBATT-717 a standard system's product (`dc_systems`) follows the same rule: public only while
 * its row is published, org_private to its publisher otherwise. Anonymous reads stay limited to
 * ANON_READABLE_SPEC_TABLES.
 */
export function visibleProductClause(viewer: ProductViewer): { where: string; binds: string[] } {
  const tail = NOT_DEACTIVATED_BATTERY;
  if (!viewer.authenticated) {
    const marks = ANON_READABLE_SPEC_TABLES.map(() => "?").join(", ");
    return {
      where: `p.visibility = 'public' AND ${ACTIVE} AND p.spec_table IN (${marks}) AND ${tail}`,
      binds: [...ANON_READABLE_SPEC_TABLES],
    };
  }
  if (viewer.orgId === null) return { where: `p.visibility = 'public' AND ${ACTIVE} AND ${tail}`, binds: [] };
  // The operator org reviews every pending product (03-TARGET-ARCHITECTURE.md:78). Bind order is unchanged: [viewer.orgId].
  const operator = viewer.orgId === OPERATOR_ORG_ID ? " OR p.status = 'pending'" : "";
  return {
    where: `((p.visibility = 'public' AND ${ACTIVE}) OR (p.visibility = 'org_private' AND p.owner_org_id = ?)${operator}) AND ${tail}`,
    binds: [viewer.orgId],
  };
}

/** Viewer from an allow-anon auth result: anonymous, or the caller's acting org. */
export function productViewer(auth: Extract<AuthResultAllowAnon, { success: true }>): ProductViewer {
  if (auth.anon) return { authenticated: false, orgId: null };
  return { authenticated: true, orgId: auth.context.actor?.org?.id ?? null };
}

function mapRows(rows: ProductRow[]): ProductView[] {
  const views: ProductView[] = [];
  for (const row of rows) {
    const view = toProductView(row);
    if (view) views.push(view);
    else console.warn(JSON.stringify({ event: "product_unmappable", id: row.id }));
  }
  return views;
}

export interface ProductListFilter {
  category?: ProductCategory;
  limit: number;
  offset: number;
}

/**
 * Visible products, ordered by category, name, id; `total` counts every visible match.
 * `total` is the SQL count, so it includes a visible row whose stored vocabulary is out of
 * range: mapRows drops that row from `products` and warns `product_unmappable`. A second
 * COUNT over mapped rows is deliberately not run (plan §12.6 requirement 4).
 */
export async function listProducts(
  db: D1Database,
  viewer: ProductViewer,
  filter: ProductListFilter,
): Promise<{ products: ProductView[]; total: number }> {
  const visible = visibleProductClause(viewer);
  const clauses = [visible.where];
  const binds: (string | number)[] = [...visible.binds];
  if (filter.category) { clauses.push("p.category = ?"); binds.push(filter.category); }
  const where = clauses.join(" AND ");
  const count = await db.prepare(`SELECT COUNT(*) AS n FROM products p WHERE ${where}`).bind(...binds).first<{ n: number }>();
  const { results } = await db
    .prepare(`${SELECT_FROM} WHERE ${where} ORDER BY p.category, p.name, p.id LIMIT ? OFFSET ?`)
    .bind(...binds, filter.limit, filter.offset)
    .all<ProductRow>();
  return { products: mapRows(results ?? []), total: count?.n ?? 0 };
}

export interface ProductMatchKey { brand: string; modelNumber: string; category: ProductCategory }

/**
 * Search-before-create (ADR-046 decision 6; 02 I6; SPEC S-6): the product visible to `viewer` whose
 * brand name and model number normalise to `key`'s and whose category matches. Public rows win,
 * then the lowest id. `model_number_norm` is the stored normalised form (0097).
 */
export async function findMatchingProduct(
  db: D1Database, viewer: ProductViewer, key: ProductMatchKey,
): Promise<ProductView | null> {
  const visible = visibleProductClause(viewer);
  const row = await db
    .prepare(
      `${SELECT_FROM} WHERE ${visible.where} AND ${normalisedSql("br.name")} = ${normalisedSql("?")} ` +
        `AND p.model_number_norm = ${normalisedSql("?")} AND p.category = ? ` +
        "ORDER BY p.visibility = 'public' DESC, p.id LIMIT 1",
    )
    .bind(...visible.binds, key.brand, key.modelNumber, key.category)
    .first<ProductRow>();
  return row ? (mapRows([row])[0] ?? null) : null;
}

/** One visible product, or null (absent and invisible are indistinguishable to the caller). */
export async function getProductById(db: D1Database, viewer: ProductViewer, id: string): Promise<ProductView | null> {
  const visible = visibleProductClause(viewer);
  const row = await db.prepare(`${SELECT_FROM} WHERE ${visible.where} AND p.id = ?`).bind(...visible.binds, id).first<ProductRow>();
  return row ? (mapRows([row])[0] ?? null) : null;
}

/**
 * EBATT-889 §4.4: whether `orgId` owns a product or publishes a brand. An existence check for
 * the account-deletion `personal_org_in_trade` refusal — the org is the subject, not a viewer, so
 * no `visibleProductClause` applies and no row is returned. Kept here so the registry read stays
 * confined to this module (products-sql-confinement.test.ts).
 */
export async function orgHasRegistryPresence(db: D1Database, orgId: string): Promise<boolean> {
  const row = await db
    .prepare(
      "SELECT 1 WHERE EXISTS (SELECT 1 FROM products p WHERE p.owner_org_id = ?1) " +
        "OR EXISTS (SELECT 1 FROM brands b WHERE b.publisher_org_id = ?1) LIMIT 1",
    )
    .bind(orgId)
    .first();
  return Boolean(row);
}

/**
 * The product id registered for one typed row, or null when no writer has registered it (§5 Known gaps).
 * Returns an id only; the caller has already passed the typed table's own visibility check.
 */
export async function getProductIdForSpec(db: D1Database, specTable: SpecTable, specId: string): Promise<string | null> {
  const row = await db
    .prepare("SELECT id FROM products WHERE spec_table = ? AND spec_id = ?")
    .bind(specTable, specId)
    .first<{ id: string }>();
  return row?.id ?? null;
}
