/**
 * EBATT-682 Sprint 4 (ADR-060): migration 0095 adds `tenant_domains` (every host a tenant answers
 * on) and backfills each tenant's primary from `tenants.domain`. EBATT-960 removed the second
 * site-owner tenant and its short alias; that row is operator data now, so the backfill is exactly
 * the two platform tenants.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON`. The `tenants` table is composed from the tenants parts of its own
 * migrations (0004's DDL + seeds, 0005, 0081's ALTERs): whole 0004 would fail on its
 * `ALTER TABLE users`, which needs tables this test does not build.
 *
 * Proves: the two backfilled rows, primary = tenants.domain, tenants untouched (snapshot, not
 * meta.changes), the one-primary index, the format CHECKs, the FK, additive-only SQL.
 * Does NOT prove: production state (the operator applies 0095 remotely) or the resolver (probe
 * mt-p1b-hostname, leg 2470).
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

const sql = migration("tenant-domains");
/** Comment-stripped SQL, for the "additive only" assertion (test 5). */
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
const tenantsSnapshot = (): Row[] => rows("SELECT * FROM tenants ORDER BY id");

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const statement of tenantsSetup) db.exec(statement);
  tenantsBefore = tenantsSnapshot();
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-682 Sprint 4 — migration 0095 tenant_domains", () => {
  it("1: backfills each tenant's primary from tenants.domain and adds no other host", () => {
    expect(rows("SELECT host, tenant_id, is_primary FROM tenant_domains ORDER BY host")).toEqual([
      { host: "ebatt.ai", tenant_id: "ebatt", is_primary: 1 },
      { host: "ebatt.ethospower.ai", tenant_id: "ethospower", is_primary: 1 },
    ]);
    const mismatched = rows(`
      SELECT d.host FROM tenant_domains d JOIN tenants t ON t.id = d.tenant_id
      WHERE d.is_primary = 1 AND d.host <> t.domain`);
    expect(mismatched).toEqual([]);
  });

  it("2: leaves every column of every tenants row unchanged", () => {
    expect(tenantsBefore).toHaveLength(2);
    expect(tenantsSnapshot()).toEqual(tenantsBefore);
  });

  it("3: rejects a second primary for a tenant and accepts a second alias", () => {
    expect(() =>
      db.exec("INSERT INTO tenant_domains (host, tenant_id, is_primary) VALUES ('ra682-primary.test', 'ebatt', 1)"),
    ).toThrow();
    expect(() =>
      db.exec("INSERT INTO tenant_domains (host, tenant_id, is_primary) VALUES ('ra682-alias.test', 'ebatt', 0)"),
    ).not.toThrow();
    expect(rows("SELECT host FROM tenant_domains WHERE tenant_id = 'ebatt' AND is_primary = 0 ORDER BY host")).toEqual([
      { host: "ra682-alias.test" },
    ]);
  });

  it.each([
    ["an uppercase host", "('RA682-UPPER.test', 'ebatt', 0)"],
    ["an empty host", "('', 'ebatt', 0)"],
    ["a duplicate host", "('ebatt.ai', 'ethospower', 0)"],
    ["is_primary = 2", "('ra682-two.test', 'ebatt', 2)"],
    ["an unknown tenant_id", "('ra682-orphan.test', 'ra682-no-such-tenant', 0)"],
  ])("4: rejects %s", (_label, values) => {
    expect(() => db.exec(`INSERT INTO tenant_domains (host, tenant_id, is_primary) VALUES ${values}`)).toThrow();
  });

  it("5: is additive only — no UPDATE, DELETE or DROP", () => {
    expect(flat).not.toMatch(/\b(UPDATE|DELETE|DROP)\b/i);
  });
});
