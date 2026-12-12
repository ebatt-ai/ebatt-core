/**
 * EBATT-669 Sprint 4: the members read half, over real SQLite.
 *
 * Applies migration 0086 (organisations/memberships/grants) and then 0089 (org_invitations plus
 * `user_sessions.acting_org_id`) to stub tables, and reads through a small in-test D1 adapter with
 * `bind/all/first` — the joins and the ORDER BY only show their real behaviour on a real engine.
 *
 * Proves: listMembers returns only the org's rows, with the user's names, the stored role /
 * project access / source and `joinedAt`, ordered by created_at then email; unknown stored values
 * read as the least-privileged vocabulary value; getMember returns the view for a member and null
 * for a non-member and for a member of the other org.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { getMember, listMembers } from "@/lib/orgs/members";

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

const ORG_A = "org_mem_a";
const ORG_B = "org_mem_b";
const U_OWNER = "u-mem-owner";
const U_VIEWER = "u-mem-viewer";
const U_ADMIN = "u-mem-admin";
const U_OTHER = "u-mem-other";
const U_WEIRD = "u-mem-weird";

const emptyMeta = (): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: 0, last_row_id: 0, changes: 0,
});

/** D1Database-shaped adapter (prepare → bind → all/first). */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => ({ results: widened.all(...args), success: true, meta: emptyMeta() }),
      first: async () => widened.all(...args)[0] ?? null,
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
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
      (${lit(ORG_A)}, 'mem-a', 'business', 'Members A', 'active'),
      (${lit(ORG_B)}, 'mem-b', 'business', 'Members B', 'active');
    INSERT INTO users (id, email, first_name, last_name, email_verified, account_status, tenant_id, role) VALUES
      (${lit(U_OWNER)}, 'owner@example.test', 'Ada', 'Lovelace', 1, 'active', 'ebatt', 'user'),
      (${lit(U_VIEWER)}, 'alpha@example.test', 'Grace', NULL, 1, 'active', 'ebatt', 'user'),
      (${lit(U_ADMIN)}, 'zeta@example.test', NULL, 'Hopper', 1, 'active', 'ebatt', 'user'),
      (${lit(U_OTHER)}, 'other@example.test', 'Other', 'Org', 1, 'active', 'ebatt', 'user'),
      (${lit(U_WEIRD)}, 'weird@example.test', 'Odd', 'Row', 1, 'active', 'ebatt', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source, created_at) VALUES
      (${lit(U_OWNER)}, ${lit(ORG_A)}, 'owner', 'all', 1, 'operator', '2026-01-01 00:00:00'),
      (${lit(U_VIEWER)}, ${lit(ORG_A)}, 'member', 'own', 0, 'invitation', '2026-01-02 00:00:00'),
      (${lit(U_ADMIN)}, ${lit(ORG_A)}, 'admin', 'team', 1, 'signup', '2026-01-02 00:00:00'),
      (${lit(U_OTHER)}, ${lit(ORG_B)}, 'owner', 'all', 1, 'operator', '2026-02-01 00:00:00'),
      (${lit(U_WEIRD)}, ${lit(ORG_B)}, 'wizard', 'galaxy', 0, 'mystery', '2026-02-02 00:00:00');
  `);
}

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

describe("listMembers (EBATT-669 Sprint 4)", () => {
  it("should return only this org's members, ordered by created_at then email", async () => {
    const members = await listMembers(d1, ORG_A);

    expect(members.map((m) => m.userId)).toEqual([U_OWNER, U_VIEWER, U_ADMIN]);
    expect(members.some((m) => m.userId === U_OTHER)).toBe(false);
  });

  it("should map names, stored role, project access, source and joinedAt", async () => {
    const members = await listMembers(d1, ORG_A);
    const owner = members.find((m) => m.userId === U_OWNER);

    expect(owner).toEqual({
      userId: U_OWNER,
      email: "owner@example.test",
      firstName: "Ada",
      lastName: "Lovelace",
      role: "owner",
      projectAccess: "all",
      source: "operator",
      joinedAt: "2026-01-01 00:00:00",
    });
    const viewer = members.find((m) => m.userId === U_VIEWER);
    expect(viewer?.firstName).toBe("Grace");
    expect(viewer?.lastName).toBeNull();
  });

  it("should read unknown stored vocabulary values as the least-privileged values", async () => {
    const members = await listMembers(d1, ORG_B);
    const weird = members.find((m) => m.userId === U_WEIRD);

    expect(weird).toMatchObject({ role: "viewer", projectAccess: "own", source: "operator" });
  });
});

describe("getMember (EBATT-669 Sprint 4)", () => {
  it("should return the view for a member of this org", async () => {
    const member = await getMember(d1, ORG_A, U_ADMIN);

    expect(member).toMatchObject({
      userId: U_ADMIN, email: "zeta@example.test", firstName: null, lastName: "Hopper",
      role: "admin", projectAccess: "team", source: "signup", joinedAt: "2026-01-02 00:00:00",
    });
  });

  it("should return null for a non-member and for a member of the other org", async () => {
    expect(await getMember(d1, ORG_A, "u-nobody")).toBeNull();
    expect(await getMember(d1, ORG_A, U_OTHER)).toBeNull();
  });
});
