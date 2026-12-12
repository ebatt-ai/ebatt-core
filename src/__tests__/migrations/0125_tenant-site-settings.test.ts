/**
 * EBATT-892 Sprint 1: migration 0125 adds `tenants.site_settings`, one additive nullable TEXT
 * column with no default, no CHECK and no backfill (the 0081 house rule).
 *
 * Real SQLite (`openSqlite(":memory:")`) with the `tenants` table composed from its own
 * migrations: 0004's DDL + seeds, 0005's UPDATE and 0081's ALTERs, then 0125. EBATT-960 removed
 * 0082's tenant INSERT from the slice. Proves the column shape, that every seeded row is NULL,
 * and that the DDL is additive only. Does NOT prove production state (the operator applies 0125
 * remotely).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return read(files[0]);
};
const match = (source: string, pattern: RegExp, what: string): string[] => {
  const found = source.match(pattern);
  if (!found || found.length === 0) throw new Error(`${what} not found`);
  return [...found];
};

const sql = migration("tenant-site-settings");
/** Comment-stripped SQL, for the "additive only" assertions. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const m04 = read("0004_multi-tenancy.sql");
const tenantsSetup = [
  ...match(m04, /CREATE TABLE IF NOT EXISTS tenants \([\s\S]*?\n\);/, "0004 tenants DDL"),
  ...match(m04, /INSERT INTO tenants [\s\S]*?;/g, "0004 tenants seeds"),
  migration("ethospower-subdomain"),
  ...match(migration("tenant-branding"), /ALTER TABLE tenants ADD COLUMN[^;]+;/g, "0081 ALTERs"),
];

let db: SqliteDb;
let tenantsBefore: Row[];
const rows = (query: string): Row[] => db.prepare(query).all();

beforeEach(() => {
  db = openSqlite(":memory:");
  for (const statement of tenantsSetup) db.exec(statement);
  tenantsBefore = rows("SELECT * FROM tenants ORDER BY id");
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-892 — migration 0125 tenants.site_settings", () => {
  it("1: adds site_settings TEXT, nullable and defaultless", () => {
    const column = rows("PRAGMA table_info(tenants)").find((row) => row.name === "site_settings");
    expect(column).toBeDefined();
    expect(column?.type).toBe("TEXT");
    expect(column?.notnull).toBe(0);
    expect(column?.dflt_value).toBeNull();
  });

  it("2: every seeded tenant row has site_settings NULL", () => {
    expect(tenantsBefore).toHaveLength(2);
    expect(rows("SELECT id FROM tenants WHERE site_settings IS NOT NULL")).toEqual([]);
    expect(rows("SELECT id FROM tenants WHERE site_settings IS NULL ORDER BY id")).toEqual([
      { id: "ebatt" }, { id: "ethospower" },
    ]);
  });

  it("3: every pre-0125 column of every row is unchanged (only site_settings is new)", () => {
    const after = rows("SELECT * FROM tenants ORDER BY id");
    const withoutNew = after.map((row) => {
      const copy = { ...row };
      delete copy.site_settings;
      return copy;
    });
    expect(withoutNew).toEqual(tenantsBefore);
  });

  it("4: the SQL is additive only — one ALTER TABLE tenants ADD COLUMN, no CHECK/UPDATE/INSERT/DROP", () => {
    expect(flat).toBe("ALTER TABLE tenants ADD COLUMN site_settings TEXT;");
    expect((flat.match(/ALTER TABLE tenants ADD COLUMN/g) ?? [])).toHaveLength(1);
    for (const forbidden of ["CHECK", "UPDATE", "INSERT", "DROP"]) {
      expect(flat.toUpperCase()).not.toContain(forbidden);
    }
  });
});
