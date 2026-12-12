/**
 * EBATT-712 Sprint 1 — SPEC §5 cases 12–20 for `scripts/lib/probe-sql.ts`, with the binding
 * operator amendments A5 (hostile value through `execSqlOn`) and A6 (C0 + DEL rejection, lone
 * surrogate accepted). Every value is a real round trip through an in-memory `node:sqlite`
 * database, not a comparison of `sqlLit`'s output alone, except the literal-form assertions.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { execSqlOn, openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { SQL_LIT_MAX_CHARS, sqlInt, sqlLit } from "../../../scripts/lib/probe-sql";

let db: SqliteDb;

beforeAll(() => {
  db = openSqlite(":memory:");
});

afterAll(() => {
  db.close();
});

/** `value` through SQLite and back; SPEC §5's round-trip shape. */
function roundTrip(value: string): unknown {
  return db.prepare(`SELECT ${sqlLit(value)} AS v`).all()[0].v;
}

describe("sqlLit", () => {
  it("should round-trip a value with a space (case 12)", () => {
    expect(roundTrip("Workspace 1")).toBe("Workspace 1");
  });

  it("should round-trip a value with a slash (case 13)", () => {
    expect(roundTrip("ra673/missing-object.pdf")).toBe("ra673/missing-object.pdf");
  });

  it("should double an embedded single quote and round-trip it (case 14)", () => {
    expect(sqlLit("O'Brien")).toBe("'O''Brien'");
    expect(roundTrip("O'Brien")).toBe("O'Brien");
  });

  it("should round-trip a backslash unchanged (case 15)", () => {
    expect(roundTrip("a\\b")).toBe("a\\b");
  });

  it("should round-trip non-ASCII text and the empty string (case 16)", () => {
    expect(roundTrip("Zürich — 東京")).toBe("Zürich — 東京");
    expect(sqlLit("")).toBe("''");
    expect(roundTrip("")).toBe("");
  });

  it("should keep a hostile value as data and leave the table in place (case 17, A5)", () => {
    const hostile = "'); DROP TABLE t; --";
    db.exec("CREATE TABLE IF NOT EXISTS t (id INTEGER)");

    // The value-bearing SELECT is LAST: execSqlOn returns the last statement's rows.
    const rows = execSqlOn(db, `SELECT 1; SELECT ${sqlLit(hostile)} AS v`);
    expect(rows[0].v).toBe(hostile);

    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 't'").all();
    expect(tables).toHaveLength(1);
  });

  it("should reject NUL, newline, tab and DEL, naming the index (case 18, A6)", () => {
    const rejected: Array<[string, string]> = [
      ["ab\u0000", "U+0000 at index 2"],
      ["ab\n", "U+000A at index 2"],
      ["ab\t", "U+0009 at index 2"],
      ["ab\u007f", "U+007F at index 2"],
    ];
    for (const [value, named] of rejected) {
      // A plain string is a substring match: `U+` in a RegExp would read `+` as a quantifier.
      expect(() => sqlLit(value)).toThrow(`control character ${named}`);
    }

    // A6: a lone surrogate is not a C0 character, and the statement it builds must still parse.
    expect(() => sqlLit("\uD800")).not.toThrow();
    expect(() => db.prepare(`SELECT ${sqlLit("\uD800")} AS v`).all()).not.toThrow();
  });

  it("should accept exactly SQL_LIT_MAX_CHARS characters and reject one more (case 19)", () => {
    expect(sqlLit("x".repeat(SQL_LIT_MAX_CHARS))).toHaveLength(SQL_LIT_MAX_CHARS + 2);
    expect(() => sqlLit("x".repeat(SQL_LIT_MAX_CHARS + 1))).toThrow(/over the 4096-char limit/);
  });
});

describe("sqlInt", () => {
  it("should format safe integers and reject everything else (case 20)", () => {
    expect(sqlInt(42)).toBe("42");
    expect(sqlInt(-7)).toBe("-7");

    for (const value of [1.5, NaN, Infinity, 2 ** 53]) {
      expect(() => sqlInt(value)).toThrow(/not a safe integer/);
    }
  });
});
