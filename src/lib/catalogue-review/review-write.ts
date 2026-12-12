/**
 * EBATT-711 Sprint 3 (spec §4.4): the reviewer action's write path. One call writes, for every row,
 * a review record, the row's `review_status` / `last_review_id` raise and the row's product — inside
 * a single guarded `db.batch`; or it writes nothing and says why.
 *
 * **The check runs first.** A check placed after the record insert cannot tell "a record was
 * inserted" from "the newest record is an old one", and `catalogue_reviews` is never deleted, so a
 * fixture re-created with the same id could adopt a stale record. The check statement rewrites the
 * table's `MIN(id)` row's own status back unless the target row exists and every attested column
 * `IS` the bound value; a mismatch or a vanished row writes NULL into NOT NULL `review_status` and
 * D1 rolls the whole batch back (the `review-queue.ts:38` pattern).
 *
 * `meta.changes` is never read: the 0102 triggers inflate it on workerd (EBATT-676) and the test
 * adapter reports 0 inside a batch. Review ids come from each record statement's `RETURNING id`.
 *
 * The stored-evidence read is confined to `registry-writer` (`productDocumentEvidenceJoinSql`), the
 * one module allowed to name the registry tables (EBATT-687 A3; products-sql-confinement.test.ts).
 * Plain D1 plumbing — no `server-only` (the `review-queue.ts:16` precedent).
 *
 * **Sets (EBATT-715 Sprint 3).** A table may attest a child table as a set (`attestedSets`): for
 * `batteries`, the whole `discharge_rates` table. `setEqualSql` compares the stored tuples with the
 * JSON array the reviewer was shown in both directions, ignoring order; the check statement appends
 * its predicate after the attested columns and the record statement stores each set as one canonical
 * JSON string next to the scalar values. Sprint 4's discharge writers reuse `setEqualSql` negated as
 * their lapse condition, so it is exported.
 */
import type { D1Database, D1PreparedStatement, D1Result } from "@/lib/cloudflare-types";
import { productDocumentEvidenceJoinSql, productSyncStatements } from "@/lib/products/registry-writer";
import { canonicalAttestedJson, sha256Hex } from "./attested";
import { attestedColumnNames, attestedSets } from "./descriptors";
import type {
  AttestedSet,
  AttestedSetTuple,
  AttestedSets,
  AttestedValue,
  AttestedValues,
  ReviewableTable,
  ReviewStatus,
} from "./types";
import { REVIEW_GUARD_MESSAGES } from "./types";

/** The route's per-request row bound (spec §4.5). */
export const REVIEW_ROWS_MAX = 25;

export interface ReviewEvidence {
  documentId: string | null;
  title: string | null;
  documentDate: string | null;
  sourceUrl: string | null;
  sha256: string | null;
}

export interface CatalogueReviewInput {
  table: ReviewableTable;
  status: ReviewStatus;
  rows: readonly { id: string; attested: AttestedValues; sets?: AttestedSets }[];
  evidence: ReviewEvidence;
  note: string | null;
  reviewer: { userId: string; email: string };
}

export type CatalogueReviewOutcome =
  | { kind: "reviewed"; reviewed: { id: string; reviewId: number }[] }
  | { kind: "stale" } // a row's values differ or the row is gone; nothing written
  | { kind: "forbidden" } // trigger (b): the reviewer is not operator staff
  | { kind: "evidence_missing" }; // trigger (b): verified without title, date and source

type ReviewRow = CatalogueReviewInput["rows"][number];

/** One bind per attested column, in descriptor order; a missing key is bound as NULL. */
function attestedBinds(table: ReviewableTable, values: AttestedValues): AttestedValue[] {
  return attestedColumnNames(table).map((column) => values[column] ?? null);
}

/** `alias.c1 IS ?n AND alias.c2 IS ?n+1 …` in descriptor order (`IS`, never `=`: NULL-safe). */
function attestedPredicate(table: ReviewableTable, alias: string, firstParam: number): string {
  return attestedColumnNames(table)
    .map((column, index) => `${alias}.${column} IS ?${firstParam + index}`)
    .join(" AND ");
}

/**
 * SQL that is true when the stored rows of `set` for parent `idSql` equal the JSON array of tuples
 * bound at `?param`, in both directions. INTEGER and REAL compare numerically; order is ignored.
 * Table and column names come only from the descriptor literals. Used by the check and record
 * statements below and, negated, as the discharge writers' lapse condition (EBATT-715 §4.5).
 */
export function setEqualSql(set: AttestedSet, idSql: string, param: number): string {
  const incoming =
    "SELECT " + set.columns.map((_, index) => `json_extract(j.value, '$[${index}]')`).join(", ") +
    ` FROM json_each(?${param}) j`;
  const stored =
    `SELECT ${set.columns.map((c) => `s.${c.column}`).join(", ")} FROM ${set.table} s ` +
    `WHERE s.${set.parentColumn} = ${idSql}`;
  return `NOT EXISTS (${incoming} EXCEPT ${stored}) AND NOT EXISTS (${stored} EXCEPT ${incoming})`;
}

/** ` AND <set predicate>` for each attested set, binding at firstParam, firstParam + 1, … */
function setsPredicate(table: ReviewableTable, alias: string, firstParam: number): string {
  return attestedSets(table).map((set, index) => ` AND ${setEqualSql(set, `${alias}.id`, firstParam + index)}`).join("");
}

/** One JSON array bind per set, in descriptor order; a missing set is bound as []. */
function setBinds(table: ReviewableTable, row: ReviewRow): string[] {
  return attestedSets(table).map((set) => JSON.stringify(row.sets?.[set.key] ?? []));
}

