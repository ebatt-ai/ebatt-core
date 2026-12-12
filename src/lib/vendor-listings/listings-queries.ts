/**
 * D1 query helpers for vendor_listings (EBATT-228a Sprint 2).
 * Owner-scoped helpers always include `AND manufacturer_id = ?` in the WHERE clause.
 * listActiveListings is the public-read helper — no manufacturerId arg.
 * Soft-delete only: `deleted_at` is set; rows are never hard-deleted.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  VendorListingCategory,
  VendorListingFilter,
  VendorListingRow,
  VendorMatchSummary,
} from "./types";
import type {
  VendorListingCreateInput,
  VendorListingUpdateInput,
} from "./listings-schemas";

const PUBLIC_LIST_DEFAULT_LIMIT = 10;
const OWNER_LIST_DEFAULT_LIMIT = 50;

function serialiseSpecs(specs: VendorListingCreateInput["specifications_json"]): string {
  return JSON.stringify(specs);
}

function serialiseCerts(
  certs: VendorListingCreateInput["certifications_json"] | null | undefined,
): string | null {
  return certs == null ? null : JSON.stringify(certs);
}

export async function createListing(
  db: D1Database,
  manufacturerId: number,
  input: VendorListingCreateInput,
): Promise<VendorListingRow> {
  const id = crypto.randomUUID();
  const row = await db
    .prepare(
      `INSERT INTO vendor_listings
        (id, manufacturer_id, category, product_name, brand, model,
         specifications_json, price_amount, price_currency, price_type, moq,
         lead_time_days, warranty_years, country_code, region_code,
         service_area_json, certifications_json, expires_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      id,
      manufacturerId,
      input.category,
      input.product_name,
      input.brand ?? null,
      input.model ?? null,
      serialiseSpecs(input.specifications_json),
      input.price_amount ?? null,
      input.price_currency ?? "AUD",
      input.price_type ?? "unit",
      input.moq ?? 1,
      input.lead_time_days ?? null,
      input.warranty_years ?? null,
      input.country_code ?? null,
      input.region_code ?? null,
      input.service_area_json ?? null,
      serialiseCerts(input.certifications_json),
      input.expires_at ?? null,
    )
    .first<VendorListingRow>();
  if (!row) throw new Error("createListing: INSERT did not return a row");
  return row;
}

export async function listListings(
  db: D1Database,
  manufacturerId: number,
  filter: VendorListingFilter = {},
): Promise<VendorListingRow[]> {
  const limit = filter.limit ?? OWNER_LIST_DEFAULT_LIMIT;
  const offset = filter.offset ?? 0;
  const result = await db
    .prepare(
      `SELECT * FROM vendor_listings
       WHERE manufacturer_id = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(manufacturerId, limit, offset)
    .all<VendorListingRow>();
  return result.results ?? [];
}

export async function listActiveListings(
  db: D1Database,
  filter: VendorListingFilter = {},
): Promise<VendorListingRow[]> {
  const limit = filter.limit ?? PUBLIC_LIST_DEFAULT_LIMIT;
  const offset = filter.offset ?? 0;
  const result = await db
    .prepare(
      `SELECT * FROM vendor_listings
       WHERE status = 'active'
         AND available = 1
         AND deleted_at IS NULL
         AND (? IS NULL OR country_code = ?)
         AND (? IS NULL OR region_code = ?)
         AND (? IS NULL OR category = ?)
       ORDER BY updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(
      filter.countryCode ?? null,
      filter.countryCode ?? null,
      filter.regionCode ?? null,
      filter.regionCode ?? null,
      filter.category ?? null,
      filter.category ?? null,
      limit,
      offset,
    )
    .all<VendorListingRow>();
  return result.results ?? [];
}

export async function getListingById(
  db: D1Database,
  listingId: string,
  manufacturerId?: number,
): Promise<VendorListingRow | null> {
  if (manufacturerId !== undefined) {
    return db
      .prepare(
        `SELECT * FROM vendor_listings
         WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL`,
      )
      .bind(listingId, manufacturerId)
      .first<VendorListingRow>();
  }
  return db
    .prepare(`SELECT * FROM vendor_listings WHERE id = ? AND deleted_at IS NULL`)
    .bind(listingId)
    .first<VendorListingRow>();
}

export async function updateListing(
  db: D1Database,
  listingId: string,
  manufacturerId: number,
  input: VendorListingUpdateInput,
): Promise<VendorListingRow | null> {
  const sets: string[] = [];
  const binds: unknown[] = [];

  const push = (col: string, value: unknown) => {
    sets.push(`${col} = ?`);
    binds.push(value);
  };

  if (input.category !== undefined) push("category", input.category);
  if (input.product_name !== undefined) push("product_name", input.product_name);
  if (input.brand !== undefined) push("brand", input.brand ?? null);
  if (input.model !== undefined) push("model", input.model ?? null);
  if (input.specifications_json !== undefined) {
    push("specifications_json", serialiseSpecs(input.specifications_json));
  }
  if (input.price_amount !== undefined) push("price_amount", input.price_amount ?? null);
  if (input.price_currency !== undefined) push("price_currency", input.price_currency);
  if (input.price_type !== undefined) push("price_type", input.price_type);
  if (input.moq !== undefined) push("moq", input.moq);
  if (input.lead_time_days !== undefined) push("lead_time_days", input.lead_time_days ?? null);
  if (input.warranty_years !== undefined) push("warranty_years", input.warranty_years ?? null);
  if (input.country_code !== undefined) push("country_code", input.country_code ?? null);
  if (input.region_code !== undefined) push("region_code", input.region_code ?? null);
  if (input.service_area_json !== undefined) {
    push("service_area_json", input.service_area_json ?? null);
  }
  if (input.certifications_json !== undefined) {
    push("certifications_json", serialiseCerts(input.certifications_json));
  }
  if (input.expires_at !== undefined) push("expires_at", input.expires_at ?? null);
  if (input.status !== undefined) {
    push("status", input.status);
    if (input.status === "pending") push("rejection_reason", null);
  }

  sets.push("updated_at = unixepoch()");

  const sql = `UPDATE vendor_listings
       SET ${sets.join(", ")}
       WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL
       RETURNING *`;
  binds.push(listingId, manufacturerId);

  return db.prepare(sql).bind(...binds).first<VendorListingRow>();
}

export async function softDeleteListing(
  db: D1Database,
  listingId: string,
  manufacturerId: number,
): Promise<{ deleted: boolean }> {
  const result = await db
    .prepare(
      `UPDATE vendor_listings
       SET deleted_at = unixepoch(), updated_at = unixepoch()
       WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL`,
    )
    .bind(listingId, manufacturerId)
    .run();
  return { deleted: (result.meta?.changes ?? 0) > 0 };
}

export async function listPendingListings(
  db: D1Database,
  limit: number = 50,
  offset: number = 0,
): Promise<VendorListingRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM vendor_listings
       WHERE status = 'pending' AND deleted_at IS NULL
       ORDER BY listed_at ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<VendorListingRow>();
  return result.results ?? [];
}

export async function approveListing(
  db: D1Database,
  listingId: string,
): Promise<VendorListingRow | null> {
  return db
    .prepare(
      `UPDATE vendor_listings
       SET status = 'active', rejection_reason = NULL, updated_at = unixepoch()
       WHERE id = ? AND deleted_at IS NULL
       RETURNING *`,
    )
    .bind(listingId)
    .first<VendorListingRow>();
}

export async function rejectListing(
  db: D1Database,
  listingId: string,
  reason: string,
): Promise<VendorListingRow | null> {
  return db
    .prepare(
      `UPDATE vendor_listings
       SET status = 'rejected', rejection_reason = ?, updated_at = unixepoch()
       WHERE id = ? AND deleted_at IS NULL
       RETURNING *`,
    )
    .bind(reason, listingId)
    .first<VendorListingRow>();
}

interface VendorListingRowWithManufacturer extends VendorListingRow {
  manufacturer_name: string;
}

function parseCertifications(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function toVendorMatchSummary(row: VendorListingRowWithManufacturer): VendorMatchSummary {
  return {
    id: row.id,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    category: row.category,
    productName: row.product_name,
    brand: row.brand,
    priceAmount: row.price_amount,
    priceCurrency: row.price_currency,
    certifications: parseCertifications(row.certifications_json),
    leadTimeDays: row.lead_time_days,
    warrantyYears: row.warranty_years,
    countryCode: row.country_code,
    regionCode: row.region_code,
  };
}

/**
 * Public-read listings with manufacturer name JOIN, projected to VendorMatchSummary.
 * EBATT-230 §4.4 option (a) — additive sibling of listActiveListings, leaves the
 * existing helper byte-stable for 228a/228b consumers (admin queue, vendor portal).
 *
 * The `manufacturers.name` column is the public-by-design display string for vendors;
 * `vendor_leads.contact_details_json` and login emails are intentionally NOT projected
 * here (anonymisation gate, EBATT-230 §2.4).
 */
