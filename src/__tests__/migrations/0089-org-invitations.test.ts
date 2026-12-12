/**
 * EBATT-669 (MT-P1B-S1) Sprint 1: migration 0089 creates `org_invitations` with its two indexes and
 * adds the nullable `user_sessions.acting_org_id` (ADR-044; docs/multi-tenancy/03 §2).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * partial UNIQUE index, the foreign keys and the ALTER are engine behaviour, and only a real engine
 * shows them.
 *
 * Proves: the table, both indexes and the column exist; at most one `pending` row per
 * `(org_id, email)` while `revoked`/other-org rows coexist; the migration is additive (no
 * DROP/CHECK/_new); every role/access/status DEFAULT literal is in src/lib/orgs/types.ts; and the
 * ON DELETE CASCADE from `organisations` removes invitations.
 * Does NOT prove: production parity (spec §9 queries, run by the deployer) or Runtime Acceptance
 * (spec §8.A, not-yet-runnable in Sprint 1).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import {
  INVITATION_STATUSES,
  MEMBERSHIP_ROLES,
  PROJECT_ACCESS_LEVELS,
} from "@/lib/orgs/types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_org-invitations\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 2). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const ORG_KERERU = "org_kereru";
const ORG_VENDOR = "org_m_vendor";
const USER_OWNER = "u-owner";
const USER_ACCEPTED = "u-accepted";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);

/** Creates the FK-target stubs and the 0001 `user_sessions` shape (plus 0004's tenant_id), then applies 0089. */
function applyMigration(): void {
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL
    );
    CREATE TABLE organisations (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active'
    );
    CREATE TABLE user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      expires_at DATETIME NOT NULL,
      last_accessed DATETIME DEFAULT CURRENT_TIMESTAMP,
      user_agent TEXT,
      ip_address TEXT,
      is_active BOOLEAN DEFAULT TRUE,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt'
    );
  `);

  db.exec(`INSERT INTO users (id, email) VALUES (${lit(USER_OWNER)}, 'owner@kereru.example');`);
  db.exec(`INSERT INTO users (id, email) VALUES (${lit(USER_ACCEPTED)}, 'invitee@example.test');`);
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES (${lit(ORG_KERERU)}, 'kereru', 'business', 'Kereru Power');`);
  db.exec(`INSERT INTO organisations (id, slug, kind, name) VALUES (${lit(ORG_VENDOR)}, 'vendor', 'business', 'Vendor');`);

  db.exec(sql);
}

/** One org_invitations row; defaults keep the insert short where the column is not under test. */
function invite(id: string, orgId: string, email: string, status = "pending"): void {
  db.exec(
    `INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at) ` +
      `VALUES (${lit(id)}, ${lit(orgId)}, ${lit(email)}, 'member', 'own', ${lit(status)}, ${lit(USER_OWNER)}, ` +
      `'2030-01-01T00:00:00Z');`,
  );
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigration();
});

afterEach(() => {
  db.close();
});

