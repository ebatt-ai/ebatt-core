/**
 * One `node:sqlite` handle on the local D1 SQLite file (EBATT-BUGFIX-1243, ebatt#1243).
 *
 * The §8.A local-D1 shims used to start one `npx wrangler d1 execute DB --local` process per SQL
 * statement, which costs seconds each and pushed leg 1170 past its 5-minute cap. This module opens
 * the SAME file wrangler writes once per process with Node 22's built-in `node:sqlite`, so no
 * dependency is added.
 *
 * `node:sqlite` is loaded through `process.getBuiltinModule` and typed by the minimal local
 * interfaces below, because the repo's `@types/node@20` has no `node:sqlite` declarations (a static
 * import fails `tsc` with TS2307) and `package.json` is frozen for this fix.
 */
import { existsSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

type Row = Record<string, unknown>;

interface SqliteStatement {
  readonly sourceSQL: string;
  all(): Row[];
}

/** The subset of `node:sqlite`'s `DatabaseSync` this module uses. */
export interface SqliteDb {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
  close(): void;
}

interface SqliteModule {
  DatabaseSync: new (path: string) => SqliteDb;
}

/**
 * Where wrangler keeps local D1 databases, relative to the wrangler config's directory (the repo
 * root, where every leg runs). wrangler 4.x `getLocalPersistencePath` resolves
 * `dirname(--config)/.wrangler/state` when no `--persist-to` is given, and `executeLocally` appends
 * `v3/d1`; Miniflare stores each D1 database there as `miniflare-D1DatabaseObject/<64-hex>.sqlite`.
 */
export const LOCAL_D1_DIR = ".wrangler/state/v3/d1/miniflare-D1DatabaseObject";

/** SQLite's own lock wait while the preview's workerd holds the same file. Not a retry loop. */
const BUSY_TIMEOUT_MS = 5000;

/** The D1 database file name; excludes Miniflare's `metadata.sqlite` and `-wal`/`-shm` siblings. */
const D1_FILE_PATTERN = /^[0-9a-f]{64}\.sqlite$/;

/** Length of SQL quoted in a boundary-mismatch error. */
const SQL_EXCERPT_CHARS = 200;

/**
 * The local D1 SQLite file in `dir`. Throws, naming the directory listing, unless exactly one
 * candidate exists: the file name is a workerd-derived object id, so it is matched, never guessed.
 */
export function resolveLocalD1File(dir: string = resolve(process.cwd(), LOCAL_D1_DIR)): string {
  if (!existsSync(dir)) {
    throw new Error(
      `local D1 directory not found: ${dir} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`,
    );
  }
  const names = readdirSync(dir).sort();
  const candidates = names.filter((name) => D1_FILE_PATTERN.test(name));
  if (candidates.length !== 1) {
    throw new Error(
      `expected exactly 1 local D1 file in ${dir}, found ${candidates.length}; directory listing: ${names.join(", ") || "(empty)"}`,
    );
  }
  return join(dir, candidates[0]);
}

/** Opens `file` with `node:sqlite` and sets the busy timeout. Journal mode is left as found (WAL). */
export function openSqlite(file: string): SqliteDb {
  const mod = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined;
  if (!mod?.DatabaseSync) {
    throw new Error(`node:sqlite unavailable on Node ${process.version}; Node >= 22.5 required`);
  }
  const db = new mod.DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  return db;
}

/**
 * Removes leading whitespace, empty statements (`;`) and `--`/`/* *\/` comments. Only ever
 * inspects the START of the remaining SQL, so it never looks inside a quoted literal.
 */
function stripLeadingTrivia(sql: string): string {
  let rest = sql;
  for (;;) {
    const trimmed = rest.trimStart();
    if (trimmed.startsWith(";")) {
      rest = trimmed.slice(1);
    } else if (trimmed.startsWith("--")) {
      const eol = trimmed.indexOf("\n");
      rest = eol === -1 ? "" : trimmed.slice(eol + 1);
    } else if (trimmed.startsWith("/*")) {
      const end = trimmed.indexOf("*/", 2);
      rest = end === -1 ? "" : trimmed.slice(end + 2);
    } else {
      return trimmed;
    }
  }
}

/** Prepares the statement at the head of `sql` (which must start with a statement). */
function prepareHead(db: SqliteDb, sql: string): { stmt: SqliteStatement; rest: string } {
  const stmt = db.prepare(sql);
  // sourceSQL is the exact text SQLite's tokenizer consumed; a mismatch would mean a mis-split.
  if (stmt.sourceSQL.length === 0 || !sql.startsWith(stmt.sourceSQL)) {
    throw new Error(`statement boundary mismatch at: ${sql.slice(0, SQL_EXCERPT_CHARS)}`);
  }
  return { stmt, rest: stripLeadingTrivia(sql.slice(stmt.sourceSQL.length)) };
}

/** Runs a prepared statement; node:sqlite rows are null-prototype, wrangler's JSON gave plain ones. */
function plainRows(stmt: SqliteStatement): Row[] {
  return stmt.all().map((row) => ({ ...row }));
}

/**
 * Runs every statement in `sql` and returns the LAST statement's rows (`[]` for empty SQL).
 *
 * `prepare()` compiles only the first statement of a string and silently ignores the rest, so this
 * walks the string with `sourceSQL` (SQLite's own tokenizer), preparing each statement only after
 * the previous one ran: it may create a table the next one uses. A multi-statement string runs in
 * one `BEGIN IMMEDIATE` transaction and rolls back on error, matching wrangler's atomic `db.batch`.
 * IMMEDIATE takes the write lock up front, where busy_timeout applies; a deferred BEGIN can fail
 * SQLITE_BUSY at once when the preview commits between this connection's read and write.
 */
export function execSqlOn(db: SqliteDb, sql: string): Row[] {
  const start = stripLeadingTrivia(sql);
  if (start === "") return [];
  const head = prepareHead(db, start);
  if (head.rest === "") return plainRows(head.stmt);
  db.exec("BEGIN IMMEDIATE");
  try {
    let rows = plainRows(head.stmt);
    let rest = head.rest;
    while (rest !== "") {
      const next = prepareHead(db, rest);
      rows = plainRows(next.stmt);
      rest = next.rest;
    }
    db.exec("COMMIT");
    return rows;
  } catch (err) {
    rollback(db, err);
    throw err;
  }
}

/** Rolls back the open transaction; a rollback failure is attached to the original error. */
function rollback(db: SqliteDb, original: unknown): void {
  try {
    db.exec("ROLLBACK");
  } catch (rollbackErr) {
    if (original instanceof Error && !("cause" in original)) {
      Object.assign(original, { cause: rollbackErr });
    }
  }
}

let handle: SqliteDb | undefined;

/**
 * Runs SQL against the local D1 file, opened once per process; returns the LAST statement's rows.
 * The same contract as the wrangler-backed `runSql` it replaces, including multi-statement strings.
 */
export function runSqlite(sql: string): Row[] {
  handle ??= openSqlite(resolveLocalD1File());
  return execSqlOn(handle, sql);
}
