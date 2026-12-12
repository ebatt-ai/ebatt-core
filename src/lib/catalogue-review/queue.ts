/**
 * EBATT-714 Sprint 3 (spec §4.4): the reviewer console's read model. Generic over REVIEWABLE_TABLES
 * and the descriptors, so a table appears as soon as it has one (MT_DV_S6, MT_DV_S9). Table and
 * column names reach SQL only from descriptor literals; every request value is bound.
 * Plain D1 plumbing, no server-only (the history.ts precedent).
 */
import { z } from "zod";
import type { D1Database } from "@/lib/cloudflare-types";
import { attestedColumnNames, attestedSets, REVIEW_DESCRIPTORS } from "./descriptors";
import { attestedValues, toRecord, type CatalogueReviewRecord } from "./history";
import { REVIEW_ROWS_MAX } from "./review-write";
import { REVIEWABLE_TABLES, REVIEW_STATUSES } from "./types";
import type { AttestedColumn, AttestedSet, AttestedValue, ReviewableTable, ReviewStatus } from "./types";

/** ≤ D1's 100 binds for the latest-record IN list. */
export const QUEUE_PAGE_MAX = 50;
const OFFSET_MAX = 100_000;
const MANUFACTURER_ID_MAX = 128;

export const reviewQueueQuerySchema = z.object({
  table: z.enum(REVIEWABLE_TABLES),
  status: z.enum(REVIEW_STATUSES).default("unreviewed"),
  manufacturerId: z.string().trim().min(1).max(MANUFACTURER_ID_MAX).optional(),
  limit: z.coerce.number().int().min(1).max(QUEUE_PAGE_MAX).default(QUEUE_PAGE_MAX),
  offset: z.coerce.number().int().min(0).max(OFFSET_MAX).default(0),
});
export type ReviewQueueQuery = z.infer<typeof reviewQueueQuerySchema>;

export interface QueueBrand { manufacturerId: string | null; name: string | null }

export interface ReviewQueueRow {
  id: string; name: string; brand: QueueBrand;
  /** The stored review_status, verbatim. */
  reviewStatus: string;
  /** The record at last_review_id is a lapse (spec §2.2). */
  lapsed: boolean;
  /** Keyed by descriptor column; the exact values the action must be sent back. */
  attested: Record<string, AttestedValue>;
  latestReview: CatalogueReviewRecord | null;
  /** EBATT-718: the stored attested sets keyed by AttestedSet.key, tuples in its column order; the
   *  exact values the action must be sent back. Absent for a table without sets. */
  sets?: Record<string, number[][]>;
}

export interface ReviewTableCounts {
  table: ReviewableTable; label: string;
  verified: number; flagged: number; unreviewed: number;
  /** Unreviewed rows whose latest record is a lapse. */
  lapsed: number;
}

export interface ReviewQueue {
  table: ReviewableTable; label: string; status: ReviewStatus; columns: readonly AttestedColumn[];
  total: number; limit: number; offset: number;
  brands: (QueueBrand & { rows: number })[];
  rows: ReviewQueueRow[];
  counts: ReviewTableCounts[];
  /** The action's per-request row bound, so the client imports no server module. */
  actionRowsMax: number;
  /** EBATT-718: the table's attested sets (labels and units); empty for a table without one. */
  sets: readonly AttestedSet[];
}

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

/** manufacturers.name only where manufacturer_id is that table's INTEGER key (spec §2.6). */
function brandSql(table: ReviewableTable): { join: string; key: string; name: string } {
  const column = REVIEW_DESCRIPTORS[table].columns.find((c) => c.column === "manufacturer_id");
  if (column === undefined) return { join: "", key: "NULL", name: "NULL" };
  const key = "CAST(t.manufacturer_id AS TEXT)";
  return column.kind === "number"
    ? { join: "LEFT JOIN manufacturers m ON m.id = t.manufacturer_id", key, name: "m.name" }
    : { join: "", key, name: "NULL" };
}

function queueRow(table: ReviewableTable, row: Row, records: Map<number, CatalogueReviewRecord>, sets: Record<string, number[][]> | undefined): ReviewQueueRow {
  const latest = records.get(Number(row.queue_last_review_id)) ?? null;
  return {
    id: String(row.queue_row_id), name: text(row.queue_row_name) ?? "",
    brand: { manufacturerId: text(row.queue_brand_id), name: text(row.queue_brand_name) },
    reviewStatus: text(row.queue_status) ?? "", lapsed: latest?.action === "lapse",
    attested: attestedValues(table, row), latestReview: latest,
    ...(sets === undefined ? {} : { sets }),
  };
}

/** One IN statement for the page's newest records; no statement at all for an empty page. */
async function latestRecords(db: D1Database, ids: number[]): Promise<Map<number, CatalogueReviewRecord>> {
  const records = new Map<number, CatalogueReviewRecord>();
  if (ids.length === 0) return records;
  const placeholders = ids.map((_, index) => `?${index + 1}`).join(", ");
  const sql = `SELECT id, action, status_before, status_after, attested_json, attested_sha256, evidence_title, evidence_document_date, evidence_source_url, evidence_sha256, evidence_document_id, reviewer_user_id, reviewer_email, note, created_at FROM catalogue_reviews WHERE id IN (${placeholders})`;
  const result = await db.prepare(sql).bind(...ids).all<Row>();
  for (const row of result.results ?? []) {
    const record = toRecord(row);
    records.set(record.id, record);
  }
  return records;
}

