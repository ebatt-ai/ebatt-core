/**
 * The read-only, recording local-D1 adapter for the EBATT-530 §8.A probe
 * (scripts/verify-ebatt-530-tool-ownership-registry-runtime.ts). Split out only to keep that probe
 * under the file-length cap; it is part of the same §8.A artefact and has no other caller.
 *
 * Copied from scripts/verify-ebatt-512-assemble-project-context-ownership-runtime.ts:84-157, with
 * three changes (SPEC §8.A): every execution method (first/all/raw/run/batch) REFUSES a mutating
 * statement before it reaches D1, every D1 error is recorded, and a PROJECT_DOCS stub records and
 * throws on put/delete.
 *
 * `runSql` runs on the local D1 SQLite file through `node:sqlite` (./local-d1-sqlite.ts;
 * EBATT-BUGFIX-1247 replaced a `wrangler d1 execute --local` process per statement).
 */
import type { AIEnv } from "../../src/lib/ai/provider";
import type { ProbeIds } from "../../src/lib/ai/tools/tool-ownership-registry";

import { runSqlite } from "./local-d1-sqlite";

const MUTATING = /^\s*(INSERT|REPLACE|UPDATE|DELETE)\b/i;
const SQL_PREVIEW_CHARS = 80;
/** Length of SQL quoted in a failed-query error. */
const SQL_EXCERPT_CHARS = 500;

export interface Captured { sql: string; params: unknown[]; error?: string; mutating?: boolean }
export interface Log { statements: Captured[]; r2Writes: string[]; egress: string[] }
export const newLog = (): Log => ({ statements: [], r2Writes: [], egress: [] });

export function errorText(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

/** A SQL literal. Every value is a fixture constant or a probe literal, never user input. */
export function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "1" : "0";
  if (typeof value === "object") throw new Error(`unsupported bind value type: ${Object.prototype.toString.call(value)}`);
  return `'${String(value).replace(/'/g, "''")}'`;
}

function inline({ sql, params }: Captured): string {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  if (placeholders !== params.length) {
    // Loud on purpose: a silent off-by-one still runs, with values in the wrong columns.
    throw new Error(`placeholder/param mismatch: ${placeholders} '?' but ${params.length} bound. sql=${sql}`);
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/**
 * Runs ONE statement against the local D1 and returns its rows. A failure carries SQLite's own
 * message on line 1 (`errorText` reads only that line).
 */
export function runSql(command: string): Array<Record<string, unknown>> {
  try {
    return runSqlite(command);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    // Object.assign, not the `{ cause }` option: tsconfig's lib predates ES2022.
    throw Object.assign(new Error(`local D1 query failed: ${msg}; sql=${command.slice(0, SQL_EXCERPT_CHARS)}`), { cause: err });
  }
}

/** Refuses a mutating statement WITHOUT executing it; records any D1 error, then rethrows. */
function execute(rec: Captured): Array<Record<string, unknown>> {
  if (MUTATING.test(rec.sql)) {
    rec.mutating = true;
    throw new Error("refused mutating statement (EBATT-530 §8.A is read-only)");
  }
  try {
    return runSql(inline(rec));
  } catch (err) {
    rec.error = errorText(err);
    throw err;
  }
}

export function localEnv(log: Log): AIEnv {
  const recs = new WeakMap<object, Captured>();
  const DB = {
    prepare(sql: string) {
      const rec: Captured = { sql, params: [] };
      log.statements.push(rec);
      const stmt = {
        bind(...params: unknown[]) {
          rec.params = params;
          return stmt;
        },
        first: async (col?: string): Promise<unknown> => {
          const row = execute(rec)[0] ?? null;
          return col ? (row?.[col] ?? null) : row;
        },
        all: async () => ({ results: execute(rec), success: true, meta: {} }),
        raw: async (): Promise<unknown[][]> => execute(rec).map((r) => Object.values(r)),
        run: async () => ({ results: execute(rec), success: true, meta: { changes: 0, last_row_id: 0 } }),
      };
      recs.set(stmt, rec);
      return stmt;
    },
    async batch(stmts: object[]): Promise<unknown[]> {
      const batch = stmts.map((s) => recs.get(s)).filter((r): r is Captured => r !== undefined);
      const refused = batch.filter((r) => MUTATING.test(r.sql));
      if (refused.length > 0) {
        for (const r of refused) r.mutating = true;
        throw new Error("refused a batch containing a mutating statement (EBATT-530 §8.A is read-only)");
      }
      return batch.map((r) => ({ results: execute(r), success: true, meta: {} }));
    },
  };
  const r2Write = async (key: string): Promise<never> => {
    log.r2Writes.push(key);
    throw new Error("R2 write refused by the EBATT-530 probe");
  };
  const PROJECT_DOCS = { get: async () => null, head: async () => null, put: r2Write, delete: r2Write };
  return { DB, PROJECT_DOCS, ANTHROPIC_API_KEY: "" } as unknown as AIEnv;
}

/** Recursively key-sorted JSON, so key order cannot fake a mismatch. */
export function canonical(value: unknown): string {
  const sort = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(sort)
      : v && typeof v === "object"
        ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sort((v as Record<string, unknown>)[k])]))
        : v;
  return JSON.stringify(sort(value)) ?? "undefined";
}

/** Replaces every supplied id with `<kind>`, longest first: the caller's own input is not a leak. */
export function redact(text: string, ids: ProbeIds): string {
  const pairs = Object.entries(ids).sort(([, a], [, b]) => b.length - a.length);
  return pairs.reduce((acc, [kind, id]) => acc.split(id).join(`<${kind}>`), text);
}

export function problems(log: Log): string[] {
  return [
    ...log.statements.filter((s) => s.mutating).map((s) => `mutating: ${s.sql.replace(/\s+/g, " ").slice(0, SQL_PREVIEW_CHARS)}`),
    ...log.statements.filter((s) => s.error).map((s) => `sql error: ${s.error}`),
    ...log.r2Writes.map((k) => `R2 write: ${k}`),
    ...log.egress.map((u) => `egress: ${u}`),
  ];
}
