/**
 * EBATT-669 (MT-P1B-S1) Sprint 3: the invitation library's write and list half, over real SQLite.
 *
 * Applies migration 0086 (organisations/memberships/grants) and then 0089 (org_invitations plus
 * `user_sessions.acting_org_id`) to stub tables, and reads/writes through a small in-test D1
 * adapter with `bind/all/first/run/batch` — `INSERT … SELECT … WHERE <guard>` and the partial
 * unique index only show their real behaviour on a real engine (plan F3.1).
 *
 * Proves: create lower-cases the address and seeds a 14-day expiry; a re-invite revokes the old
 * row; an existing member's address is `already_member`; A2 keeps a non-manager out of both
 * writes (nothing inserted, an existing pending row not revoked) and refuses an admin granting
 * owner; revoke classifies ok / not_found / forbidden and leaves the row pending when refused;
 * list returns pending rows only with `expired` computed by SQLite.
 * Does NOT prove: acceptance, admission or the sign-in hook (invitation-accept.test.ts,
 * signin-orgs.test.ts) or Runtime Acceptance (probe legs RA-669g–i, u, v).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  INVITATION_TTL_DAYS, createInvitation, listPendingInvitations, revokeInvitation,
} from "@/lib/orgs/invitations";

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

const ORG = "org_inv_a";
const ORG_B = "org_inv_b";
const ORG_SUSPENDED = "org_inv_suspended";
const U_OWNER = "u-owner";
const U_ADMIN = "u-admin";
const U_MEMBER = "u-member";
const EMAIL_MEMBER = "Member@Example.Test";

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/**
 * D1Database-shaped adapter (prepare → bind → all/first/run/batch). `batch` runs statements in
 * order and reports real `meta.changes` for DML and `results` for SELECT, which the invitation
 * writes read back.
 */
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
      (${lit(ORG)}, 'inv-a', 'business', 'Invitation A', 'active'),
      (${lit(ORG_B)}, 'inv-b', 'business', 'Invitation B', 'active'),
      (${lit(ORG_SUSPENDED)}, 'inv-s', 'business', 'Invitation Suspended', 'suspended');
    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES
      (${lit(U_OWNER)}, 'owner@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_ADMIN)}, 'admin@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_MEMBER)}, ${lit(EMAIL_MEMBER)}, 1, 'active', 'ebatt', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      (${lit(U_OWNER)}, ${lit(ORG)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_OWNER)}, ${lit(ORG_B)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_ADMIN)}, ${lit(ORG)}, 'admin', 'team', 1, 'operator'),
      (${lit(U_MEMBER)}, ${lit(ORG)}, 'member', 'own', 0, 'invitation');
  `);
}

const query = (text: string, ...args: unknown[]): Row[] =>
  (db.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

const pendingRows = (orgId: string): Row[] =>
  query(`SELECT * FROM org_invitations WHERE org_id = ? AND status = 'pending' ORDER BY email`, orgId);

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

const invite = (overrides: Partial<{
  orgId: string; email: string; role: "owner" | "admin" | "member" | "viewer";
  projectAccess: "own" | "team" | "all"; invitedBy: string;
}> = {}) => createInvitation(d1, {
  orgId: ORG, email: "Invitee@Example.Test", role: "member", projectAccess: "own",
  invitedBy: U_OWNER, ...overrides,
});

describe("createInvitation (EBATT-669 Sprint 3)", () => {
  it("should create one pending row with a lower-cased address and a 14-day SQLite expiry", async () => {
    const result = await invite({ projectAccess: "team" });

    expect(result.kind).toBe("created");
    if (result.kind !== "created") return;
    expect(result.invitation).toMatchObject({
      email: "invitee@example.test", role: "member", projectAccess: "team", expired: false,
    });
    expect(result.invitation.id).toMatch(/^inv_/);

    const rows = pendingRows(ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      email: "invitee@example.test", role: "member", project_access: "team",
      invited_by: U_OWNER, status: "pending",
    });
    // SQLite's own clock, not JS: both values are `YYYY-MM-DD HH:MM:SS`.
    const expected = query(`SELECT datetime('now', ?) AS e`, `+${INVITATION_TTL_DAYS} days`)[0].e as string;
    expect(String(rows[0].expires_at).slice(0, 16)).toBe(expected.slice(0, 16));
    expect(INVITATION_TTL_DAYS).toBe(14);
  });

  it("should revoke the old pending row when the same address is invited again", async () => {
    const first = await invite();
    const second = await invite({ role: "admin", projectAccess: "all" });
    expect(first.kind).toBe("created");
    expect(second.kind).toBe("created");

    const rows = query(`SELECT id, status FROM org_invitations WHERE org_id = ? ORDER BY created_at, id`, ORG);
    expect(rows).toHaveLength(2);
    expect(rows.filter((row) => row.status === "pending")).toHaveLength(1);
    expect(rows.filter((row) => row.status === "revoked")).toHaveLength(1);
  });

  it("should answer already_member for an existing member's mixed-case address and write nothing", async () => {
    const result = await invite({ email: EMAIL_MEMBER.toUpperCase() });

    expect(result).toEqual({ kind: "already_member" });
    expect(query(`SELECT * FROM org_invitations`)).toHaveLength(0);
  });
});

describe("createInvitation actor guard (amendment A2)", () => {
  it("should refuse a member actor, insert nothing and not revoke the existing pending row", async () => {
    const seeded = await invite();
    expect(seeded.kind).toBe("created");

    const result = await invite({ invitedBy: U_MEMBER });

    expect(result).toEqual({ kind: "forbidden" });
    const rows = pendingRows(ORG);
    expect(rows).toHaveLength(1);
    expect(rows[0].invited_by).toBe(U_OWNER);
  });

  it("should refuse an admin granting the owner role", async () => {
    const result = await invite({ invitedBy: U_ADMIN, role: "owner" });

    expect(result).toEqual({ kind: "forbidden" });
    expect(query(`SELECT * FROM org_invitations`)).toHaveLength(0);
  });

  it("should allow an admin to invite a non-owner role", async () => {
    const result = await invite({ invitedBy: U_ADMIN, role: "member" });
    expect(result.kind).toBe("created");
  });
});

describe("revokeInvitation (EBATT-669 Sprint 3)", () => {
  const idOf = async (): Promise<string> => {
    const created = await invite();
    if (created.kind !== "created") throw new Error(`create failed: ${created.kind}`);
    return created.invitation.id;
  };

  it("should revoke a pending row by an admin, then answer not_found", async () => {
    const id = await idOf();

    expect(await revokeInvitation(d1, ORG, id, U_ADMIN)).toBe("ok");
    expect(query(`SELECT status FROM org_invitations WHERE id = ?`, id)[0].status).toBe("revoked");
    expect(await revokeInvitation(d1, ORG, id, U_ADMIN)).toBe("not_found");
  });

  it("should answer not_found for another org's id and leave that row pending", async () => {
    const id = await idOf();

    expect(await revokeInvitation(d1, ORG_B, id, U_OWNER)).toBe("not_found");
    expect(query(`SELECT status FROM org_invitations WHERE id = ?`, id)[0].status).toBe("pending");
  });

  it("should answer forbidden for a demoted actor and leave the row pending", async () => {
    const id = await idOf();
    db.exec(`UPDATE memberships SET role = 'member' WHERE user_id = ${lit(U_ADMIN)} AND org_id = ${lit(ORG)};`);

    expect(await revokeInvitation(d1, ORG, id, U_ADMIN)).toBe("forbidden");
    expect(query(`SELECT status FROM org_invitations WHERE id = ?`, id)[0].status).toBe("pending");
  });
});

describe("listPendingInvitations (EBATT-669 Sprint 3)", () => {
  it("should return pending rows only, with expired computed by SQLite", async () => {
    await invite({ email: "first@example.test" });
    await invite({ email: "second@example.test" });
    db.exec(`
      INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
        VALUES ('inv_backdated', ${lit(ORG)}, 'old@example.test', 'member', 'own', 'pending',
                ${lit(U_OWNER)}, datetime('now', '-1 day'));
      INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
        VALUES ('inv_accepted', ${lit(ORG)}, 'done@example.test', 'member', 'own', 'accepted',
                ${lit(U_OWNER)}, datetime('now', '+1 day'));
      INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
        VALUES ('inv_other', ${lit(ORG_B)}, 'other@example.test', 'member', 'own', 'pending',
                ${lit(U_OWNER)}, datetime('now', '+1 day'));
    `);

    const list = await listPendingInvitations(d1, ORG);

    expect(list.map((row) => row.email).sort()).toEqual(
      ["first@example.test", "old@example.test", "second@example.test"],
    );
    const old = list.find((row) => row.email === "old@example.test");
    expect(old?.expired).toBe(true);
    expect(list.filter((row) => row.email !== "old@example.test").every((row) => row.expired === false)).toBe(true);
    expect(await listPendingInvitations(d1, ORG_SUSPENDED)).toEqual([]);
  });
});
