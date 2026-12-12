/**
 * EBATT-711 Sprint 5 (spec §4.6): the reviewer action's read model.
 *
 * Two parameter-bound reads: the row as it stands (`current`) and its newest 100 review records,
 * newest first. `current` is null for a removed row while its records remain, because the records
 * are addressed by `spec_table`/`spec_id`, never by a foreign key to the row. Table and column
 * names reach SQL only from the descriptor literals. Plain D1 plumbing — no `server-only` (the
 * Sprint 2/3 precedent); `types.ts` is not edited (plan D1).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { attestedColumnNames, REVIEW_DESCRIPTORS } from "./descriptors";
import type { AttestedValue, ReviewAction, ReviewableTable } from "./types";

/** The newest records a history read returns (spec §4.6). */
export const HISTORY_LIMIT = 100;

/** One row of `catalogue_reviews` as the history returns it (spec §4.6, verbatim keys). */
export interface CatalogueReviewRecord {
  id: number;
  action: ReviewAction;
  statusBefore: string;
  statusAfter: string;
  /** Parsed `attested_json`; null on a lapse (a lapse stores NULL). */
  attested: Record<string, AttestedValue> | null;
  attestedSha256: string | null;
  evidence: {
    title: string | null;
    documentDate: string | null;
    sourceUrl: string | null;
    sha256: string | null;
    documentId: string | null;
  };
  reviewer: { userId: string; email: string | null } | null;
  note: string | null;
  createdAt: string;
}

/** The GET route's result (spec §4.6). */
export interface CatalogueReviewHistory {
  table: ReviewableTable;
  id: string;
  /** null when no row has this id (records of a removed row are still returned). */
  current: {
    name: string;
    reviewStatus: string;
    lastReviewId: number | null;
    attested: Record<string, AttestedValue>;
  } | null;
  /** Newest first, at most HISTORY_LIMIT. */
  records: CatalogueReviewRecord[];
}

type Row = Record<string, unknown>;

/** A SQLite text value as a string, or null. */
function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/** A SQLite integer value as a number, or null. */
function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** The row's descriptor columns in descriptor order, typed by each column's kind. */
export function attestedValues(table: ReviewableTable, row: Row): Record<string, AttestedValue> {
  const values: Record<string, AttestedValue> = {};
  for (const column of REVIEW_DESCRIPTORS[table].columns) {
    const value = row[column.column];
    values[column.column] = column.kind === "number" ? numberOrNull(value) : text(value);
  }
  return values;
}

/** `attested_json` is canonical JSON written by the Sprint 3 module; NULL on a lapse. */
function parseAttested(value: unknown): Record<string, AttestedValue> | null {
  if (value === null || value === undefined) return null;
  const parsed: unknown = JSON.parse(String(value));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("catalogue review: attested_json is not a JSON object");
  }
  return parsed as Record<string, AttestedValue>;
}

/** One record, mapped from its D1 row. */
export function toRecord(row: Row): CatalogueReviewRecord {
  const reviewerId = text(row.reviewer_user_id);
  return {
    id: Number(row.id),
    action: text(row.action) === "lapse" ? "lapse" : "review",
    statusBefore: text(row.status_before) ?? "",
    statusAfter: text(row.status_after) ?? "",
    attested: parseAttested(row.attested_json),
    attestedSha256: text(row.attested_sha256),
    evidence: {
      title: text(row.evidence_title),
      documentDate: text(row.evidence_document_date),
      sourceUrl: text(row.evidence_source_url),
      sha256: text(row.evidence_sha256),
      documentId: text(row.evidence_document_id),
    },
    reviewer: reviewerId === null ? null : { userId: reviewerId, email: text(row.reviewer_email) },
    note: text(row.note),
    createdAt: text(row.created_at) ?? "",
  };
}

/**
 * The row's current review state and its newest `HISTORY_LIMIT` records, newest first.
 * `table` is a REVIEWABLE_TABLES literal, so no request string reaches SQL.
 */
export async function getReviewHistory(
  db: D1Database,
  table: ReviewableTable,
  id: string,
): Promise<CatalogueReviewHistory> {
  const descriptor = REVIEW_DESCRIPTORS[table];
  const columns = attestedColumnNames(table).join(", ");
  const row = await db
    .prepare(
      `SELECT ${descriptor.nameColumn} AS name, review_status, last_review_id, ${columns} ` +
        `FROM ${table} WHERE id = ?1`,
    )
    .bind(id)
    .first<Row>();

  const result = await db
    .prepare(
      "SELECT id, action, status_before, status_after, attested_json, attested_sha256, " +
        "evidence_title, evidence_document_date, evidence_source_url, evidence_sha256, " +
        "evidence_document_id, reviewer_user_id, reviewer_email, note, created_at " +
        "FROM catalogue_reviews WHERE spec_table = ?1 AND spec_id = ?2 ORDER BY id DESC LIMIT ?3",
    )
    .bind(table, id, HISTORY_LIMIT)
    .all<Row>();

  return {
    table,
    id,
    current:
      row === null
        ? null
        : {
            name: text(row.name) ?? "",
            reviewStatus: text(row.review_status) ?? "",
            lastReviewId: numberOrNull(row.last_review_id),
            attested: attestedValues(table, row),
          },
    records: (result.results ?? []).map(toRecord),
  };
}
