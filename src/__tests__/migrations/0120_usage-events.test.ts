/**
 * EBATT-883 Sprint 2 — migration 0120 adds `usage_events` and its `(occurred_at, kind)` index.
 * Real SQLite (Node 22 `node:sqlite`). A sentinel table is created before the migration applies,
 * so "touches no existing table" is measured rather than assumed. Does NOT prove production state:
 * the deploy gate applies 0120 remotely.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const FILE = "0120_usage-events.sql";

const USAGE_EVENT_COLUMNS = [
  "id",
  "occurred_at",
  "kind",
  "tenant_id",
  "org_id",
  "user_id",
  "anon_id",
  "segment",
  "synthetic",
];

let sqlite: SqliteDb;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

const columns = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

beforeEach(() => {
  sqlite = openSqlite(":memory:");
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-883 Sprint 2 — migration 0120 usage events", () => {
  it("is the only usage-events migration and adds no CHECK or destructive statement", () => {
    expect(readdirSync(dir).filter((file) => file.startsWith("0120"))).toEqual([FILE]);
    expect(readdirSync(dir).filter((file) => /^\d{4}_usage-events\.sql$/.test(file))).toHaveLength(1);

    const ddl = migrationSql("usage-events").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl).toMatch(/CREATE TABLE usage_events/);
    expect(ddl).toMatch(/\)\s*STRICT\s*;/);
  });

  it("creates the nine columns in order with the documented defaults", () => {
    sqlite.exec(migrationSql("usage-events"));
    const table = columns("usage_events");

    expect(table.map((column) => column.name)).toEqual(USAGE_EVENT_COLUMNS);

    const byName = new Map(table.map((column) => [column.name, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(byName.get("occurred_at")?.notnull).toBe(1);
    expect(String(byName.get("occurred_at")?.dflt_value)).toContain("datetime");
    expect(byName.get("synthetic")?.type).toBe("INTEGER");
    expect(byName.get("synthetic")?.notnull).toBe(1);
    expect(byName.get("synthetic")?.dflt_value).toBe("0");
    for (const nullable of ["org_id", "user_id", "anon_id"]) {
      expect(byName.get(nullable)?.notnull).toBe(0);
    }
  });

  it("creates the non-unique (occurred_at, kind) index", () => {
    sqlite.exec(migrationSql("usage-events"));
    const index = rows("PRAGMA index_list(usage_events)").find(
      (row) => row.name === "idx_usage_events_occurred_kind",
    );

    expect(index?.unique).toBe(0);
    expect(rows("PRAGMA index_info(idx_usage_events_occurred_kind)").map((row) => row.name)).toEqual([
      "occurred_at",
      "kind",
    ]);
  });

  it("leaves a pre-existing table unchanged", () => {
    sqlite.exec("CREATE TABLE sentinel (id TEXT PRIMARY KEY, label TEXT NOT NULL)");
    const before = columns("sentinel");

    sqlite.exec(migrationSql("usage-events"));

    expect(columns("sentinel")).toEqual(before);
  });
});
