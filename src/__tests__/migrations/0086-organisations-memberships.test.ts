/**
 * EBATT-651 (MT-P1A-S1) Sprint 1: migration 0086 creates `organisations`, `memberships` and
 * `capability_grants`, adds `tenants.owner_org_id` / `manufacturers.org_id`, and backfills them
 * from today's rules (ADR-044, ADR-045).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock, because
 * the backfill is SELECT … FROM users / manufacturers and only a real engine shows the row sets.
 *
 * Proves: the backfill blocks write the sets the migration's comments name, foreign keys hold, and
 * vocabulary values are limited to src/lib/orgs/types.ts consts. EBATT-960 removed the second
 * site-owner organisation, its grants and its staff backfill; those rows are operator data now, so
 * the migration leaves `capability_grants` empty and only the operator org owns a tenant.
 *
 * Stubs match A6: `manufacturers` is STRICT with an INTEGER primary key, and `users.tenant_id` is
 * TEXT NOT NULL. The migration is additive, so only the source columns it reads are declared.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import {
  CAPABILITIES,
  GRANT_STATUSES,
  MEMBERSHIP_ROLES,
  MEMBERSHIP_SOURCES,
  ORG_KINDS,
  ORG_STATUSES,
  PROJECT_ACCESS_LEVELS,
} from "@/lib/orgs/types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_organisations-memberships\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 2). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The platform users the backfill reads: two operator staff and one other platform tenant. */
const USERS = {
  superAdmin: { id: "u-super", email: "super@ebatt.ai", verified: 1, status: "active", tenant: "ebatt", role: "super_admin" },
  admin: { id: "u-admin", email: "admin@ebatt.ai", verified: 1, status: "active", tenant: "ebatt", role: "admin" },
  ethoAdmin: { id: "u-etho-admin", email: "etho-admin@example.com", verified: 1, status: "active", tenant: "ethospower", role: "admin" },
} as const;

const USER_LIST = Object.values(USERS);