/** One set as canonical JSON: tuples sorted by their key columns, numbers via JSON.stringify. */
export function canonicalSetJson(set: AttestedSet, tuples: readonly AttestedSetTuple[]): string {
  const sorted = [...tuples].sort((a, b) => {
    for (let index = 0; index < set.keyColumnCount; index += 1) {
      if (a[index] !== b[index]) return a[index] - b[index];
    }
    return 0;
  });
  return JSON.stringify(sorted);
}

/** attested_json: the canonical column object plus each set as one canonical JSON string (scalar). */
function recordJson(table: ReviewableTable, row: ReviewRow): string {
  const sets = attestedSets(table);
  const base = canonicalAttestedJson(table, row.attested);
  if (sets.length === 0) return base;
  const values = JSON.parse(base) as Record<string, AttestedValue>;
  for (const set of sets) values[set.key] = canonicalSetJson(set, row.sets?.[set.key] ?? []);
  return JSON.stringify(values);
}

/** The abort: NULL into the table's NOT NULL `review_status` unless the row is present and equal. */
function checkStatement(db: D1Database, table: ReviewableTable, row: ReviewRow): D1PreparedStatement {
  const lastAttestedParam = 2 + attestedColumnNames(table).length;
  const sql =
    `UPDATE ${table} SET review_status = CASE WHEN EXISTS (SELECT 1 FROM ${table} t ` +
    `WHERE t.id = ?1 AND ${attestedPredicate(table, "t", 2)}${setsPredicate(table, "t", lastAttestedParam)}) ` +
    `THEN review_status END ` +
    `WHERE id = (SELECT MIN(id) FROM ${table})`;
  return db.prepare(sql).bind(row.id, ...attestedBinds(table, row.attested), ...setBinds(table, row));
}

/** The record: evidence from the stored document where present, the request else; `RETURNING id`. */
function recordStatement(
  db: D1Database,
  input: CatalogueReviewInput,
  row: ReviewRow,
  json: string,
  sha: string,
): D1PreparedStatement {
  const lastAttestedParam = 13 + attestedColumnNames(input.table).length;
  const sql =
    "INSERT INTO catalogue_reviews (spec_table, spec_id, action, status_before, status_after, " +
    "attested_json, attested_sha256, evidence_title, evidence_document_date, evidence_source_url, " +
    "evidence_sha256, evidence_document_id, reviewer_user_id, reviewer_email, note) " +
    `SELECT '${input.table}', CAST(t.id AS TEXT), 'review', t.review_status, ?2, ?3, ?4, ` +
    "COALESCE(d.title, ?5), COALESCE(d.issued_date, ?6), COALESCE(d.source_url, ?7), COALESCE(d.sha256, ?8), ?9, " +
    "?10, ?11, ?12 " +
    `FROM ${input.table} t ${productDocumentEvidenceJoinSql()} ` +
    `WHERE t.id = ?1 AND ${attestedPredicate(input.table, "t", 13)}${setsPredicate(input.table, "t", lastAttestedParam)} RETURNING id`;
  const e = input.evidence;
  return db.prepare(sql).bind(
    row.id, input.status, json, sha, e.title, e.documentDate, e.sourceUrl, e.sha256, e.documentId,
    input.reviewer.userId, input.reviewer.email, input.note,
    ...attestedBinds(input.table, row.attested), ...setBinds(input.table, row),
  );
}

/** The raise: the new status plus this row's newest record, which statement 2 just created. */
function statusStatement(db: D1Database, input: CatalogueReviewInput, row: ReviewRow): D1PreparedStatement {
  const sql =
    `UPDATE ${input.table} SET review_status = ?2, last_review_id = (SELECT MAX(r.id) ` +
    `FROM catalogue_reviews r WHERE r.spec_table = '${input.table}' AND r.spec_id = CAST(?1 AS TEXT)) ` +
    "WHERE id = ?1";
  return db.prepare(sql).bind(row.id, input.status);
}

/**
 * Apply one review to every row of the request in one batch, or write nothing and report why.
 * `stale` also covers a record statement that matched no row (§4.4: only possible on an empty table,
 * since the check has otherwise aborted).
 */
export async function applyCatalogueReview(
  db: D1Database,
  input: CatalogueReviewInput,
): Promise<CatalogueReviewOutcome> {
  const statements: D1PreparedStatement[] = [];
  /** Index of each row's record statement in `statements`, so RETURNING rows are read by position. */
  const recordIndexes: number[] = [];
  for (const row of input.rows) {
    const json = recordJson(input.table, row);
    const sha = await sha256Hex(json);
    statements.push(checkStatement(db, input.table, row));
    recordIndexes.push(statements.length);
    statements.push(recordStatement(db, input, row, json, sha));
    statements.push(statusStatement(db, input, row));
    statements.push(...productSyncStatements(db, input.table, row.id));
  }

  let results: D1Result[];
  try {
    results = await db.batch(statements);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message.includes(`NOT NULL constraint failed: ${input.table}.review_status`)) return { kind: "stale" };
    if (message.includes(REVIEW_GUARD_MESSAGES.reviewer)) return { kind: "forbidden" };
    if (message.includes(REVIEW_GUARD_MESSAGES.evidence)) return { kind: "evidence_missing" };
    throw error;
  }

  const reviewed: { id: string; reviewId: number }[] = [];
  for (let index = 0; index < input.rows.length; index += 1) {
    // D1 types `results` as unknown; RETURNING id yields one `{ id: number }` row.
    const returned = results[recordIndexes[index]]?.results as { id: number }[] | undefined;
    const reviewId = returned?.[0]?.id;
    if (reviewId === null || reviewId === undefined) return { kind: "stale" };
    reviewed.push({ id: input.rows[index].id, reviewId: Number(reviewId) });
  }
  return { kind: "reviewed", reviewed };
}
