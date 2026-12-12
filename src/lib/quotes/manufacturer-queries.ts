/**
 * Manufacturer-perspective D1 query functions for RFQs (EBATT-040 Sprint 7).
 * Separate from buyer-focused queries.ts to avoid exceeding 300-line gate.
 *
 * CRITICAL: All SELECT statements use explicit column lists.
 * source_data_json is NEVER selected — it contains calculation IP.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  QuoteManufacturerStatus,
  ManufacturerRfqRow,
  ManufacturerRfqPagination,
  ManufacturerRfqCounts,
} from "../../../generated/types";

export type { ManufacturerRfqRow, ManufacturerRfqPagination, ManufacturerRfqCounts };

// --- DB row types (manufacturer perspective, no source_data_json) ---

interface ManufacturerRfqDbRow {
  id: string;
  title: string;
  source_type: string;
  chemistry: string | null;
  system_voltage: number | null;
  min_capacity_ah: number | null;
  quantity: number;
  cells_per_string: number | null;
  application_type: string | null;
  delivery_region: string | null;
  delivery_country: string | null;
  delivery_city: string | null;
  required_by_date: string | null;
  urgency: string;
  requirements_text: string | null;
  design_constraints_json: string | null;
  status: string;
  expires_at: number | null;
  created_at: number;
  buyer_name: string | null;
  buyer_company: string | null;
  junction_status: string;
  junction_sent_at: number | null;
  junction_viewed_at: number | null;
}

interface CountRow {
  count: number;
}

interface StatusCountRow {
  status: string;
  count: number;
}

// --- Column list (no source_data_json, no user_id) ---

const QUOTE_COLUMNS = `
  qr.id, qr.title, qr.source_type, qr.chemistry, qr.system_voltage,
  qr.min_capacity_ah, qr.quantity, qr.cells_per_string, qr.application_type,
  qr.delivery_region, qr.delivery_country, qr.delivery_city,
  qr.required_by_date, qr.urgency, qr.requirements_text,
  qr.design_constraints_json, qr.status, qr.expires_at, qr.created_at,
  qr.buyer_name, qr.buyer_company,
  qrm.status AS junction_status, qrm.sent_at AS junction_sent_at,
  qrm.viewed_at AS junction_viewed_at
`.trim();

// --- Helpers ---

function mapManufacturerRfqRow(row: ManufacturerRfqDbRow): ManufacturerRfqRow {
  return {
    id: row.id,
    title: row.title,
    sourceType: row.source_type,
    chemistry: row.chemistry,
    systemVoltage: row.system_voltage,
    minCapacityAh: row.min_capacity_ah,
    quantity: row.quantity,
    cellsPerString: row.cells_per_string,
    applicationType: row.application_type,
    deliveryRegion: row.delivery_region,
    deliveryCountry: row.delivery_country,
    deliveryCity: row.delivery_city,
    requiredByDate: row.required_by_date,
    urgency: row.urgency,
    requirementsText: row.requirements_text,
    designConstraintsJson: row.design_constraints_json,
    quoteStatus: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    buyerName: row.buyer_name ?? null,
    buyerCompany: row.buyer_company ?? null,
    junctionStatus: row.junction_status,
    sentAt: row.junction_sent_at,
    viewedAt: row.junction_viewed_at,
  };
}

// --- Query functions ---

/**
 * List RFQs sent to a specific manufacturer. Paginated, filterable by junction status.
 * JOINs quote_request_manufacturers + quote_requests.
 * NEVER selects source_data_json.
 */
