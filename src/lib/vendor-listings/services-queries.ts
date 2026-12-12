/**
 * D1 query helpers for vendor_services + vendor_leads (EBATT-228a Sprint 3).
 * Services helpers are owner-scoped: every WHERE clause includes `AND manufacturer_id = ?`.
 * Lead helpers are vendor-scoped via the `vendor_id` column on vendor_leads.
 *
 * Anonymisation gate (spec §2.4 / §8.1.C5): listLeadSummariesForVendor MUST NEVER
 * include contact_details_json in its SELECT list. EBATT-229 owns the unlock flow.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  VendorLeadStatus,
  VendorLeadSummary,
  VendorServiceFilter,
  VendorServiceMatchSummary,
  VendorServiceRow,
  VendorServiceType,
} from "./types";
import type {
  VendorServiceCreateInput,
  VendorServiceUpdateInput,
} from "./services-schemas";

const OWNER_LIST_DEFAULT_LIMIT = 50;
const LEAD_LIST_DEFAULT_LIMIT = 50;

function serialiseServiceArea(area: VendorServiceCreateInput["service_area_json"]): string {
  return JSON.stringify(area);
}

function serialiseCerts(
  certs: VendorServiceCreateInput["certifications_json"] | null | undefined,
): string | null {
  return certs == null ? null : JSON.stringify(certs);
}

export async function createService(
  db: D1Database,
  manufacturerId: number,
  input: VendorServiceCreateInput,
): Promise<VendorServiceRow> {
  const id = crypto.randomUUID();
  const row = await db
    .prepare(
      `INSERT INTO vendor_services
        (id, manufacturer_id, service_type, description, pricing_model,
         price_amount, price_currency, country_code, region_code,
         service_area_json, certifications_json, min_system_size_kw,
         max_system_size_kw, response_time_hours)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      id,
      manufacturerId,
      input.service_type,
      input.description ?? null,
      input.pricing_model,
      input.price_amount ?? null,
      input.price_currency ?? "AUD",
      input.country_code ?? null,
      input.region_code ?? null,
      serialiseServiceArea(input.service_area_json),
      serialiseCerts(input.certifications_json),
      input.min_system_size_kw ?? null,
      input.max_system_size_kw ?? null,
      input.response_time_hours ?? null,
    )
    .first<VendorServiceRow>();
  if (!row) throw new Error("createService: INSERT did not return a row");
  return row;
}

export async function listServices(
  db: D1Database,
  manufacturerId: number,
  filter: VendorServiceFilter = {},
): Promise<VendorServiceRow[]> {
  const limit = filter.limit ?? OWNER_LIST_DEFAULT_LIMIT;
  const offset = filter.offset ?? 0;
  const result = await db
    .prepare(
      `SELECT * FROM vendor_services
       WHERE manufacturer_id = ? AND deleted_at IS NULL
       ORDER BY updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(manufacturerId, limit, offset)
    .all<VendorServiceRow>();
  return result.results ?? [];
}

export async function getServiceById(
  db: D1Database,
  serviceId: string,
  manufacturerId?: number,
): Promise<VendorServiceRow | null> {
  if (manufacturerId !== undefined) {
    return db
      .prepare(
        `SELECT * FROM vendor_services
         WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL`,
      )
      .bind(serviceId, manufacturerId)
      .first<VendorServiceRow>();
  }
  return db
    .prepare(`SELECT * FROM vendor_services WHERE id = ? AND deleted_at IS NULL`)
    .bind(serviceId)
    .first<VendorServiceRow>();
}

export async function updateService(
  db: D1Database,
  serviceId: string,
  manufacturerId: number,
  input: VendorServiceUpdateInput,
): Promise<VendorServiceRow | null> {
  const sets: string[] = [];
  const binds: unknown[] = [];

  const push = (col: string, value: unknown) => {
    sets.push(`${col} = ?`);
    binds.push(value);
  };

  if (input.service_type !== undefined) push("service_type", input.service_type);
  if (input.description !== undefined) push("description", input.description ?? null);
  if (input.pricing_model !== undefined) push("pricing_model", input.pricing_model);
  if (input.price_amount !== undefined) push("price_amount", input.price_amount ?? null);
  if (input.price_currency !== undefined) push("price_currency", input.price_currency);
  if (input.country_code !== undefined) push("country_code", input.country_code ?? null);
  if (input.region_code !== undefined) push("region_code", input.region_code ?? null);
  if (input.service_area_json !== undefined) {
    push("service_area_json", serialiseServiceArea(input.service_area_json));
  }
  if (input.certifications_json !== undefined) {
    push("certifications_json", serialiseCerts(input.certifications_json));
  }
  if (input.min_system_size_kw !== undefined) {
    push("min_system_size_kw", input.min_system_size_kw ?? null);
  }
  if (input.max_system_size_kw !== undefined) {
    push("max_system_size_kw", input.max_system_size_kw ?? null);
  }
  if (input.response_time_hours !== undefined) {
    push("response_time_hours", input.response_time_hours ?? null);
  }
  if (input.rejection_reason !== undefined) {
    push("rejection_reason", input.rejection_reason ?? null);
  }
  if (input.status !== undefined) {
    push("status", input.status);
  }

  sets.push("updated_at = unixepoch()");

  const sql = `UPDATE vendor_services
       SET ${sets.join(", ")}
       WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL
       RETURNING *`;
  binds.push(serviceId, manufacturerId);

  return db.prepare(sql).bind(...binds).first<VendorServiceRow>();
}

export async function softDeleteService(
  db: D1Database,
  serviceId: string,
  manufacturerId: number,
): Promise<{ deleted: boolean }> {
  const result = await db
    .prepare(
      `UPDATE vendor_services
       SET deleted_at = unixepoch(), updated_at = unixepoch()
       WHERE id = ? AND manufacturer_id = ? AND deleted_at IS NULL`,
    )
    .bind(serviceId, manufacturerId)
    .run();
  return { deleted: (result.meta?.changes ?? 0) > 0 };
}

export async function countLeadsForVendor(
  db: D1Database,
  vendorId: number,
): Promise<number> {
  const row = await db
    .prepare(`SELECT COUNT(*) as count FROM vendor_leads WHERE vendor_id = ?`)
    .bind(vendorId)
    .first<{ count: number }>();
  return row?.count ?? 0;
}

export async function listPendingServices(
  db: D1Database,
  limit: number = 50,
  offset: number = 0,
): Promise<VendorServiceRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM vendor_services
       WHERE status = 'pending' AND deleted_at IS NULL
       ORDER BY listed_at ASC
       LIMIT ? OFFSET ?`,
    )
    .bind(limit, offset)
    .all<VendorServiceRow>();
  return result.results ?? [];
}

export async function approveService(
  db: D1Database,
  serviceId: string,
): Promise<VendorServiceRow | null> {
  return db
    .prepare(
      `UPDATE vendor_services
       SET status = 'active', rejection_reason = NULL, updated_at = unixepoch()
       WHERE id = ? AND deleted_at IS NULL
       RETURNING *`,
    )
    .bind(serviceId)
    .first<VendorServiceRow>();
}

export async function rejectService(
  db: D1Database,
  serviceId: string,
  reason: string,
): Promise<VendorServiceRow | null> {
  return db
    .prepare(
      `UPDATE vendor_services
       SET status = 'rejected', rejection_reason = ?, updated_at = unixepoch()
       WHERE id = ? AND deleted_at IS NULL
       RETURNING *`,
    )
    .bind(reason, serviceId)
    .first<VendorServiceRow>();
}

export async function listLeadSummariesForVendor(
  db: D1Database,
  vendorId: number,
  limit: number = LEAD_LIST_DEFAULT_LIMIT,
  offset: number = 0,
): Promise<VendorLeadSummary[]> {
  const result = await db
    .prepare(
      `SELECT id, vendor_id, trigger_type, system_spec_json, location_summary_json,
              status, created_at, viewed_at, contacted_at, unlocked_at
       FROM vendor_leads
       WHERE vendor_id = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(vendorId, limit, offset)
    .all<VendorLeadSummary>();
  return result.results ?? [];
}

/**
 * Tenant-scoped status mutation for a single vendor lead (EBATT-229b Sprint 2).
 *
 * Per spec §2.3:
 * - `viewed_at` is set-once via COALESCE — re-marking 'viewed' preserves the
 *   first-set timestamp ("first viewed at").
 * - `contacted_at` overwrites on each 'contacted' PATCH — vendors may
 *   legitimately reach out multiple times.
 * - `WHERE vendor_id = ?` is the cross-tenant guard. A manufacturer trying
 *   to mutate another vendor's lead returns null (route maps to honest 404).
 * - RETURNING projection mirrors VendorLeadSummary — contact_details_json is
 *   intentionally excluded (anonymisation invariant; symmetric to
 *   listLeadSummariesForVendor above).
 */
