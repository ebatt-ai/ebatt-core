/**
 * EBATT-889 Sprint 1 — migration 0124 adds `account_deletions` and
 * `account_deletion_r2_pending`, with one subject index and one unique pending index.
 * Real SQLite (Node 22 `node:sqlite`) via `scripts/lib/local-d1-sqlite.ts`.
 *
 * Proves: additive-only DDL, STRICT tables, column order/defaults, both indexes naming
 * their own table, and that no pre-existing table is touched. Does NOT prove production
 * state: the deploy gate applies 0124 remotely.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

const DELETION_COLUMNS = [
  "id",
  "subject_kind",
  "subject_id",
  "operator_user_id",
  "status",
  "refusal_codes",
  "token_hash",
  "token_expires_at",
  "preview_digest",
  "counts_json",
  "r2_counts_json",
  "override_open_order",
  "override_unspent_credits",
  "previewed_at",
  "executed_at",
  "completed_at",
  "created_at",
];

const PENDING_COLUMNS = [
  "id",
  "deletion_id",
  "bucket",
  "r2_key",
  "kind",
  "attempts",
  "last_error",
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

describe("EBATT-889 Sprint 1 — migration 0124 account deletions", () => {
  it("is the only account-deletions migration and adds no CHECK or destructive statement", () => {
    const files = readdirSync(dir).filter((file) => /^\d{4}_account-deletions\.sql$/.test(file));
    expect(files).toHaveLength(1);

    const ddl = migrationSql("account-deletions").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE account_deletions/);
    expect(ddl).toMatch(/CREATE TABLE account_deletion_r2_pending/);
    expect(ddl.match(/\)\s*STRICT\s*;/g) ?? []).toHaveLength(2);
  });

  it("creates both tables STRICT", () => {
    sqlite.exec(migrationSql("account-deletions"));
    for (const table of ["account_deletions", "account_deletion_r2_pending"]) {
      const tableSql = rows(
        `SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`,
      )[0]?.sql as string;
      expect(tableSql).toContain(") STRICT");
    }
  });

  it("creates the seventeen account_deletions columns in order with their nullability", () => {
    sqlite.exec(migrationSql("account-deletions"));
    const table = columns("account_deletions");

    expect(table.map((column) => column.name)).toEqual(DELETION_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    for (const nullable of [
      "refusal_codes",
      "token_hash",
      "token_expires_at",
      "preview_digest",
      "r2_counts_json",
      "executed_at",
      "completed_at",
    ]) {
      expect(byName.get(nullable)?.notnull).toBe(0);
    }
    for (const required of [
      "subject_kind",
      "subject_id",
      "operator_user_id",
      "status",
      "counts_json",
      "previewed_at",
    ]) {
      expect(byName.get(required)?.notnull).toBe(1);
    }
    for (const override of ["override_open_order", "override_unspent_credits"]) {
      expect(byName.get(override)?.type).toBe("INTEGER");
      expect(byName.get(override)?.notnull).toBe(1);
      expect(String(byName.get(override)?.dflt_value)).toBe("0");
    }
    expect(byName.get("created_at")?.notnull).toBe(1);
    expect(String(byName.get("created_at")?.dflt_value)).toBe("datetime('now')");
  });

  it("creates the eight account_deletion_r2_pending columns in order with their nullability", () => {
    sqlite.exec(migrationSql("account-deletions"));
    const table = columns("account_deletion_r2_pending");

    expect(table.map((column) => column.name)).toEqual(PENDING_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("attempts")?.type).toBe("INTEGER");
    expect(byName.get("attempts")?.notnull).toBe(1);
    expect(String(byName.get("attempts")?.dflt_value)).toBe("0");
    expect(byName.get("last_error")?.notnull).toBe(0);
    expect(byName.get("created_at")?.notnull).toBe(1);
    expect(String(byName.get("created_at")?.dflt_value)).toBe("datetime('now')");
  });

  it("creates both indexes, each naming its own table and column order", () => {
    sqlite.exec(migrationSql("account-deletions"));

    const subject = indexRow("idx_account_deletions_subject");
    expect(subject?.tbl_name).toBe("account_deletions");
    expect(subject?.sql).not.toMatch(/UNIQUE/i);
    expect(indexColumns("idx_account_deletions_subject")).toEqual(["subject_kind", "subject_id"]);

    const pending = indexRow("idx_account_deletion_r2_pending_key");
    expect(pending?.tbl_name).toBe("account_deletion_r2_pending");
    expect(pending?.sql).toMatch(
      /UNIQUE INDEX idx_account_deletion_r2_pending_key\s+ON account_deletion_r2_pending/i,
    );
    expect(indexColumns("idx_account_deletion_r2_pending_key")).toEqual([
      "deletion_id",
      "bucket",
      "r2_key",
    ]);
  });

  it("leaves a pre-existing table unchanged", () => {
    sqlite.exec("CREATE TABLE sentinel (id TEXT PRIMARY KEY, label TEXT NOT NULL)");
    const before = columns("sentinel");

    sqlite.exec(migrationSql("account-deletions"));

    expect(columns("sentinel")).toEqual(before);
  });
});