export async function getManufacturerRfqs(
  db: D1Database,
  manufacturerId: number,
  options: {
    status?: QuoteManufacturerStatus;
    page?: number;
    limit?: number;
  } = {},
): Promise<{
  rfqs: ManufacturerRfqRow[];
  pagination: ManufacturerRfqPagination;
}> {
  const page = options.page ?? 1;
  const limit = Math.min(options.limit ?? 20, 50);
  const offset = (page - 1) * limit;

  const conditions: string[] = ["qrm.manufacturer_id = ?"];
  const params: unknown[] = [manufacturerId];

  if (options.status) {
    conditions.push("qrm.status = ?");
    params.push(options.status);
  }

  const whereClause = `WHERE ${conditions.join(" AND ")}`;

  const countResult = await db
    .prepare(
      `SELECT COUNT(*) as count
       FROM quote_request_manufacturers qrm
       JOIN quote_requests qr ON qr.id = qrm.quote_request_id
       ${whereClause}`,
    )
    .bind(...params)
    .first<CountRow>();

  const total = countResult?.count ?? 0;

  const dataResult = await db
    .prepare(
      `SELECT ${QUOTE_COLUMNS}
       FROM quote_request_manufacturers qrm
       JOIN quote_requests qr ON qr.id = qrm.quote_request_id
       ${whereClause}
       ORDER BY qrm.sent_at DESC, qr.created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(...params, limit, offset)
    .all<ManufacturerRfqDbRow>();

  const rfqs = (dataResult.results ?? []).map(mapManufacturerRfqRow);

  return {
    rfqs,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

/**
 * Get a single RFQ detail for a specific manufacturer.
 * Returns null if the manufacturer was not sent this RFQ (authorization via JOIN).
 * NEVER selects source_data_json.
 */
export async function getManufacturerRfqById(
  db: D1Database,
  quoteId: string,
  manufacturerId: number,
): Promise<ManufacturerRfqRow | null> {
  const row = await db
    .prepare(
      `SELECT ${QUOTE_COLUMNS}
       FROM quote_request_manufacturers qrm
       JOIN quote_requests qr ON qr.id = qrm.quote_request_id
       WHERE qrm.quote_request_id = ? AND qrm.manufacturer_id = ?`,
    )
    .bind(quoteId, manufacturerId)
    .first<ManufacturerRfqDbRow>();

  if (!row) return null;

  return mapManufacturerRfqRow(row);
}

/**
 * Mark an RFQ as viewed by a manufacturer.
 * Only transitions 'sent' → 'viewed' (idempotent for other statuses).
 */
export async function markRfqViewed(
  db: D1Database,
  quoteId: string,
  manufacturerId: number,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE quote_request_manufacturers
       SET status = 'viewed', viewed_at = unixepoch()
       WHERE quote_request_id = ? AND manufacturer_id = ? AND status = 'sent'`,
    )
    .bind(quoteId, manufacturerId)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Get status counts for a manufacturer's RFQs (for tab badge numbers).
 */
export async function getManufacturerRfqCounts(
  db: D1Database,
  manufacturerId: number,
): Promise<ManufacturerRfqCounts> {
  const result = await db
    .prepare(
      `SELECT status, COUNT(*) as count
       FROM quote_request_manufacturers
       WHERE manufacturer_id = ?
       GROUP BY status`,
    )
    .bind(manufacturerId)
    .all<StatusCountRow>();

  const counts: ManufacturerRfqCounts = {
    sent: 0,
    viewed: 0,
    responded: 0,
    declined: 0,
    expired: 0,
    total: 0,
  };

  const validStatuses = new Set<string>(["sent", "viewed", "responded", "declined", "expired"]);
  for (const row of result.results ?? []) {
    if (validStatuses.has(row.status)) {
      counts[row.status as keyof Omit<ManufacturerRfqCounts, "total">] = row.count;
    }
    counts.total += row.count;
  }

  return counts;
}

/**
 * Decline an RFQ. Sets junction status to 'declined' with optional reason.
 * Only allowed when current status is 'sent' or 'viewed'.
 */
export async function declineRfq(
  db: D1Database,
  quoteRequestId: string,
  manufacturerId: number,
  reason?: string,
): Promise<{ success: true } | { success: false; error: string }> {
  const row = await db
    .prepare(
      `SELECT status FROM quote_request_manufacturers
       WHERE quote_request_id = ? AND manufacturer_id = ?`,
    )
    .bind(quoteRequestId, manufacturerId)
    .first<{ status: string }>();

  if (!row) {
    return { success: false, error: "RFQ not found or not assigned to your company" };
  }

  if (row.status !== "sent" && row.status !== "viewed") {
    return { success: false, error: `Cannot decline an RFQ with status '${row.status}'` };
  }

  await db
    .prepare(
      `UPDATE quote_request_manufacturers
       SET status = 'declined', decline_reason = ?
       WHERE quote_request_id = ? AND manufacturer_id = ?`,
    )
    .bind(reason ?? null, quoteRequestId, manufacturerId)
    .run();

  return { success: true };
}
