/**
 * The typed spec row behind a product (EBATT-687). Engineering values only: money columns are removed,
 * because commercial terms belong on offers (ADR-046 decision 3; SPEC S-6), and internal bookkeeping
 * columns (migration 0102's `last_review_id`) are removed so the pointer stays internal. The SQL per
 * table is fixed; the table name never comes from the request.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProductView, SpecTable } from "./types";

const SPEC_SELECT: Record<SpecTable, { sql: string; integerId: boolean }> = {
  batteries: {
    sql: "SELECT b.*, m.name AS manufacturer_name FROM batteries b JOIN manufacturers m ON m.id = b.manufacturer_id WHERE b.id = ?",
    integerId: true,
  },
  power_components: {
    sql: "SELECT pc.*, m.name AS manufacturer_name FROM power_components pc JOIN manufacturers m ON m.id = pc.manufacturer_id WHERE pc.id = ?",
    integerId: false,
  },
  cabinets: { sql: "SELECT * FROM cabinets WHERE id = ?", integerId: false },
  dc_systems: { sql: "SELECT * FROM dc_systems WHERE id = ?", integerId: true },
};

/** Commercial columns of the typed tables (0079:31, 0063:26-27, 0090:21). */
export const SPEC_MONEY_COLUMNS = ["indicative_price", "currency", "total_price", "currency_type", "price_minor"] as const;
/** Internal bookkeeping columns of the typed tables that must not be served to a caller. Migration
 *  0102 (EBATT-711) adds `last_review_id` to power_components and cabinets; a `SELECT *` carries it. */
export const SPEC_INTERNAL_COLUMNS = ["last_review_id"] as const;

/** The typed row for a product, or null when the product has no pointer or the row is gone. */
export async function loadTypedSpec(db: D1Database, product: ProductView): Promise<Record<string, unknown> | null> {
  if (product.spec_table === null || product.spec_id === null) return null;
  const { sql, integerId } = SPEC_SELECT[product.spec_table];
  const id = integerId ? Number(product.spec_id) : product.spec_id;
  if (integerId && !Number.isSafeInteger(id)) return null;
  const row = await db.prepare(sql).bind(id).first<Record<string, unknown>>();
  if (!row) return null;
  for (const column of [...SPEC_MONEY_COLUMNS, ...SPEC_INTERNAL_COLUMNS]) delete row[column];
  return row;
}