export async function listActiveListingsWithManufacturerName(
  db: D1Database,
  filter: VendorListingFilter = {},
): Promise<VendorMatchSummary[]> {
  const limit = filter.limit ?? PUBLIC_LIST_DEFAULT_LIMIT;
  const offset = filter.offset ?? 0;
  const result = await db
    .prepare(
      `SELECT l.id, l.manufacturer_id, m.name AS manufacturer_name,
              l.category, l.product_name, l.brand, l.price_amount, l.price_currency,
              l.certifications_json, l.lead_time_days, l.warranty_years,
              l.country_code, l.region_code
       FROM vendor_listings l
       JOIN manufacturers m ON m.id = l.manufacturer_id
       WHERE l.status = 'active'
         AND l.available = 1
         AND l.deleted_at IS NULL
         AND (? IS NULL OR l.country_code = ?)
         AND (? IS NULL OR l.region_code = ?)
         AND (? IS NULL OR l.category = ?)
       ORDER BY l.updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(
      filter.countryCode ?? null,
      filter.countryCode ?? null,
      filter.regionCode ?? null,
      filter.regionCode ?? null,
      filter.category ?? null,
      filter.category ?? null,
      limit,
      offset,
    )
    .all<
      Pick<
        VendorListingRow,
        | "id"
        | "manufacturer_id"
        | "category"
        | "product_name"
        | "brand"
        | "price_amount"
        | "price_currency"
        | "certifications_json"
        | "lead_time_days"
        | "warranty_years"
        | "country_code"
        | "region_code"
      > & { manufacturer_name: string }
    >();
  return (result.results ?? []).map((row) =>
    toVendorMatchSummary({
      ...(row as unknown as VendorListingRowWithManufacturer),
      category: row.category as VendorListingCategory,
    }),
  );
}
