/**
 * Local-D1 helpers for the EBATT-539 §8.A probe
 * (scripts/verify-ebatt-539-assistant-upload-filing-runtime.ts). Split out only to keep that
 * probe under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-530-local-d1.ts).
 *
 * Every id interpolated into SQL is one the preview's API returned to the probe (or a seed
 * fixture constant), and `sqlId` rejects anything outside `[A-Za-z0-9-]{1,64}` before it is
 * interpolated, so a malformed response can never inject SQL.
 *
 * `d1` runs on the local D1 SQLite file through `node:sqlite` (./local-d1-sqlite.ts;
 * EBATT-BUGFIX-1279 replaced a `wrangler d1 execute --local` process per call).
 */
import { runSqlite } from "./local-d1-sqlite";

const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;
/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

type Row = Record<string, unknown>;

/** Runs SQL against the preview's local D1; returns the LAST statement's rows. */
export function d1(sql: string): Row[] {
  try {
    return runSqlite(sql);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${sql.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** A quoted SQL id literal; throws on anything that is not a plain id. */
export function sqlId(id: string): string {
  if (!SAFE_ID.test(id)) throw new Error(`refusing to interpolate a non-id value into SQL: ${JSON.stringify(id)}`);
  return `'${id}'`;
}

/** `IN (...)` body; `NULL` for an empty list, which matches nothing. */
export function inList(ids: string[]): string {
  return ids.length ? ids.map(sqlId).join(", ") : "NULL";
}

export function one(sql: string): Row | null {
  return d1(sql)[0] ?? null;
}

export function count(sql: string): number {
  return Number(one(sql)?.n ?? NaN);
}

/**
 * RA-539z: deletes the probe's own rows child-first, then returns how many remain.
 * doc ids are read before doc_register is emptied so the remaining-row count can name them.
 */
export function cleanup(projectIds: string[], uploadIds: string[]): number {
  const P = inList(projectIds);
  const U = inList(uploadIds);
  const docIds = d1(`SELECT id FROM doc_register WHERE project_id IN (${P})`).map((r) => String(r.id));
  const D = inList(docIds);
  d1(
    [
      `DELETE FROM doc_extractions WHERE upload_id IN (${U})`,
      `DELETE FROM revision_events WHERE project_id IN (${P})`,
      `DELETE FROM doc_versions WHERE doc_id IN (${D}) OR upload_id IN (${U})`,
      `DELETE FROM doc_register WHERE project_id IN (${P})`,
      `DELETE FROM project_document_uploads WHERE id IN (${U})`,
      `DELETE FROM project_contexts WHERE id IN (${P})`,
    ].join("; "),
  );
  return count(
    `SELECT (SELECT COUNT(*) FROM doc_extractions WHERE upload_id IN (${U}))
      + (SELECT COUNT(*) FROM revision_events WHERE project_id IN (${P}))
      + (SELECT COUNT(*) FROM doc_versions WHERE doc_id IN (${D}) OR upload_id IN (${U}))
      + (SELECT COUNT(*) FROM doc_register WHERE project_id IN (${P}))
      + (SELECT COUNT(*) FROM project_document_uploads WHERE id IN (${U}))
      + (SELECT COUNT(*) FROM project_contexts WHERE id IN (${P})) AS n`,
  );
}
