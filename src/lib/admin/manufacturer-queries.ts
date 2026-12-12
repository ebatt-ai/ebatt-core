/**
 * D1 query functions for admin manufacturer management (EBATT-040 Sprint 11).
 * Raw SQL with parameter binding — no ORM.
 * Follows the pattern established in src/lib/admin/queries.ts.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ManufacturerProfileStatus } from "../../../generated/types";
import type {
  AdminManufacturerListQuery,
  AdminCreateManufacturer,
  UpdateProfileStatus,
  AdminQuoteListQuery,
  VendorType,
} from "@/lib/quotes/schemas";

// --- Result types ---

export interface AdminManufacturerSummary {
  id: number;
  manufacturerId: number;
  manufacturerName: string;
  country: string | null;
  profileStatus: ManufacturerProfileStatus;
  vendorType: VendorType;
  regionsServed: string;
  chemistriesOffered: string;
  userCount: number;
  rfqCount: number;
  responseCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ManufacturerWithoutProfile {
  id: number;
  name: string;
  country: string | null;
}

export interface AdminQuoteSummary {
  id: string;
  title: string;
  userEmail: string;
  sourceType: string;
  chemistry: string | null;
  systemVoltage: number | null;
  status: string;
  urgency: string;
  responseCount: number;
  manufacturerCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface PaginatedManufacturers {
  manufacturers: AdminManufacturerSummary[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

export interface PaginatedAdminQuotes {
  quotes: AdminQuoteSummary[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

// --- D1 row types (snake_case from SQL) ---

interface ProfileRow {
  id: number;
  manufacturer_id: number;
  manufacturer_name: string;
  country: string | null;
  profile_status: string;
  vendor_type: string | null;
  regions_served: string;
  chemistries_offered: string;
  user_count: number;
  rfq_count: number;
  response_count: number;
  created_at: number;
  updated_at: number;
}

interface QuoteAdminRow {
  id: string;
  title: string;
  user_email: string;
  source_type: string;
  chemistry: string | null;
  system_voltage: number | null;
  status: string;
  urgency: string;
  response_count: number;
  manufacturer_count: number;
  created_at: number;
  updated_at: number;
}

// --- Mappers ---

function mapProfileRow(row: ProfileRow): AdminManufacturerSummary {
  return {
    id: row.id,
    manufacturerId: row.manufacturer_id,
    manufacturerName: row.manufacturer_name,
    country: row.country,
    profileStatus: row.profile_status as ManufacturerProfileStatus,
    vendorType: (row.vendor_type ?? "battery") as VendorType,
    regionsServed: row.regions_served,
    chemistriesOffered: row.chemistries_offered,
    userCount: row.user_count,
    rfqCount: row.rfq_count,
    responseCount: row.response_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapQuoteRow(row: QuoteAdminRow): AdminQuoteSummary {
  return {
    id: row.id,
    title: row.title,
    userEmail: row.user_email,
    sourceType: row.source_type,
    chemistry: row.chemistry,
    systemVoltage: row.system_voltage,
    status: row.status,
    urgency: row.urgency,
    responseCount: row.response_count,
    manufacturerCount: row.manufacturer_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// --- Query functions ---

const PROFILE_LIST_SQL = `SELECT
  mp.id, mp.manufacturer_id, m.name AS manufacturer_name, m.country,
  mp.profile_status, m.vendor_type, mp.regions_served, mp.chemistries_offered,
  mp.created_at, mp.updated_at,
  (SELECT COUNT(*) FROM manufacturer_users mu WHERE mu.manufacturer_id = mp.manufacturer_id) AS user_count,
  (SELECT COUNT(*) FROM quote_request_manufacturers qrm WHERE qrm.manufacturer_id = mp.manufacturer_id) AS rfq_count,
  (SELECT COUNT(*) FROM quote_responses qr WHERE qr.manufacturer_id = mp.manufacturer_id) AS response_count
FROM manufacturer_profiles mp
JOIN manufacturers m ON m.id = mp.manufacturer_id`;

/** List manufacturer profiles with optional status filter, paginated. */
export async function listManufacturerProfiles(
  db: D1Database,
  options: AdminManufacturerListQuery,
): Promise<PaginatedManufacturers> {
  const { page, limit, status } = options;
  const where = status ? "WHERE mp.profile_status = ?" : "";
  const countBinds = status ? [status] : [];

  const countRow = await db
    .prepare(`SELECT COUNT(*) as count FROM manufacturer_profiles mp ${where}`)
    .bind(...countBinds)
    .first<{ count: number }>();

  const total = countRow?.count ?? 0;
  const totalPages = Math.ceil(total / limit);
  const offset = (page - 1) * limit;
  const binds = status ? [status, limit, offset] : [limit, offset];

  const result = await db
    .prepare(`${PROFILE_LIST_SQL} ${where} ORDER BY mp.created_at DESC LIMIT ? OFFSET ?`)
    .bind(...binds)
    .all<ProfileRow>();

  return {
    manufacturers: (result.results ?? []).map(mapProfileRow),
    pagination: { page, pageSize: limit, total, totalPages },
  };
}

