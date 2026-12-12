/**
 * EBATT-884 Sprint 2 — migration 0121 adds `statement_line_verdicts` and `statement_notices`,
 * with one unique index on the quote verdict identity and one on the per-vendor-period notice.
 * Real SQLite (Node 22 `node:sqlite`) via `scripts/lib/local-d1-sqlite.ts`.
 *
 * Proves: additive-only DDL, STRICT tables, column order/defaults, the three indexes each naming
 * their own table, and that no pre-existing table is touched. Does NOT prove production state:
 * the deploy gate applies 0121 remotely.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

const VERDICT_COLUMNS = [
  "id",
  "quote_kind",
  "quote_ref",
  "vendor_kind",
  "vendor_ref",
  "vendor_org_id",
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

const NOTICE_COLUMNS = [
  "id",
  "vendor_kind",
  "vendor_ref",
  "vendor_org_id",
  "period",
  "claimed_at",
  "sent_at",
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

beforeEach(() => {
  sqlite = openSqlite(":memory:");
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-884 Sprint 2 — migration 0121 vendor statements", () => {
  it("is the only vendor-statements migration and adds no CHECK or destructive statement", () => {
    const files = readdirSync(dir).filter((file) => /^\d{4}_vendor-statements\.sql$/.test(file));
    expect(files).toHaveLength(1);

    const ddl = migrationSql("vendor-statements").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE statement_line_verdicts/);
    expect(ddl).toMatch(/CREATE TABLE statement_notices/);
    expect(ddl.match(/\)\s*STRICT\s*;/g) ?? []).toHaveLength(2);
  });

  it("creates both tables STRICT", () => {
    sqlite.exec(migrationSql("vendor-statements"));
    for (const table of ["statement_line_verdicts", "statement_notices"]) {
      const tableSql = rows(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`,
      )[0]?.sql as string;
      expect(tableSql).toContain(") STRICT");
    }
  });

  it("creates the fifteen statement_line_verdicts columns in order with their nullability", () => {
    sqlite.exec(migrationSql("vendor-statements"));
    const table = columns("statement_line_verdicts");

    expect(table.map((column) => column.name)).toEqual(VERDICT_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("reason")?.notnull).toBe(0);
    expect(byName.get("order_value_minor")?.notnull).toBe(0);
    expect(byName.get("vendor_org_id")?.notnull).toBe(0);
    expect(byName.get("fee_minor")?.type).toBe("INTEGER");
    expect(byName.get("fee_minor")?.notnull).toBe(1);
    expect(String(byName.get("fee_minor")?.dflt_value)).toBe("0");
    for (const required of ["decided_by", "decided_at", "quote_kind", "quote_ref", "period"]) {
      expect(byName.get(required)?.notnull).toBe(1);
    }
  });

  it("creates the eight statement_notices columns in order with their nullability", () => {
    sqlite.exec(migrationSql("vendor-statements"));
    const table = columns("statement_notices");

    expect(table.map((column) => column.name)).toEqual(NOTICE_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("sent_at")?.notnull).toBe(0);
    expect(byName.get("claimed_at")?.notnull).toBe(1);
    expect(byName.get("vendor_org_id")?.notnull).toBe(0);
  });

  it("creates the three indexes, each naming its own table and column order", () => {
    sqlite.exec(migrationSql("vendor-statements"));

    const quote = indexRow("idx_statement_verdicts_quote");
    expect(quote?.tbl_name).toBe("statement_line_verdicts");
    expect(quote?.sql).toMatch(/UNIQUE INDEX idx_statement_verdicts_quote\s+ON statement_line_verdicts/i);
    expect(indexColumns("idx_statement_verdicts_quote")).toEqual(["quote_kind", "quote_ref"]);

    const vendor = indexRow("idx_statement_verdicts_vendor");
    expect(vendor?.tbl_name).toBe("statement_line_verdicts");
    expect(vendor?.sql).not.toMatch(/UNIQUE/i);
    expect(indexColumns("idx_statement_verdicts_vendor")).toEqual([
      "vendor_kind",
      "vendor_ref",
      "period",
    ]);

    const notices = indexRow("idx_statement_notices_vendor_period");
    expect(notices?.tbl_name).toBe("statement_notices");
    expect(notices?.sql).toMatch(/UNIQUE INDEX idx_statement_notices_vendor_period\s+ON statement_notices/i);
    expect(indexColumns("idx_statement_notices_vendor_period")).toEqual([
      "vendor_kind",
      "vendor_ref",
      "period",
    ]);
  });

  it("defaults fee_minor to 0 and accepts a NULL order_value_minor", () => {
    sqlite.exec(migrationSql("vendor-statements"));
    sqlite.exec(`
      INSERT INTO statement_line_verdicts
        (id, quote_kind, quote_ref, vendor_kind, vendor_ref, period, verdict, currency,
         decided_by, decided_at)
      VALUES
        ('v1', 'generic', 'q_1', 'org', 'org_1', '2026-11', 'confirmed', 'AUD', 'u_1',
         '2026-12-01T00:00:00Z');
    `);

    const row = rows(
      "SELECT fee_minor, order_value_minor FROM statement_line_verdicts WHERE id = 'v1'",
    )[0];
    expect(row?.fee_minor).toBe(0);
    expect(row?.order_value_minor).toBeNull();
  });

  it("leaves a pre-existing table unchanged", () => {
    sqlite.exec("CREATE TABLE sentinel (id TEXT PRIMARY KEY, label TEXT NOT NULL)");
    const before = columns("sentinel");

    sqlite.exec(migrationSql("vendor-statements"));

    expect(columns("sentinel")).toEqual(before);
  });
});