/** One SELECT per attested set for the page's rows (≤ QUEUE_PAGE_MAX binds); names from descriptor literals. */
async function pageSets(
  db: D1Database,
  table: ReviewableTable,
  ids: string[],
): Promise<Map<string, Record<string, number[][]>>> {
  const byId = new Map<string, Record<string, number[][]>>();
  const sets = attestedSets(table);
  if (ids.length === 0 || sets.length === 0) return byId;
  for (const id of ids) byId.set(id, {});
  const binds: (string | number)[] = REVIEW_DESCRIPTORS[table].integerIds === true ? ids.map(Number) : ids;
  const placeholders = ids.map((_, index) => `?${index + 1}`).join(", ");
  for (const set of sets) {
    for (const entry of byId.values()) entry[set.key] = [];
    const keyColumns = set.columns.slice(0, set.keyColumnCount).map((column) => column.column);
    const sql = `SELECT ${set.parentColumn} AS set_parent, ${set.columns.map((column) => column.column).join(", ")} `
      + `FROM ${set.table} WHERE ${set.parentColumn} IN (${placeholders}) `
      + `ORDER BY ${set.parentColumn}, ${keyColumns.join(", ")}`;
    const result = await db.prepare(sql).bind(...binds).all<Row>();
    for (const row of result.results ?? []) {
      const entry = byId.get(String(row.set_parent));
      if (entry === undefined) continue;
      entry[set.key].push(set.columns.map((column) => Number(row[column.column])));
    }
  }
  return byId;
}

/** Three status totals plus the lapse count, which comes from the unreviewed group only (§2.2). */
async function tableCounts(db: D1Database, table: ReviewableTable): Promise<ReviewTableCounts> {
  const sql = `SELECT t.review_status AS status, COUNT(*) AS n, SUM(CASE WHEN r.action = 'lapse' THEN 1 ELSE 0 END) AS lapsed FROM ${table} t LEFT JOIN catalogue_reviews r ON r.id = t.last_review_id GROUP BY t.review_status`;
  const result = await db.prepare(sql).all<Row>();
  const byStatus = new Map((result.results ?? []).map((row) => [String(row.status), row]));
  const n = (status: ReviewStatus): number => Number(byStatus.get(status)?.n ?? 0);
  return {
    table, label: REVIEW_DESCRIPTORS[table].label, verified: n("verified"), flagged: n("flagged"),
    unreviewed: n("unreviewed"), lapsed: Number(byStatus.get("unreviewed")?.lapsed ?? 0),
  };
}

/** Per-table counts in REVIEWABLE_TABLES order, read concurrently. */
export async function getReviewCounts(db: D1Database): Promise<ReviewTableCounts[]> {
  return Promise.all(REVIEWABLE_TABLES.map((table) => tableCounts(db, table)));
}

/** One page for one table and status: rows, total, brand option list, counts, latest records. */
export async function getReviewQueue(db: D1Database, query: ReviewQueueQuery): Promise<ReviewQueue> {
  const descriptor = REVIEW_DESCRIPTORS[query.table];
  const brand = brandSql(query.table);
  const filter = `t.review_status = ?1 AND (?2 IS NULL OR ${brand.key} = ?2)`;
  const columns = attestedColumnNames(query.table).map((column) => `t.${column}`).join(", ");
  const [rows, total, brands, counts] = await Promise.all([
    db
      .prepare(
        `SELECT t.id AS queue_row_id, t.${descriptor.nameColumn} AS queue_row_name, t.review_status AS queue_status, t.last_review_id AS queue_last_review_id, ${brand.key} AS queue_brand_id, ${brand.name} AS queue_brand_name, ${columns} ` +
          `FROM ${query.table} t ${brand.join} WHERE ${filter} ORDER BY queue_brand_name IS NULL, queue_brand_name, queue_brand_id, queue_row_name, t.id LIMIT ?3 OFFSET ?4`,
      )
      .bind(query.status, query.manufacturerId ?? null, query.limit, query.offset)
      .all<Row>(),
    db
      .prepare(`SELECT COUNT(*) AS n FROM ${query.table} t WHERE ${filter}`)
      .bind(query.status, query.manufacturerId ?? null)
      .first<Row>(),
    db
      .prepare(
        `SELECT ${brand.key} AS brand_id, ${brand.name} AS brand_name, COUNT(*) AS n FROM ${query.table} t ${brand.join} WHERE t.review_status = ?1 ` +
          `GROUP BY brand_id, brand_name ORDER BY brand_name IS NULL, brand_name, brand_id`,
      )
      .bind(query.status)
      .all<Row>(),
    getReviewCounts(db),
  ]);

  const page = rows.results ?? [];
  const lastIds = page.map((row) => row.queue_last_review_id).filter((value) => value !== null && value !== undefined);
  const records = await latestRecords(db, [...new Set(lastIds.map((value) => Number(value)))]);
  const sets = await pageSets(db, query.table, page.map((row) => String(row.queue_row_id)));

  return {
    table: query.table, label: descriptor.label, status: query.status, columns: descriptor.columns,
    total: Number(total?.n ?? 0), limit: query.limit, offset: query.offset,
    brands: (brands.results ?? []).map((row) => ({
      manufacturerId: text(row.brand_id),
      name: text(row.brand_name),
      rows: Number(row.n ?? 0),
    })),
    rows: page.map((row) => queueRow(query.table, row, records, sets.get(String(row.queue_row_id)))),
    counts,
    actionRowsMax: REVIEW_ROWS_MAX,
    sets: attestedSets(query.table),
  };
}
