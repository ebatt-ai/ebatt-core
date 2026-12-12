/**
 * Local-D1 helpers for the EBATT-542 §8.A probe
 * (scripts/verify-ebatt-542-assistant-held-values-runtime.ts). Split out only to keep that
 * probe under the file-length cap; it is part of the same §8.A artefact and has no other caller
 * (precedents scripts/lib/ebatt-530-local-d1.ts and scripts/lib/ebatt-539-local-d1.ts).
 *
 * `localDb()` is a D1Database shim over the local D1 SQLite file the preview Worker serves, the one
 * `wrangler d1 execute --local` writes, opened once through `node:sqlite` (./local-d1-sqlite.ts;
 * EBATT-BUGFIX-1243 replaced a wrangler process per statement). A multi-statement string is atomic,
 * as wrangler's `db.batch` was. Unlike EBATT-530's read-only adapter it ALLOWS writes: later sprints'
 * legs (RA-542f, RA-542j/k) run real writers through it. Bound parameters are inlined as SQL
 * literals; every value is a fixture constant or a value the probe's own code produced, never
 * user input, and a `?`/param count mismatch throws before anything runs.
 */
import type { D1Database } from "../../src/lib/cloudflare-types";

import { runSqlite } from "./local-d1-sqlite";

type Row = Record<string, unknown>;

/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

/**
 * Runs SQL against the local D1; returns the LAST statement's rows. A failure carries SQLite's own
 * message verbatim (`database is locked` is what scripts/ra-run-legs.sh's ebatt#1087 retry greps).
 */
export function runSql(command: string): Row[] {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** A single-quoted SQL string literal. Seed values are fixture constants, never user input. */
export function sqlText(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/** A SQL literal for a bound parameter. */
export function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "object") throw new Error(`unsupported bind value type: ${Object.prototype.toString.call(value)}`);
  return sqlText(String(value));
}

/** The statement with every `?` replaced by its bound literal; throws on a count mismatch. */
export function inline({ sql, params }: { sql: string; params: unknown[] }): string {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  if (placeholders !== params.length) {
    // Loud on purpose: a silent off-by-one still runs, with values in the wrong columns.
    throw new Error(`placeholder/param mismatch: ${placeholders} '?' but ${params.length} bound. sql=${sql}`);
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

interface ShimStatement {
  bind(...params: unknown[]): ShimStatement;
  first(col?: string): Promise<unknown>;
  all(): Promise<{ results: Row[]; success: true; meta: Record<string, never> }>;
  raw(): Promise<unknown[][]>;
  run(): Promise<{ results: Row[]; success: true; meta: { changes: number; last_row_id: number } }>;
}

/** A D1Database over the local SQLite. Reads and writes both run. */
export function localDb(): D1Database {
  const bound = new WeakMap<object, { sql: string; params: unknown[] }>();
  const exec = (rec: { sql: string; params: unknown[] }): Row[] => runSql(inline(rec));
  const db = {
    prepare(sql: string): ShimStatement {
      const rec = { sql, params: [] as unknown[] };
      const stmt: ShimStatement = {
        bind(...params: unknown[]) {
          rec.params = params;
          return stmt;
        },
        first: async (col?: string) => {
          const row = exec(rec)[0] ?? null;
          return col ? (row?.[col] ?? null) : row;
        },
        all: async () => ({ results: exec(rec), success: true, meta: {} }),
        raw: async () => exec(rec).map((r) => Object.values(r)),
        run: async () => {
          const results = exec(rec);
          // Report what SQLite actually changed, as D1 does. A hard-coded 0 made every writer
          // that checks `meta.changes` (org-scoped patchProjectContext, EBATT-673) read "no row".
          const [meta] = runSql("SELECT changes() AS changes, last_insert_rowid() AS last_row_id;");
          return { results, success: true, meta: { changes: Number(meta?.changes ?? 0), last_row_id: Number(meta?.last_row_id ?? 0) } };
        },
      };
      bound.set(stmt, rec);
      return stmt;
    },
    async batch(stmts: object[]): Promise<unknown[]> {
      const recs = stmts.map((s) => bound.get(s)).filter((r): r is { sql: string; params: unknown[] } => r !== undefined);
      return recs.map((r) => ({ results: exec(r), success: true, meta: {} }));
    },
  };
  return db as unknown as D1Database;
}