describe("migration 0089: org_invitations and user_sessions.acting_org_id (EBATT-669)", () => {
  it("should exist exactly once with a four-digit prefix and the _org-invitations suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_org-invitations\.sql$/);
  });

  it("should be additive only: no DROP, no _new table, no CHECK", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    // No rebuild of the frozen tables: the only ALTER is the additive column.
    expect(flat).not.toMatch(/CREATE TABLE (tenants|users|organisations|user_sessions)\b/i);
  });

  it("should create the table, both indexes and the acting-org column", () => {
    const objects = rows(
      "SELECT name, type FROM sqlite_master WHERE name IN " +
        "('org_invitations', 'idx_org_invitations_pending', 'idx_org_invitations_email') ORDER BY name",
    );
    expect(objects).toEqual([
      { name: "idx_org_invitations_email", type: "index" },
      { name: "idx_org_invitations_pending", type: "index" },
      { name: "org_invitations", type: "table" },
    ]);

    const columns = rows("SELECT name FROM pragma_table_info('user_sessions')");
    expect(columns.map((c) => c.name)).toContain("acting_org_id");
    expect(columns).toHaveLength(10);
  });

  it("should reject a second pending invitation for one (org_id, email)", () => {
    invite("inv_1", ORG_KERERU, "invitee@example.test");

    expect(() => invite("inv_2", ORG_KERERU, "invitee@example.test")).toThrow(/UNIQUE/i);
    expect(count("SELECT COUNT(*) AS n FROM org_invitations")).toBe(1);
  });

  it("should allow a revoked row beside a pending one for the same (org_id, email)", () => {
    invite("inv_1", ORG_KERERU, "invitee@example.test", "revoked");
    invite("inv_2", ORG_KERERU, "invitee@example.test");

    expect(count("SELECT COUNT(*) AS n FROM org_invitations")).toBe(2);
  });

  it("should allow a pending invitation for the same email in two organisations", () => {
    invite("inv_1", ORG_KERERU, "invitee@example.test");
    invite("inv_2", ORG_VENDOR, "invitee@example.test");

    expect(count("SELECT COUNT(*) AS n FROM org_invitations")).toBe(2);
  });

  it("should store only role/access/status vocabularies declared in src/lib/orgs/types.ts", () => {
    const defaults = [...sql.matchAll(/^\s*(role|project_access|status)\s+TEXT\s+NOT NULL\s+DEFAULT\s+'([^']+)'/gm)];
    expect(defaults.map((m) => m[1]).sort()).toEqual(["project_access", "role", "status"]);

    const allowed: Record<string, readonly string[]> = {
      role: MEMBERSHIP_ROLES,
      project_access: PROJECT_ACCESS_LEVELS,
      status: INVITATION_STATUSES,
    };
    for (const [, column, value] of defaults) {
      expect(allowed[column], `${column} DEFAULT '${value}' is not in the TS vocabulary`).toContain(value);
    }

    invite("inv_1", ORG_KERERU, "invitee@example.test");
    const stored = rows("SELECT role, project_access, status FROM org_invitations")[0];
    expect(MEMBERSHIP_ROLES).toContain(stored.role as string);
    expect(PROJECT_ACCESS_LEVELS).toContain(stored.project_access as string);
    expect(INVITATION_STATUSES).toContain(stored.status as string);
  });

  it("should cascade invitations when their organisation is deleted and pass foreign_key_check", () => {
    invite("inv_1", ORG_KERERU, "invitee@example.test");
    db.exec(`INSERT INTO org_invitations (id, org_id, email, invited_by, accepted_by, expires_at) ` +
      `VALUES ('inv_2', ${lit(ORG_KERERU)}, 'other@example.test', ${lit(USER_OWNER)}, ${lit(USER_ACCEPTED)}, '2030-01-01T00:00:00Z');`);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);

    db.exec(`DELETE FROM organisations WHERE id = ${lit(ORG_KERERU)};`);

    expect(count("SELECT COUNT(*) AS n FROM org_invitations")).toBe(0);
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  it("should null invited_by/accepted_by when the inviting user is deleted, keeping the invitation", () => {
    db.exec(`INSERT INTO org_invitations (id, org_id, email, invited_by, accepted_by, expires_at) ` +
      `VALUES ('inv_1', ${lit(ORG_KERERU)}, 'invitee@example.test', ${lit(USER_OWNER)}, ${lit(USER_ACCEPTED)}, '2030-01-01T00:00:00Z');`);

    db.exec(`DELETE FROM users WHERE id = ${lit(USER_OWNER)};`);
    db.exec(`DELETE FROM users WHERE id = ${lit(USER_ACCEPTED)};`);

    expect(rows("SELECT invited_by, accepted_by FROM org_invitations")).toEqual([
      { invited_by: null, accepted_by: null },
    ]);
  });
});
