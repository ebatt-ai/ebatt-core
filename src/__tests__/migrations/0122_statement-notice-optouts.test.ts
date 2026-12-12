/**
 * EBATT-885 Sprint 1 — migration 0122 adds `statement_notice_optouts` with one unique
 * index on the vendor identity. Real SQLite (Node 22 `node:sqlite`) via
 * `scripts/lib/local-d1-sqlite.ts`.
 *
 * Proves: additive-only DDL, STRICT table, column order/default, the unique index names
 * its own table and is live, and no pre-existing table is touched. Does NOT prove
 * production state: the deploy gate applies 0122 remotely.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

const COLUMNS = [
  "id",
  "vendor_kind",
  "vendor_ref",
  "source_notice_id",
  "opted_out_at",
  "created_at",
];

let sqlite: SqliteDb;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const columns = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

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

describe("EBATT-885 Sprint 1 — migration 0122 statement notice opt-outs", () => {
  it("is the only statement-notice-optouts migration and adds no CHECK or destructive statement", () => {
    const files = readdirSync(dir).filter((file) => /^\d{4}_statement-notice-optouts\.sql$/.test(file));
    expect(files).toHaveLength(1);

    const ddl = migrationSql("statement-notice-optouts").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE statement_notice_optouts/);
    expect(ddl.match(/\)\s*STRICT\s*;/g) ?? []).toHaveLength(1);
  });

  it("creates one CREATE TABLE and one CREATE UNIQUE INDEX, touching no other table", () => {
    const ddl = migrationSql("statement-notice-optouts").replace(/--[^\n]*/g, "");
    expect(ddl.match(/CREATE TABLE/g) ?? []).toHaveLength(1);
    expect(ddl.match(/CREATE UNIQUE INDEX/g) ?? []).toHaveLength(1);
  });

  it("creates the six columns in order with their nullability and the created_at default", () => {
    sqlite.exec(migrationSql("statement-notice-optouts"));
    const table = columns("statement_notice_optouts");

    expect(table.map((column) => column.name)).toEqual(COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    for (const required of ["vendor_kind", "vendor_ref", "source_notice_id", "opted_out_at"]) {
      expect(byName.get(required)?.notnull).toBe(1);
    }
    expect(String(byName.get("created_at")?.dflt_value)).toMatch(/datetime\('now'\)/);
  });

  it("creates one unique index on (vendor_kind, vendor_ref) naming its own table", () => {
    sqlite.exec(migrationSql("statement-notice-optouts"));

    const index = indexRow("idx_statement_notice_optouts_vendor");
    expect(index?.tbl_name).toBe("statement_notice_optouts");
    expect(index?.sql).toMatch(/UNIQUE INDEX idx_statement_notice_optouts_vendor\s+ON statement_notice_optouts/i);
    expect(indexColumns("idx_statement_notice_optouts_vendor")).toEqual(["vendor_kind", "vendor_ref"]);
  });

  it("rejects a second opt-out for the same vendor identity (the index is live)", () => {
    sqlite.exec(migrationSql("statement-notice-optouts"));
    const insert = (id: string, noticeId: string): string => `
      INSERT INTO statement_notice_optouts (id, vendor_kind, vendor_ref, source_notice_id, opted_out_at)
      VALUES ('${id}', 'org', 'org_a', '${noticeId}', '2026-12-05T00:00:00Z');
    `;
    sqlite.exec(insert("sno_1", "sn_11111111-1111-4111-8111-111111111111"));

    expect(() => sqlite.exec(insert("sno_2", "sn_22222222-2222-4222-8222-222222222222"))).toThrow(
      /UNIQUE/,
    );
    expect(rows("SELECT COUNT(*) AS n FROM statement_notice_optouts")[0]?.n).toBe(1);
  });

  it("leaves a pre-existing table unchanged", () => {
    sqlite.exec("CREATE TABLE sentinel (id TEXT PRIMARY KEY, label TEXT NOT NULL)");
    const before = columns("sentinel");

    sqlite.exec(migrationSql("statement-notice-optouts"));

    expect(columns("sentinel")).toEqual(before);
  });
});