export async function updateLeadStatus(
  db: D1Database,
  leadId: string,
  vendorId: number,
  newStatus: VendorLeadStatus,
): Promise<VendorLeadSummary | null> {
  return db
    .prepare(
      `UPDATE vendor_leads
       SET status = ?,
           viewed_at = COALESCE(viewed_at, CASE WHEN ? = 'viewed' THEN unixepoch() ELSE NULL END),
           contacted_at = CASE WHEN ? = 'contacted' THEN unixepoch() ELSE contacted_at END
       WHERE id = ? AND vendor_id = ?
       RETURNING id, vendor_id, trigger_type, system_spec_json, location_summary_json,
                 status, created_at, viewed_at, contacted_at, unlocked_at`,
    )
    .bind(newStatus, newStatus, newStatus, leadId, vendorId)
    .first<VendorLeadSummary>();
}

interface VendorServiceJoinRow {
  id: string;
  manufacturer_id: number;
  manufacturer_name: string;
  service_type: VendorServiceType;
  response_time_hours: number | null;
  service_area_json: string | null;
  certifications_json: string | null;
  country_code: string | null;
  region_code: string | null;
}

function parseServiceCerts(json: string | null): string[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((c): c is string => typeof c === "string") : [];
  } catch {
    return [];
  }
}

