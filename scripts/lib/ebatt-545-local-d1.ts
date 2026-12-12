/**
 * Local-D1 helpers for the EBATT-545 §8.A probe
 * (scripts/verify-ebatt-545-phase-status-evidence-runtime.ts). Split out only to keep that
 * probe under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedent scripts/lib/ebatt-539-local-d1.ts).
 *
 * Every id interpolated into SQL is one the preview's API returned to the probe (or derived from
 * it), and `sqlId` rejects anything outside `[A-Za-z0-9-]{1,64}` before it is interpolated, so a
 * malformed response can never inject SQL.
 *
 * `d1` runs on the local D1 SQLite file through `node:sqlite` (./local-d1-sqlite.ts;
 * EBATT-BUGFIX-1247 replaced a `wrangler d1 execute --local` process per call).
 */
import { runSqlite } from "./local-d1-sqlite";

export const SAFE_ID = /^[A-Za-z0-9-]{1,64}$/;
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

/** RA-545j (Sprint 2): the stored stage-status map for P, or null when the row is absent. */
export function storedStatusMap(P: string): string | null {
  const m = d1(`SELECT stage_statuses_json AS m FROM project_contexts WHERE id = ${sqlId(P)}`)[0]?.m;
  return typeof m === "string" ? m : null;
}

/** RA-545k (Sprint 2): whether P's layout basis equals its current (ieee485, battery) pair. */
export function layoutBasisMatchesPair(P: string): { same: boolean; basis: string | null } {
  const row = d1(`SELECT layout_basis_json = json_array(NULLIF(ieee485_result_json,'null'),
    NULLIF(selected_battery_json,'null')) AS same, layout_basis_json AS basis
    FROM project_contexts WHERE id = ${sqlId(P)}`)[0];
  return { same: Number(row?.same) === 1, basis: typeof row?.basis === "string" ? row.basis : null };
}