/** Create a manufacturer profile and first portal user in one call. */
export async function createManufacturerWithUser(
  db: D1Database,
  input: AdminCreateManufacturer,
): Promise<{ profileId: number; userId: string }> {
  const manufacturer = await db
    .prepare("SELECT id FROM manufacturers WHERE id = ?")
    .bind(input.manufacturerId)
    .first<{ id: number }>();

  if (!manufacturer) {
    throw new Error(`Manufacturer with id ${input.manufacturerId} not found`);
  }

  const existing = await db
    .prepare("SELECT id FROM manufacturer_profiles WHERE manufacturer_id = ?")
    .bind(input.manufacturerId)
    .first<{ id: number }>();

  if (existing) {
    throw new Error(
      `Manufacturer ${input.manufacturerId} already has a profile (id: ${existing.id})`,
    );
  }

  const now = Math.floor(Date.now() / 1000);
  const regionsJson = JSON.stringify(input.regionsServed ?? []);
  const chemistriesJson = JSON.stringify(input.chemistriesOffered ?? []);

  const profileResult = await db
    .prepare(
      `INSERT INTO manufacturer_profiles
        (manufacturer_id, regions_served, chemistries_offered, profile_status, notes, created_at, updated_at)
      VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .bind(input.manufacturerId, regionsJson, chemistriesJson, input.notes ?? null, now, now)
    .run();

  const profileId = Number(profileResult.meta.last_row_id);
  const userId = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO manufacturer_users
        (id, manufacturer_id, email, first_name, last_name, role, email_verified, account_status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'admin', 0, 'active', ?, ?)`,
    )
    .bind(userId, input.manufacturerId, input.email, input.firstName ?? null, input.lastName ?? null, now, now)
    .run();

  return { profileId, userId };
}

/** Update a manufacturer profile's status. Returns number of rows changed (0 = not found). */
export async function updateProfileStatus(
  db: D1Database,
  profileId: number,
  status: UpdateProfileStatus["profileStatus"],
): Promise<{ changes: number }> {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare("UPDATE manufacturer_profiles SET profile_status = ?, updated_at = ? WHERE id = ?")
    .bind(status, now, profileId)
    .run();

  return { changes: result.meta.changes };
}

/** Update a manufacturer's vendor_type via its profile id. Returns rows changed. */
export async function updateManufacturerVendorType(
  db: D1Database,
  profileId: number,
  vendorType: VendorType,
): Promise<{ changes: number }> {
  const result = await db
    .prepare(
      `UPDATE manufacturers SET vendor_type = ?
       WHERE id = (SELECT manufacturer_id FROM manufacturer_profiles WHERE id = ?)`,
    )
    .bind(vendorType, profileId)
    .run();
  return { changes: result.meta.changes };
}

/** Get manufacturers that don't have a profile yet (for the create dropdown). */
export async function getManufacturersWithoutProfiles(
  db: D1Database,
): Promise<ManufacturerWithoutProfile[]> {
  const result = await db
    .prepare(
      `SELECT m.id, m.name, m.country
      FROM manufacturers m
      LEFT JOIN manufacturer_profiles mp ON mp.manufacturer_id = m.id
      WHERE mp.id IS NULL
      ORDER BY m.name ASC`,
    )
    .all<{ id: number; name: string; country: string | null }>();

  return result.results ?? [];
}

/** List all quotes across all users (admin overview), paginated. */
export async function listAllQuotes(
  db: D1Database,
  options: AdminQuoteListQuery,
): Promise<PaginatedAdminQuotes> {
  const { page, limit, status } = options;
  const where = status ? "WHERE qr.status = ?" : "";
  const countBinds = status ? [status] : [];

  const countRow = await db
    .prepare(`SELECT COUNT(*) as count FROM quote_requests qr ${where}`)
    .bind(...countBinds)
    .first<{ count: number }>();

  const total = countRow?.count ?? 0;
  const totalPages = Math.ceil(total / limit);
  const offset = (page - 1) * limit;
  const binds = status ? [status, limit, offset] : [limit, offset];

  const result = await db
    .prepare(
      `SELECT
        qr.id, qr.title, u.email AS user_email,
        qr.source_type, qr.chemistry, qr.system_voltage,
        qr.status, qr.urgency, qr.response_count,
        (SELECT COUNT(*) FROM quote_request_manufacturers qrm WHERE qrm.quote_request_id = qr.id) AS manufacturer_count,
        qr.created_at, qr.updated_at
      FROM quote_requests qr
      LEFT JOIN users u ON u.id = qr.user_id
      ${where}
      ORDER BY qr.created_at DESC
      LIMIT ? OFFSET ?`,
    )
    .bind(...binds)
    .all<QuoteAdminRow>();

  return {
    quotes: (result.results ?? []).map(mapQuoteRow),
    pagination: { page, pageSize: limit, total, totalPages },
  };
}