function summariseServiceArea(json: string | null): string | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) {
      const strs = parsed.filter((s): s is string => typeof s === "string");
      return strs.length > 0 ? strs.join(", ") : null;
    }
    if (typeof parsed === "string") return parsed;
    return null;
  } catch {
    return json;
  }
}

function toVendorServiceMatchSummary(row: VendorServiceJoinRow): VendorServiceMatchSummary {
  return {
    id: row.id,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    serviceType: row.service_type,
    responseTimeHours: row.response_time_hours,
    serviceArea: summariseServiceArea(row.service_area_json),
    certifications: parseServiceCerts(row.certifications_json),
    countryCode: row.country_code,
    regionCode: row.region_code,
  };
}

/**
 * Public-read service listings, filtered by country/region/serviceType.
 * Symmetric to listings-queries.ts:listActiveListings (228a). JOIN manufacturers
 * for the public-by-design name. Used by EBATT-230's getInstallerAvailability AI
 * tool. Excludes pending/rejected and soft-deleted rows.
 *
 * Anonymisation gate (EBATT-230 §2.4): the SELECT projects only public-by-design
 * fields — never vendor_leads.contact_details_json or manufacturer login email.
 */
export async function listAvailableServices(
  db: D1Database,
  filter: VendorServiceFilter = {},
): Promise<VendorServiceMatchSummary[]> {
  const limit = filter.limit ?? 10;
  const offset = filter.offset ?? 0;
  const result = await db
    .prepare(
      `SELECT s.id, s.manufacturer_id, m.name AS manufacturer_name,
              s.service_type, s.response_time_hours, s.service_area_json,
              s.certifications_json, s.country_code, s.region_code
       FROM vendor_services s
       JOIN manufacturers m ON m.id = s.manufacturer_id
       WHERE s.status = 'active'
         AND s.deleted_at IS NULL
         AND (? IS NULL OR s.country_code = ?)
         AND (? IS NULL OR s.region_code = ?)
         AND (? IS NULL OR s.service_type = ?)
       ORDER BY s.updated_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(
      filter.countryCode ?? null,
      filter.countryCode ?? null,
      filter.regionCode ?? null,
      filter.regionCode ?? null,
      filter.serviceType ?? null,
      filter.serviceType ?? null,
      limit,
      offset,
    )
    .all<VendorServiceJoinRow>();
  return (result.results ?? []).map(toVendorServiceMatchSummary);
}
