/**
 * EBATT-1000 Sprint 1 (SPEC §5 Sprint 1 cases 1–7): the search-analytics migration creates the
 * five counting tables, their columns and indexes, leaves the privacy columns out, seeds the
 * switch off, and is additive only. Two fixtures on real `node:sqlite`: the one migration on a
 * fresh `:memory:` handle (proves it is self-contained) and the full migrations directory in
 * code-unit order (proves 0138 applies after 0137 without editing 0137's test).
 *
 * The migration is located by its `_search-analytics.sql` suffix, never by number.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const MIGRATION_SUFFIX = /^\d{4}_search-analytics\.sql$/;

/** Code-unit comparison is locale-independent (`0033_…` before `0033a_…`). */
const files = readdirSync(dir)
  .filter((file) => file.endsWith(".sql"))
  .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

const migrationFile = files.find((file) => MIGRATION_SUFFIX.test(file));

const TABLE_NAMES = [
  "analytics_page_views",
  "analytics_events",
  "analytics_crawler_hits",
  "analytics_web_vitals",
  "analytics_meta",
] as const;

const PAGE_VIEW_COLUMNS = [
  "id",
  "host",
  "page_path",
  "channel",
  "source",
  "country_code",
  "city",
  "device_type",
  "view_day",
  "view_hour",
  "visitor_hash",
  "session_hash",
  "occurred_at",
] as const;

const INDEX_COLUMNS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["idx_analytics_page_views_host_occurred", ["host", "occurred_at"]],
  ["idx_analytics_page_views_visitor_occurred", ["visitor_hash", "occurred_at"]],
  ["idx_analytics_page_views_view_day", ["view_day"]],
  ["idx_analytics_events_host_occurred", ["host", "occurred_at"]],
  ["idx_analytics_crawler_hits_host_occurred", ["host", "occurred_at"]],
  ["idx_analytics_crawler_hits_bot_occurred", ["bot", "occurred_at"]],
  ["idx_analytics_web_vitals_host_occurred", ["host", "occurred_at"]],
];

function rows(db: SqliteDb, sql: string, ...args: unknown[]): Row[] {
  const statement = db.prepare(sql) as unknown as { all: (...values: unknown[]) => Row[] };
  return statement.all(...args).map((row) => ({ ...row }));
}

function scalar(db: SqliteDb, sql: string): unknown {
  const row = rows(db, sql)[0];
  return row ? Object.values(row)[0] : undefined;
}

function applyMigration(db: SqliteDb, file: string): void {
  const sql = readFileSync(join(dir, file), "utf-8");
  db.exec("BEGIN");
  try {
    db.exec(sql);
    db.exec("COMMIT");
  } catch (error) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // rollback failure is secondary to the migration error
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${file}: ${message}`);
  }
}

describe("search-analytics migration (EBATT-1000 Sprint 1)", () => {
  let single: SqliteDb;
  let full: SqliteDb;
  const applied: string[] = [];

  beforeAll(() => {
    single = openSqlite(":memory:");
    single.exec(migrationSql("search-analytics"));

    full = openSqlite(":memory:");
    full.exec("PRAGMA foreign_keys = ON");
    for (const file of files) {
      applyMigration(full, file);
      applied.push(file);
    }
  });

  afterAll(() => {
    single.close();
    full.close();
  });

  it("locates exactly one search-analytics migration by suffix", () => {
    expect(migrationFile).toBeDefined();
    expect(files.filter((file) => MIGRATION_SUFFIX.test(file))).toHaveLength(1);
  });

  it("creates exactly the five STRICT tables, each with a host column (case 1)", () => {
    const tables = rows(
      single,
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'analytics_%' ORDER BY name",
    );
    expect(tables.map((row) => row.name).sort()).toEqual([...TABLE_NAMES].sort());
    for (const table of tables) {
      expect(String(table.sql).trim().endsWith("STRICT")).toBe(true);
      const info = rows(single, `PRAGMA table_info(${String(table.name)})`);
      expect(info.map((row) => row.name)).toContain("host");
    }
  });

  it("keeps the page-view column set exact and no privacy column anywhere (case 2)", () => {
    const info = rows(single, "PRAGMA table_info(analytics_page_views)");
    expect(info.map((row) => row.name)).toEqual([...PAGE_VIEW_COLUMNS]);

    for (const table of TABLE_NAMES) {
      const columns = rows(single, `PRAGMA table_info(${table})`).map((row) => String(row.name));
      expect(columns.filter((name) => /^(ip|ip_address|address|user_agent|utm_)/i.test(name))).toEqual([]);
    }
  });

  it("creates the seven indexes with their columns and keys meta on (host, key) (case 3)", () => {
    const names = rows(
      single,
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_analytics_%' ORDER BY name",
    ).map((row) => String(row.name));
    expect(names.sort()).toEqual(INDEX_COLUMNS.map(([name]) => name).sort());

    for (const [name, expected] of INDEX_COLUMNS) {
      const columns = rows(single, `PRAGMA index_info(${name})`).map((row) => String(row.name));
      expect(columns).toEqual([...expected]);
    }

    const key = rows(single, "PRAGMA table_info(analytics_meta)")
      .filter((row) => Number(row.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((row) => String(row.name));
    expect(key).toEqual(["host", "key"]);
  });

  it("seeds exactly one off switch row (case 4)", () => {
    expect(rows(single, "SELECT host, key, value FROM analytics_meta")).toEqual([
      { host: "", key: "counting_enabled", value: "0" },
    ]);
    const updatedAt = Number(scalar(single, "SELECT updated_at FROM analytics_meta"));
    expect(Number.isInteger(updatedAt)).toBe(true);
    expect(updatedAt).toBeGreaterThan(0);
  });

  it("is additive only: no ALTER/DROP/UPDATE/DELETE and the only INSERT is analytics_meta (case 5)", () => {
    if (!migrationFile) throw new Error("no *_search-analytics.sql migration found");
    const source = readFileSync(join(dir, migrationFile), "utf-8");
    const withoutComments = source
      .split("\n")
      .map((line) => line.replace(/--.*$/, ""))
      .join("\n");

    expect(withoutComments).not.toMatch(/\bALTER\b/i);
    expect(withoutComments).not.toMatch(/\bDROP\b/i);
    expect(withoutComments).not.toMatch(/\bUPDATE\b/i);
    expect(withoutComments).not.toMatch(/\bDELETE\b/i);

    const inserts = [...withoutComments.matchAll(/INSERT INTO\s+(\w+)/gi)].map((match) => match[1]);
    expect(inserts).toEqual(["analytics_meta"]);
  });

  it("applies the full migrations directory in order, 0138 included (case 6)", () => {
    expect(applied).toEqual(files);
    expect(applied).toContain(migrationFile as string);
    expect(rows(full, "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'analytics_%'")).toHaveLength(
      TABLE_NAMES.length,
    );
    expect(rows(full, "SELECT host, key, value FROM analytics_meta")).toEqual([
      { host: "", key: "counting_enabled", value: "0" },
    ]);
  });
});
