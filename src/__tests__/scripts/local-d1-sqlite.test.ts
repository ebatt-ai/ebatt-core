/**
 * EBATT-BUGFIX-1243: the node:sqlite local-D1 runner behind the EBATT-542 §8.A shim. Every test
 * works in its own temp directory and never touches the repo's .wrangler/ state.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { execSqlOn, openSqlite, resolveLocalD1File, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

const HEX_A = "a".repeat(64);
const HEX_B = "0123456789abcdef".repeat(4);

let dir: string;
let db: SqliteDb | undefined;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bugfix1243-"));
});

afterEach(() => {
  db?.close();
  db = undefined;
  rmSync(dir, { recursive: true, force: true });
});

const touch = (...names: string[]): void => {
  for (const name of names) writeFileSync(join(dir, name), "");
};

describe("execSqlOn", () => {
  beforeEach(() => {
    db = openSqlite(join(dir, "test.sqlite"));
  });

  it("should return the last statement's rows when given a multi-statement string", () => {
    const rows = execSqlOn(
      db!,
      "CREATE TABLE t(a TEXT); INSERT INTO t VALUES('x;y''z'); /* c; */ INSERT INTO t VALUES('b');\n" +
        "SELECT a FROM t ORDER BY a; -- trailing",
    );
    expect(rows).toEqual([{ a: "b" }, { a: "x;y'z" }]);
    for (const row of rows) expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
  });

  it("should return no rows for SQL that is only whitespace, comments and empty statements", () => {
    expect(execSqlOn(db!, "  -- nothing\n /* here */ ;; ")).toEqual([]);
  });

  it("should throw with the SQLite message when a statement is invalid", () => {
    expect(() => execSqlOn(db!, "SELECT * FROM nope")).toThrow(/no such table: nope/);
  });

  it("should roll back every statement of a multi-statement string when one fails", () => {
    execSqlOn(db!, "CREATE TABLE t(a TEXT)");
    expect(() => execSqlOn(db!, "INSERT INTO t VALUES('kept?'); INSERT INTO missing VALUES(1);")).toThrow(
      /no such table: missing/,
    );
    expect(execSqlOn(db!, "SELECT count(*) AS n FROM t")).toEqual([{ n: 0 }]);
    // The connection is usable afterwards: no transaction was left open.
    expect(execSqlOn(db!, "INSERT INTO t VALUES('ok'); SELECT a FROM t")).toEqual([{ a: "ok" }]);
  });
});

describe("resolveLocalD1File", () => {
  it("should throw naming the directory listing when no candidate file exists", () => {
    touch("metadata.sqlite");
    expect(() => resolveLocalD1File(dir)).toThrow(/found 0; directory listing: metadata\.sqlite/);
  });

  it("should throw naming the directory listing when two candidate files exist", () => {
    touch(`${HEX_A}.sqlite`, `${HEX_B}.sqlite`);
    expect(() => resolveLocalD1File(dir)).toThrow(/found 2/);
    expect(() => resolveLocalD1File(dir)).toThrow(new RegExp(`${HEX_B}\\.sqlite, ${HEX_A}\\.sqlite`));
  });

  it("should resolve the single candidate and ignore metadata.sqlite, -wal and -shm siblings", () => {
    touch("metadata.sqlite", "metadata.sqlite-wal", `${HEX_A}.sqlite`, `${HEX_A}.sqlite-wal`, `${HEX_A}.sqlite-shm`);
    expect(resolveLocalD1File(dir)).toBe(join(dir, `${HEX_A}.sqlite`));
  });

  it("should throw when the local D1 directory does not exist", () => {
    const missing = join(dir, "absent");
    expect(() => resolveLocalD1File(missing)).toThrow(/local D1 directory not found: .*absent/);
  });
});