/** Three manufacturers with profiles active, pending and suspended (spec §5 Sprint 1). */
const VENDORS = [
  { name: "Acme Cells", country: "NZ", profile: "active" },
  { name: "Pending Ltd", country: "AU", profile: "pending" },
  { name: "Suspended Co", country: "US", profile: "suspended" },
] as const;

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Creates the A6 stub tables and seeds the fixtures, then applies 0086. */
function applyMigration(): void {
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('ethospower', 'ethosPower');

    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user'
    );

    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT
    ) STRICT;

    CREATE TABLE manufacturer_profiles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      manufacturer_id INTEGER NOT NULL UNIQUE REFERENCES manufacturers(id),
      profile_status TEXT NOT NULL DEFAULT 'pending'
    ) STRICT;
  `);

  for (const u of USER_LIST) {
    db.exec(
      `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES (` +
        `${lit(u.id)}, ${lit(u.email)}, ${u.verified}, ${lit(u.status)}, ${lit(u.tenant)}, ${lit(u.role)});`,
    );
  }
  for (const v of VENDORS) {
    db.exec(`INSERT INTO manufacturers (name, country) VALUES (${lit(v.name)}, ${lit(v.country)});`);
  }
  for (const v of VENDORS) {
    db.exec(
      `INSERT INTO manufacturer_profiles (manufacturer_id, profile_status) ` +
        `SELECT id, ${lit(v.profile)} FROM manufacturers WHERE name = ${lit(v.name)};`,
    );
  }

  db.exec(sql);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigration();
});

afterEach(() => {
  db.close();
});

describe("migration 0086: organisations, memberships, capability grants (EBATT-651)", () => {
  it("should exist exactly once with a four-digit prefix and the _organisations-memberships suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_organisations-memberships\.sql$/);
  });

  it("should be additive only: no DROP, no _new table, no CHECK, no rebuild of source tables", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat).not.toMatch(/CREATE TABLE (tenants|users|manufacturers)\b/i);
  });

  it("should create one personal org and one owner membership per user", () => {
    const users = count("SELECT COUNT(*) AS n FROM users");
    expect(count("SELECT COUNT(*) AS n FROM organisations WHERE kind = 'personal'")).toBe(users);
    expect(
      count("SELECT COUNT(*) AS n FROM memberships WHERE role = 'owner' AND source = 'backfill' AND org_id LIKE 'org_u_%'"),
    ).toBe(users);
    const personal = rows("SELECT id, personal_user_id FROM organisations WHERE kind = 'personal'");
    expect(personal.map((r) => [r.id, r.personal_user_id]).sort()).toEqual(
      USER_LIST.map((u) => [`org_u_${u.id}`, u.id]).sort(),
    );
  });

  it("should make org_ebatt members exactly the ebatt-home admin and super_admin", () => {
    const members = rows(
      "SELECT user_id, role FROM memberships WHERE org_id = 'org_ebatt' ORDER BY user_id",
    );
    expect(members).toEqual([
      { user_id: USERS.admin.id, role: "admin" },
      { user_id: USERS.superAdmin.id, role: "owner" },
    ]);
    expect(count(`SELECT COUNT(*) AS n FROM memberships WHERE org_id = 'org_ebatt' AND user_id = ${lit(USERS.ethoAdmin.id)}`)).toBe(0);
  });

  it("should seed only the operator organisation and leave capability_grants empty", () => {
    expect(rows("SELECT id, slug, kind, name FROM organisations WHERE kind <> 'personal' AND id NOT LIKE 'org_m_%'")).toEqual([
      { id: "org_ebatt", slug: "ebatt", kind: "operator", name: "eBatt.ai" },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM capability_grants")).toBe(0);
    expect(count("SELECT COUNT(*) AS n FROM memberships WHERE org_id NOT LIKE 'org_u_%' AND org_id <> 'org_ebatt'")).toBe(0);
  });

  it("should set owner_org_id on ebatt and leave ethospower NULL", () => {
    const owners = rows("SELECT id, owner_org_id FROM tenants ORDER BY id");
    expect(owners).toEqual([
      { id: "ebatt", owner_org_id: "org_ebatt" },
      { id: "ethospower", owner_org_id: null },
    ]);
  });

  it("should create one org per active-profile manufacturer and link manufacturers.org_id", () => {
    expect(count("SELECT COUNT(*) AS n FROM organisations WHERE kind = 'business' AND id LIKE 'org_m_%'")).toBe(1);
    expect(
      count("SELECT COUNT(*) AS n FROM organisations WHERE id LIKE 'org_m_%'"),
    ).toBe(count("SELECT COUNT(*) AS n FROM manufacturer_profiles WHERE profile_status = 'active'"));

    const org = rows("SELECT id, name, country FROM organisations WHERE id LIKE 'org_m_%'");
    expect(org).toEqual([{ id: "org_m_1", name: "Acme Cells", country: "NZ" }]);

    const linked = rows("SELECT name, org_id, typeof(org_id) AS t FROM manufacturers ORDER BY name");
    expect(linked).toEqual([
      { name: "Acme Cells", org_id: "org_m_1", t: "text" },
      { name: "Pending Ltd", org_id: null, t: "null" },
      { name: "Suspended Co", org_id: null, t: "null" },
    ]);
    expect(count("SELECT COUNT(*) AS n FROM manufacturers WHERE org_id IS NOT NULL")).toBe(1);
  });

  it("should pass PRAGMA foreign_key_check and cascade a deleted user's memberships and personal org", () => {
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

    const doomed = USERS.superAdmin.id;
    db.exec(`DELETE FROM users WHERE id = ${lit(doomed)};`);
    expect(count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${lit(doomed)}`)).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id = ${lit(doomed)}`)).toBe(0);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("should store only vocabulary values declared in src/lib/orgs/types.ts", () => {
    const check = (query: string, allowed: readonly string[]): void => {
      for (const row of rows(query)) {
        expect(allowed).toContain(row.v);
      }
    };
    check("SELECT DISTINCT kind AS v FROM organisations", ORG_KINDS);
    check("SELECT DISTINCT status AS v FROM organisations", ORG_STATUSES);
    check("SELECT DISTINCT role AS v FROM memberships", MEMBERSHIP_ROLES);
    check("SELECT DISTINCT project_access AS v FROM memberships", PROJECT_ACCESS_LEVELS);
    check("SELECT DISTINCT source AS v FROM memberships", MEMBERSHIP_SOURCES);
    check("SELECT DISTINCT capability AS v FROM capability_grants", CAPABILITIES);
    check("SELECT DISTINCT status AS v FROM capability_grants", GRANT_STATUSES);
  });

  it("should lose a user's memberships when the users row is REPLACEd (FK cascade, A3 hazard)", () => {
    const victim = USERS.admin;
    db.exec(
      `INSERT OR REPLACE INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES (` +
        `${lit(victim.id)}, ${lit(victim.email)}, ${victim.verified}, ${lit(victim.status)}, ${lit(victim.tenant)}, ${lit(victim.role)});`,
    );
    // REPLACE deletes then re-inserts the users row, so ON DELETE CASCADE erases both. No
    // production path REPLACEs users (src/lib/auth/user.ts:84 is a plain INSERT); Sprint 3's RA
    // seeds order their membership insert after any users REPLACE. Documented here, by design.
    expect(count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${lit(victim.id)}`)).toBe(0);
    expect(count(`SELECT COUNT(*) AS n FROM organisations WHERE personal_user_id = ${lit(victim.id)}`)).toBe(0);
  });
});
