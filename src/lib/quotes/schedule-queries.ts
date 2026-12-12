/**
 * D1 query layer for the technical-schedule round-trip (EBATT-333 Sprint 1).
 *
 * Ties a `doc_register` schedule document (doc_type='TECH_SCHEDULE') to an RFQ
 * (`quote_requests`) and, for vendor completions, to the responding vendor
 * (`manufacturers`), via the `rfq_schedule_documents` link table (migration
 * 0071). This module is a pure data layer with zero callers this sprint — the
 * buyer API (Sprint 2) and vendor API (Sprints 4/5) wire it in. The public
 * surface here is fixed by EBATT-333 §4.1 and imported by those later sprints.
 */
import type { D1Database } from "@/lib/cloudflare-types";

export type ScheduleDirection = "blank" | "completed";

/** Raw joined row for a schedule doc attached to an RFQ. */
export interface ScheduleDocRow {
  linkId: string;
  quoteRequestId: string;
  manufacturerId: number | null; // NULL for a blank template
  manufacturerName: string | null; // resolved for completed (JOIN manufacturers)
  direction: ScheduleDirection;
  docId: string;
  title: string;
  filename: string | null; // from latest doc_versions
  fileSizeBytes: number | null;
  createdBy: string;
  createdAt: number;
}

export interface CreateScheduleLinkParams {
  quoteRequestId: string;
  manufacturerId: number | null;
  docId: string;
  direction: ScheduleDirection;
  createdBy: string; // users.id (blank) or manufacturer_users.id (completed)
}

/**
 * Raw snake_case row as returned by the SELECT in `listScheduleDocsForRfq` /
 * `getScheduleLink`. Two columns are SQL-aliased to camelCase (`s.id AS linkId`,
 * `m.name AS manufacturerName`); the rest keep their source snake_case names.
 * LEFT JOINs on `manufacturers` and `doc_versions` can miss, so those columns
 * are nullable.
 */
interface ScheduleDocRowRaw {
  linkId: string;
  quote_request_id: string;
  manufacturer_id: number | null;
  manufacturerName: string | null;
  direction: string;
  doc_id: string;
  title: string;
  filename: string | null;
  file_size_bytes: number | null;
  created_by: string;
  created_at: number;
}

/** Map a raw joined row (mixed snake/camel) to the public `ScheduleDocRow`. */
function mapScheduleRow(raw: ScheduleDocRowRaw): ScheduleDocRow {
  return {
    linkId: raw.linkId,
    quoteRequestId: raw.quote_request_id,
    manufacturerId: raw.manufacturer_id ?? null,
    manufacturerName: raw.manufacturerName ?? null,
    // The CHECK constraint on rfq_schedule_documents.direction guarantees the
    // stored value is one of the two literals.
    direction: raw.direction as ScheduleDirection,
    docId: raw.doc_id,
    title: raw.title,
    filename: raw.filename ?? null,
    fileSizeBytes: raw.file_size_bytes ?? null,
    createdBy: raw.created_by,
    createdAt: raw.created_at,
  };
}

/** The joined SELECT shared by the list + single-row reads. */
const SCHEDULE_SELECT = `SELECT s.id AS linkId, s.quote_request_id, s.manufacturer_id,
        m.name AS manufacturerName, s.direction, s.doc_id,
        d.title, v.filename, v.file_size_bytes, s.created_by, s.created_at
   FROM rfq_schedule_documents s
   JOIN doc_register d ON d.id = s.doc_id
   LEFT JOIN manufacturers m ON m.id = s.manufacturer_id
   LEFT JOIN doc_versions v
     ON v.doc_id = d.id AND v.rev_number = d.current_rev`;

/** Insert one rfq_schedule_documents row. Returns the new link id. */
export async function createScheduleLink(
  db: D1Database,
  params: CreateScheduleLinkParams,
): Promise<string> {
  const id = crypto.randomUUID();
  await db
    .prepare(
      `INSERT INTO rfq_schedule_documents
        (id, quote_request_id, manufacturer_id, doc_id, direction, created_by)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6)`,
    )
    .bind(
      id,
      params.quoteRequestId,
      params.manufacturerId,
      params.docId,
      params.direction,
      params.createdBy,
    )
    .run();
  return id;
}

/**
 * All schedule docs for an RFQ (blanks + completed), newest first.
 * LEFT JOIN doc_register (title), latest doc_versions (filename/size),
 * manufacturers (name for completed).
 */
export async function listScheduleDocsForRfq(
  db: D1Database,
  quoteRequestId: string,
): Promise<ScheduleDocRow[]> {
  const res = await db
    .prepare(
      `${SCHEDULE_SELECT}
  WHERE s.quote_request_id = ?1
  ORDER BY s.created_at DESC`,
    )
    .bind(quoteRequestId)
    .all<ScheduleDocRowRaw>();
  return (res.results ?? []).map(mapScheduleRow);
}

/** Single link (for download authz + delete). Returns null if absent. */
export async function getScheduleLink(
  db: D1Database,
  linkId: string,
): Promise<ScheduleDocRow | null> {
  const raw = await db
    .prepare(`${SCHEDULE_SELECT}
  WHERE s.id = ?1`)
    .bind(linkId)
    .first<ScheduleDocRowRaw>();
  return raw ? mapScheduleRow(raw) : null;
}

/** Delete a blank link (owner-initiated). Does not delete the R2 object. */
export async function deleteScheduleLink(
  db: D1Database,
  linkId: string,
): Promise<void> {
  await db
    .prepare(`DELETE FROM rfq_schedule_documents WHERE id = ?1`)
    .bind(linkId)
    .run();
}
