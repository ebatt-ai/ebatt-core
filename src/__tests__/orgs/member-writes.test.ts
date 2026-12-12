/**
 * EBATT-669 Sprint 5: the member write half, over real SQLite.
 *
 * Applies migration 0086 (organisations/memberships/grants) and then 0089 (org_invitations plus
 * `user_sessions.acting_org_id`) to stub tables, and writes through the in-test D1 adapter with
 * `bind/all/first/run/batch` copied from `invitations.test.ts` — a guarded UPDATE/DELETE and a
 * `db.batch` only show their real behaviour on a real engine (plan F5.1).
 *
 * Proves A1 (amendment 1): a sole owner may change their own project access but cannot demote or
 * remove themselves; one of two owners can step down and the second then cannot; an access-only
 * change leaves the role alone. Proves A2 (amendment 2): the actor guard is in the statement, so
 * an actor demoted between "authentication" and the write gets `forbidden` with the row unchanged;
 * an admin cannot change an owner or grant owner; only an owner may remove a `vendor_join` member;
 * a member of another org gets `forbidden`. A successful removal revokes that address's pending
 * invitation (case-insensitively) and only that one; a refused removal revokes nothing.
 * Does NOT prove: the routes (member-route.test.ts, invitation-revoke-route.test.ts), the
 * concurrent demotion race itself (only its sequential stand-in), or Runtime Acceptance
 * (probe legs RA-669n–r, w).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { changeMember, getMember, removeMember } from "@/lib/orgs/members";

type Row = Record<string, unknown>;
type Meta = Record<string, unknown>;

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");
const readMigration = (pattern: RegExp): string => {
  const files = readdirSync(dir).filter((f) => pattern.test(f));
  return files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
};
const sql0086 = readMigration(/^\d{4}_organisations-memberships\.sql$/);
const sql0089 = readMigration(/^\d{4}_org-invitations\.sql$/);

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

const ORG = "org_write_a";
const ORG_SOLO = "org_write_solo";
const ORG_B = "org_write_b";
const U_OWNER1 = "u-w-owner1";
const U_OWNER2 = "u-w-owner2";
const U_ADMIN = "u-w-admin";
const U_MEMBER = "u-w-member";
const U_VENDOR = "u-w-vendor";
const U_SOLO_OWNER = "u-w-solo-owner";
const U_OUTSIDER = "u-w-outsider";
/** Stored mixed-case: the removal's invitation revoke must compare lower-cased. */
const EMAIL_MEMBER = "Member@Example.Test";
const EMAIL_OTHER = "other-invitee@example.test";

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/** D1Database-shaped adapter (prepare → bind → all/first/run/batch), from invitations.test.ts. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    const isRead = /^\s*(SELECT|WITH)\b/i.test(query);
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => ({ results: widened.all(...args), success: true, meta: emptyMeta() }),
      first: async () => widened.all(...args)[0] ?? null,
      run: async () => {
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
      execute: () => {
        if (isRead) return { results: widened.all(...args), changes: 0 };
        const { changes } = widened.run(...args);
        return { results: [] as Row[], changes: Number(changes) };
      },
    };
    return statement;
  };
  const db = {
    prepare,
    batch: async (statements: Array<{ execute: () => { results: Row[]; changes: number } }>) =>
      statements.map((statement) => {
        const { results, changes } = statement.execute();
        return { results, success: true, meta: emptyMeta(changes) };
      }),
  };
  return db as unknown as D1Database;
}

function createFixtures(): void {
  db.exec(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');

    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified BOOLEAN DEFAULT FALSE,
      account_status TEXT DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user',
      first_name TEXT,
      last_name TEXT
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

  db.exec(sql0086);
  db.exec(sql0089);

  db.exec(`
    INSERT INTO organisations (id, slug, kind, name, status) VALUES
      (${lit(ORG)}, 'write-a', 'business', 'Write A', 'active'),
      (${lit(ORG_SOLO)}, 'write-solo', 'business', 'Write Solo', 'active'),
      (${lit(ORG_B)}, 'write-b', 'business', 'Write B', 'active');
    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES
      (${lit(U_OWNER1)}, 'owner1@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_OWNER2)}, 'owner2@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_ADMIN)}, 'admin@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_MEMBER)}, ${lit(EMAIL_MEMBER)}, 1, 'active', 'ebatt', 'user'),
      (${lit(U_VENDOR)}, 'vendor@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_SOLO_OWNER)}, 'solo@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_OUTSIDER)}, 'outsider@example.test', 1, 'active', 'ebatt', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      (${lit(U_OWNER1)}, ${lit(ORG)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_OWNER2)}, ${lit(ORG)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_ADMIN)}, ${lit(ORG)}, 'admin', 'team', 1, 'operator'),
      (${lit(U_MEMBER)}, ${lit(ORG)}, 'member', 'own', 0, 'invitation'),
      (${lit(U_VENDOR)}, ${lit(ORG)}, 'member', 'own', 0, 'vendor_join'),
      (${lit(U_SOLO_OWNER)}, ${lit(ORG_SOLO)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_OUTSIDER)}, ${lit(ORG_B)}, 'owner', 'all', 1, 'operator');
    INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at) VALUES
      ('inv_member', ${lit(ORG)}, 'member@example.test', 'member', 'own', 'pending',
       ${lit(U_OWNER1)}, datetime('now', '+14 days')),
      ('inv_other', ${lit(ORG)}, ${lit(EMAIL_OTHER)}, 'member', 'own', 'pending',
       ${lit(U_OWNER1)}, datetime('now', '+14 days'));
  `);
}

const query = (text: string, ...args: unknown[]): Row[] =>
  (db.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

const membership = (userId: string, orgId: string = ORG): Row | undefined =>
  query(`SELECT role, project_access, source FROM memberships WHERE user_id = ? AND org_id = ?`, userId, orgId)[0];

const invitationStatus = (id: string): unknown =>
  query(`SELECT status FROM org_invitations WHERE id = ?`, id)[0]?.status;

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createFixtures();
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

describe("changeMember last-owner rule (amendment A1)", () => {
  it("should let a sole owner change their own project access and keep the owner role", async () => {
    const result = await changeMember(d1, ORG_SOLO, U_SOLO_OWNER, U_SOLO_OWNER, { projectAccess: "team" });

    expect(result).toBe("ok");
    expect(membership(U_SOLO_OWNER, ORG_SOLO)).toMatchObject({ role: "owner", project_access: "team" });
  });

  it("should refuse to demote a sole owner and leave the row unchanged", async () => {
    const result = await changeMember(d1, ORG_SOLO, U_SOLO_OWNER, U_SOLO_OWNER, { role: "admin" });

    expect(result).toBe("last_owner");
    expect(membership(U_SOLO_OWNER, ORG_SOLO)).toMatchObject({ role: "owner", project_access: "all" });
  });

  it("should let one of two owners step down and then refuse the second (sequential stand-in)", async () => {
    expect(await changeMember(d1, ORG, U_OWNER1, U_OWNER1, { role: "admin" })).toBe("ok");
    expect(membership(U_OWNER1)?.role).toBe("admin");

    expect(await changeMember(d1, ORG, U_OWNER2, U_OWNER2, { role: "admin" })).toBe("last_owner");
    expect(membership(U_OWNER2)?.role).toBe("owner");
  });

  it("should change access only and leave the role untouched", async () => {
    expect(await changeMember(d1, ORG, U_MEMBER, U_OWNER1, { projectAccess: "team" })).toBe("ok");
    expect(membership(U_MEMBER)).toMatchObject({ role: "member", project_access: "team" });
  });

  it("should refuse to remove a sole owner and keep the row", async () => {
    expect(await removeMember(d1, ORG_SOLO, U_SOLO_OWNER, U_SOLO_OWNER)).toBe("last_owner");
    expect(membership(U_SOLO_OWNER, ORG_SOLO)?.role).toBe("owner");
  });

  it("should remove a member, revoke that address's pending invitation only, and drop the row", async () => {
    expect(await removeMember(d1, ORG, U_MEMBER, U_OWNER1)).toBe("ok");

    expect(membership(U_MEMBER)).toBeUndefined();
    expect(invitationStatus("inv_member")).toBe("revoked");
    expect(invitationStatus("inv_other")).toBe("pending");
  });

  it("should answer not_found for an unknown user and for a member of another org", async () => {
    expect(await removeMember(d1, ORG, "u-nobody", U_OWNER1)).toBe("not_found");
    expect(await removeMember(d1, ORG, U_OUTSIDER, U_OWNER1)).toBe("not_found");
  });
});

describe("changeMember/removeMember actor guards (amendment A2)", () => {
  it("should refuse a change by an actor demoted to member and leave the target unchanged", async () => {
    db.exec(`UPDATE memberships SET role = 'member' WHERE user_id = ${lit(U_ADMIN)} AND org_id = ${lit(ORG)};`);

    expect(await changeMember(d1, ORG, U_MEMBER, U_ADMIN, { role: "viewer" })).toBe("forbidden");
    expect(membership(U_MEMBER)?.role).toBe("member");
  });

  it("should refuse a removal by an actor demoted to member, keep the row and revoke nothing", async () => {
    db.exec(`UPDATE memberships SET role = 'member' WHERE user_id = ${lit(U_ADMIN)} AND org_id = ${lit(ORG)};`);

    expect(await removeMember(d1, ORG, U_MEMBER, U_ADMIN)).toBe("forbidden");
    expect(membership(U_MEMBER)).toBeDefined();
    expect(invitationStatus("inv_member")).toBe("pending");
  });

  it("should refuse an admin changing an owner", async () => {
    expect(await changeMember(d1, ORG, U_OWNER1, U_ADMIN, { role: "member" })).toBe("forbidden");
    expect(membership(U_OWNER1)?.role).toBe("owner");
  });

  it("should refuse an admin granting the owner role", async () => {
    expect(await changeMember(d1, ORG, U_MEMBER, U_ADMIN, { role: "owner" })).toBe("forbidden");
    expect(membership(U_MEMBER)?.role).toBe("member");
  });

  it("should refuse removing a vendor_join member and keep the row", async () => {
    expect(await removeMember(d1, ORG, U_VENDOR, U_OWNER1)).toBe("vendor_join");
    expect(membership(U_VENDOR)?.source).toBe("vendor_join");
  });

  it("should let an owner change a vendor_join member's access", async () => {
    expect(await changeMember(d1, ORG, U_VENDOR, U_OWNER1, { projectAccess: "team" })).toBe("ok");
    expect(membership(U_VENDOR)).toMatchObject({ role: "member", project_access: "team" });
  });

  it("should answer forbidden for an actor who is only a member of another org", async () => {
    expect(await changeMember(d1, ORG, U_MEMBER, U_OUTSIDER, { projectAccess: "team" })).toBe("forbidden");
    expect(await removeMember(d1, ORG, U_MEMBER, U_OUTSIDER)).toBe("forbidden");
    expect(membership(U_MEMBER)?.project_access).toBe("own");
  });
});

describe("getMember after a write (EBATT-669 Sprint 5)", () => {
  it("should read back the changed role and access", async () => {
    await changeMember(d1, ORG, U_MEMBER, U_OWNER1, { role: "viewer", projectAccess: "team" });

    expect(await getMember(d1, ORG, U_MEMBER)).toMatchObject({
      userId: U_MEMBER, role: "viewer", projectAccess: "team", source: "invitation",
    });
  });
});
