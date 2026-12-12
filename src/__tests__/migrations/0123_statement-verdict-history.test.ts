/**
 * EBATT-888 Sprint 1 — migration 0123 adds the append-only `statement_line_verdict_history`
 * table and one non-unique index on the quote identity. Real SQLite (Node 22 `node:sqlite`) via
 * `scripts/lib/local-d1-sqlite.ts`.
 *
 * Proves: additive-only DDL, STRICT table, the fifteen columns in order with their nullability,
 * type/nullability parity with the shared columns of `statement_line_verdicts` (migration 0121),
 * and the index. Does NOT prove production state: the deploy gate applies 0123 remotely.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

const HISTORY_COLUMNS = [
  "id",
  "verdict_id",
  "quote_kind",
  "quote_ref",
  "vendor_kind",
  "vendor_ref",
  "period",
  "verdict",
  "reason",
  "order_value_minor",
  "currency",
  "fee_minor",
  "decided_by",
  "decided_at",
  "created_at",
];

let sqlite: SqliteDb;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const columns = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

/** The index row, with `tbl_name` proving which table it belongs to. */
const indexRow = (name: string): Row | undefined =>
  rows(`SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND name = '${name}'`)[0];

const indexColumns = (name: string): unknown[] =>
  rows(`PRAGMA index_info(${name})`).map((row) => row.name);

function v1(id: string, verdictId: string): string {
  return `INSERT INTO statement_line_verdict_history
      (id, verdict_id, quote_kind, quote_ref, vendor_kind, vendor_ref, period, verdict, currency,
       decided_by, decided_at)
    VALUES
      ('${id}', '${verdictId}', 'generic', 'q_1', 'org', 'org_1', '2026-11', 'confirmed', 'AUD',
       'u_1', '2026-12-01T00:00:00Z')`;
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-888 Sprint 1 — migration 0123 statement verdict history", () => {
  it("is the only statement-verdict-history migration and adds no CHECK or destructive statement", () => {
    const files = readdirSync(dir).filter((file) =>
      /^\d{4}_statement-verdict-history\.sql$/.test(file),
    );
    expect(files).toHaveLength(1);

    const ddl = migrationSql("statement-verdict-history").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE statement_line_verdict_history/);
    expect(ddl.match(/\)\s*STRICT\s*;/g) ?? []).toHaveLength(1);
  });

  it("creates the table STRICT", () => {
    sqlite.exec(migrationSql("statement-verdict-history"));
    const tableSql = rows(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'statement_line_verdict_history'",
    )[0]?.sql as string;
    expect(tableSql).toContain(") STRICT");
  });

  it("creates the fifteen columns in order with their nullability and defaults", () => {
    sqlite.exec(migrationSql("statement-verdict-history"));
    const table = columns("statement_line_verdict_history");

    expect(table.map((column) => column.name)).toEqual(HISTORY_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("verdict_id")?.notnull).toBe(1);
    expect(byName.get("reason")?.notnull).toBe(0);
    expect(byName.get("order_value_minor")?.notnull).toBe(0);
    expect(byName.get("currency")?.type).toBe("TEXT");
    expect(byName.get("currency")?.notnull).toBe(1);
    expect(byName.get("fee_minor")?.type).toBe("INTEGER");
    expect(byName.get("fee_minor")?.notnull).toBe(1);
    expect(String(byName.get("fee_minor")?.dflt_value)).toBe("0");
    for (const required of [
      "quote_kind", "quote_ref", "vendor_kind", "vendor_ref", "period", "verdict",
      "decided_by", "decided_at", "created_at",
    ]) {
      expect(byName.get(required)?.notnull).toBe(1);
    }
  });

  it("matches 0121's declared type and nullability on every shared column", () => {
    sqlite.exec(migrationSql("vendor-statements"));
    sqlite.exec(migrationSql("statement-verdict-history"));

    const verdict = new Map(columns("statement_line_verdicts").map((c) => [c.name, c]));
    const history = columns("statement_line_verdict_history");
    const shared = history.filter((column) => verdict.has(column.name));
    // The shared set is non-vacuous: id and every copied statement column except verdict_id.
    expect(shared.map((column) => column.name)).toEqual(
      HISTORY_COLUMNS.filter((name) => name !== "verdict_id"),
    );

    for (const column of shared) {
      const counterpart = verdict.get(column.name);
      expect(column.type, `${String(column.name)} type`).toBe(counterpart?.type);
      expect(column.notnull, `${String(column.name)} nullability`).toBe(counterpart?.notnull);
    }
  });

  it("creates the non-unique index on the quote identity", () => {
    sqlite.exec(migrationSql("statement-verdict-history"));

    const index = indexRow("idx_statement_verdict_history_quote");
    expect(index?.tbl_name).toBe("statement_line_verdict_history");
    expect(index?.sql).not.toMatch(/UNIQUE/i);
    expect(indexColumns("idx_statement_verdict_history_quote")).toEqual([
      "quote_kind", "quote_ref", "decided_at",
    ]);
  });

  it("defaults fee_minor to 0, accepts a NULL order_value_minor and appends repeats", () => {
    sqlite.exec(migrationSql("statement-verdict-history"));
    sqlite.exec(v1("h1", "v1"));
    sqlite.exec(v1("h2", "v1"));

    const stored = rows(
      "SELECT fee_minor, order_value_minor, verdict_id FROM statement_line_verdict_history ORDER BY rowid",
    );
    expect(stored).toHaveLength(2);
    expect(stored[0]?.fee_minor).toBe(0);
    expect(stored[0]?.order_value_minor).toBeNull();
    expect(stored.map((row) => row.verdict_id)).toEqual(["v1", "v1"]);
  });
});
