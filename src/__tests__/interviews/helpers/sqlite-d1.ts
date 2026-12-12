/**
 * A D1-shaped adapter over `node:sqlite` for the EBATT-713 interview query tests (SPEC §5 Sprint 1,
 * §8). Copied from the in-test adapter of `invitation-queries.test.ts` (which is not edited, plan
 * Phase 1.1) with three additions the later sprints need:
 *
 * 1. `batch` runs every statement in ONE transaction (`BEGIN` → each statement → `COMMIT`), rolls
 *    back and rethrows on the first error, the semantics `db.batch` gives on the edge (Sprint 2
 *    case 8 pins the rollback).
 * 2. `meta.changes` is the engine's real `changes` count from `run()` — never a flat 0.
 * 3. `RETURNING` support: `node:sqlite` 22.x executes a `RETURNING` statement through `run()` but
 *    discards its rows, while amendment A6 counts `results[i].results.length`. A statement whose
 *    SQL matches `/\bRETURNING\b/i` therefore executes through `all()` and reports
 *    `results = rows`, `meta.changes = rows.length`; every other statement uses `run()` and reports
 *    `results = []`, `meta.changes = Number(changes)`.
 *
 * The foreign-key pragma is deliberately NOT set here: each test opens `:memory:`, sets the pragma
 * and applies `migrationSql("interview-capture-core")` itself (Sprint 4's tests do the same).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { D1Database, D1PreparedStatement, D1Result } from "@/lib/cloudflare-types";
import type { SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

/** One execution, recorded in order: the statement text and its bound arguments. */
export interface RunLog {
  sql: string;
  args: unknown[];
}

/** `node:sqlite`'s statement subset this adapter calls (typed locally, as local-d1-sqlite.ts does). */
interface SqliteStatement {
  all: (...args: unknown[]) => Row[];
  run: (...args: unknown[]) => { changes: number | bigint };
}

/** Matches a statement whose rows the engine returns; see the header's point 3. */
const RETURNING = /\bRETURNING\b/i;

/** The migration file for a suffix: `migrations/NNNN_<suffix>.sql`. A renumber is a rename. */
export function migrationSql(suffix: string, dir: string = join(process.cwd(), "migrations")): string {
  const pattern = new RegExp(`^\\d{4}_${suffix}\\.sql$`);
  const files = readdirSync(dir).filter((file) => pattern.test(file));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
}

/** `undefined → null`, `boolean → 0|1`; the D1 bind normalisation the copied adapter applies. */
function bindable(values: unknown[]): unknown[] {
  return values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));
}

/** The metadata the engine does not report in a shape D1 uses; `changes` is the real count. */
function meta(changes: number): D1Result["meta"] {
  return {
    duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
  };
}

/** Non-enumerable handle `batch` uses to run a statement built by this adapter. */
const EXECUTE = Symbol("sqlite-d1-execute");

interface ExecutableStatement {
  [EXECUTE]: () => { results: Row[]; changes: number };
}

/**
 * A D1Database over one open `node:sqlite` handle. `beforeRun` fires immediately before every
 * execution, inside a batch or outside, so a test can revoke an invitation between a read and a
 * batch; `runs` records every execution as `{ sql, args }`.
 */
export function createSqliteD1(
  handle: SqliteDb,
  beforeRun?: (sql: string) => void,
): { db: D1Database; runs: RunLog[] } {
  const runs: RunLog[] = [];

  const prepare = (sql: string): D1PreparedStatement => {
    const statement = handle.prepare(sql) as unknown as SqliteStatement;
    let args: unknown[] = [];

    /** Records the execution and fires the hook; both paths run a statement exactly once. */
    const trace = (): void => {
      beforeRun?.(sql);
      runs.push({ sql, args: [...args] });
    };

    /** Rows path: `all()` executes any statement and returns its rows (the copied adapter's shape). */
    const executeRows = (): { results: Row[]; changes: number } => {
      trace();
      const results = statement.all(...args).map((row) => ({ ...row }));
      return { results, changes: results.length };
    };

    /** Write path: `run()` reports the engine's real change count. */
    const executeWrite = (): { results: Row[]; changes: number } => {
      trace();
      const { changes } = statement.run(...args);
      return { results: [], changes: Number(changes) };
    };

    const prepared = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
      },
      first: async (): Promise<Row | null> => executeRows().results[0] ?? null,
      all: async (): Promise<D1Result<Row[]>> => {
        const { results, changes } = executeRows();
        return { results, success: true, meta: meta(changes) };
      },
      // A `RETURNING` statement must report its rows here too (A6); everything else is a write.
      run: async (): Promise<D1Result<Row[]>> => {
        const { results, changes } = RETURNING.test(sql) ? executeRows() : executeWrite();
        return { results, success: true, meta: meta(changes) };
      },
      // D1.raw: one array of column values per row (unused by these tests; typed for D1PreparedStatement).
      raw: async (): Promise<Row[]> =>
        executeRows().results.map((row) => Object.values(row) as unknown as Row),
    };

    Object.defineProperty(prepared, EXECUTE, {
      value: (): { results: Row[]; changes: number } =>
        RETURNING.test(sql) ? executeRows() : executeWrite(),
      enumerable: false,
    });

    return prepared as unknown as D1PreparedStatement;
  };

  const batch = async <T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> => {
    handle.exec("BEGIN");
    try {
      const out: D1Result<T>[] = [];
      for (const item of statements) {
        const { results, changes } = (item as unknown as ExecutableStatement)[EXECUTE]();
        out.push({ results: results as T, success: true, meta: meta(changes) });
      }
      handle.exec("COMMIT");
      return out;
    } catch (error) {
      try {
        handle.exec("ROLLBACK");
      } catch (rollbackError) {
        if (error instanceof Error && !("cause" in error)) Object.assign(error, { cause: rollbackError });
      }
      throw error;
    }
  };

  const db = {
    prepare,
    batch,
    dump: async () => new ArrayBuffer(0),
    exec: async () => ({ count: 0, duration: 0 }),
  } as unknown as D1Database;

  return { db, runs };
}
