/**
 * EBATT-669 (MT-P1B-S1) Sprint 3: invitation acceptance and the admission predicate, over real
 * SQLite (migrations 0086 then 0089, the same stub shape as invitations.test.ts).
 *
 * Proves spec tests 2–3 plus amendment A3: a pending invitation inserts the membership from the
 * row (source `invitation`, the inviter as created_by, no cost visibility), marks the invitation
 * accepted and records accepted_by; expired, revoked and suspended-org invitations accept
 * nothing; an existing operator-set membership survives; an invitation whose inviter was demoted,
 * lost the owner role it would need, or was deleted stays pending and is logged once without the
 * address; and `hasPendingInvitation` admits exactly the rows acceptance would accept.
 * Does NOT prove: the sign-in hook wiring (signin-orgs.test.ts) or Runtime Acceptance.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { acceptInvitationsByEmail, hasPendingInvitation } from "@/lib/orgs/invitations";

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
const q = (v: string | null): string => (v === null ? "NULL" : lit(v));

const ORG = "org_acc_a";
const ORG_B = "org_acc_b";
const ORG_SUSPENDED = "org_acc_suspended";
const U_OWNER = "u-acc-owner";
const U_ADMIN = "u-acc-admin";
const U_MEMBER = "u-acc-member";
const U_INVITEE = "u-acc-invitee";
const INVITEE_EMAIL = "Invitee@Example.Test";
const ADDRESS = "invitee@example.test";

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/** D1Database-shaped adapter (prepare → bind → all/first/run/batch) over the SQLite handle. */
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
      (${lit(ORG)}, 'acc-a', 'business', 'Acceptance A', 'active'),
      (${lit(ORG_B)}, 'acc-b', 'business', 'Acceptance B', 'active'),
      (${lit(ORG_SUSPENDED)}, 'acc-s', 'business', 'Acceptance Suspended', 'suspended');
    INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES
      (${lit(U_OWNER)}, 'owner@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_ADMIN)}, 'admin@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_MEMBER)}, 'member@example.test', 1, 'active', 'ebatt', 'user'),
      (${lit(U_INVITEE)}, ${lit(INVITEE_EMAIL)}, 1, 'active', 'ebatt', 'user');
    INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source) VALUES
      (${lit(U_OWNER)}, ${lit(ORG)}, 'owner', 'all', 1, 'operator'),
      (${lit(U_ADMIN)}, ${lit(ORG)}, 'admin', 'team', 1, 'operator'),
      (${lit(U_MEMBER)}, ${lit(ORG)}, 'member', 'own', 0, 'invitation');
  `);
}

const query = (text: string, ...args: unknown[]): Row[] =>
  (db.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

const membership = (userId: string, orgId: string = ORG): Row | undefined =>
  query(`SELECT * FROM memberships WHERE user_id = ? AND org_id = ?`, userId, orgId)[0];

const invitationRow = (id: string): Row | undefined =>
  query(`SELECT * FROM org_invitations WHERE id = ?`, id)[0];

interface Seeded {
  id: string;
  orgId?: string;
  email?: string;
  role?: string;
  projectAccess?: string;
  status?: string;
  invitedBy?: string | null;
  expires?: string;
}

/** Inserts an invitation row; `expires` is a SQLite expression, never a JS ISO string (A4). */
function seedInvitation(seed: Seeded): void {
  db.exec(`
    INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
    VALUES (${lit(seed.id)}, ${lit(seed.orgId ?? ORG)}, ${lit(seed.email ?? ADDRESS)},
      ${lit(seed.role ?? "member")}, ${lit(seed.projectAccess ?? "own")},
      ${lit(seed.status ?? "pending")}, ${q(seed.invitedBy === undefined ? U_OWNER : seed.invitedBy)},
      ${seed.expires ?? "datetime('now', '+14 days')"});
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
  vi.restoreAllMocks();
  db.close();
});

describe("acceptInvitationsByEmail (EBATT-669 Sprint 3)", () => {
  it("should insert the membership from the row and mark the invitation accepted", async () => {
    seedInvitation({ id: "inv_ok", projectAccess: "team" });

    await acceptInvitationsByEmail(d1, U_INVITEE, "  Invitee@Example.Test ");

    expect(membership(U_INVITEE)).toMatchObject({
      org_id: ORG, role: "member", project_access: "team", can_see_cost: 0,
      source: "invitation", created_by: U_OWNER,
    });
    expect(invitationRow("inv_ok")).toMatchObject({ status: "accepted", accepted_by: U_INVITEE });
  });

  it("should accept nothing for an expired or a revoked invitation", async () => {
    seedInvitation({ id: "inv_expired", expires: "datetime('now', '-1 day')" });
    seedInvitation({ id: "inv_revoked", email: "second@example.test", status: "revoked" });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toBeUndefined();
    expect(invitationRow("inv_expired")?.status).toBe("pending");
    expect(invitationRow("inv_revoked")?.status).toBe("revoked");
  });

  it("should accept nothing for a suspended org and log nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    seedInvitation({ id: "inv_suspended", orgId: ORG_SUSPENDED });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE, ORG_SUSPENDED)).toBeUndefined();
    expect(invitationRow("inv_suspended")?.status).toBe("pending");
    expect(warn).not.toHaveBeenCalled();
  });

  it("should keep an existing operator-set membership and still mark the invitation accepted", async () => {
    db.exec(`
      INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES (${lit(U_INVITEE)}, ${lit(ORG)}, 'admin', 'all', 1, 'operator');
    `);
    seedInvitation({ id: "inv_existing" });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toMatchObject({ role: "admin", project_access: "all", source: "operator" });
    expect(invitationRow("inv_existing")?.status).toBe("accepted");
  });
});

describe("acceptance inviter re-check (amendment A3)", () => {
  it("should refuse when the inviter was demoted, log the id once, and leave the row pending", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    db.exec(`UPDATE memberships SET role = 'member' WHERE user_id = ${lit(U_OWNER)} AND org_id = ${lit(ORG)};`);
    seedInvitation({ id: "inv_demoted" });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toBeUndefined();
    expect(invitationRow("inv_demoted")?.status).toBe("pending");
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(JSON.parse(logged)).toMatchObject({
      event: "org_invitation_not_accepted",
      userId: U_INVITEE,
      reason: "inviter_not_entitled",
      invitationIds: ["inv_demoted"],
    });
    expect(logged).not.toContain("invitee@example.test");
  });

  it("should refuse an owner invitation from an admin inviter", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    seedInvitation({ id: "inv_admin_owner", role: "owner", invitedBy: U_ADMIN });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toBeUndefined();
    expect(invitationRow("inv_admin_owner")?.status).toBe("pending");
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("should accept an owner invitation from an owner inviter", async () => {
    seedInvitation({ id: "inv_owner_owner", role: "owner" });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toMatchObject({ role: "owner", source: "invitation" });
    expect(invitationRow("inv_owner_owner")?.status).toBe("accepted");
  });

  it("should refuse when the inviter has been deleted (invited_by NULL)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    seedInvitation({ id: "inv_orphan", invitedBy: null });

    await acceptInvitationsByEmail(d1, U_INVITEE, INVITEE_EMAIL);

    expect(membership(U_INVITEE)).toBeUndefined();
    expect(invitationRow("inv_orphan")?.status).toBe("pending");
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe("hasPendingInvitation (EBATT-669 Sprint 3)", () => {
  it("should admit an acceptable row matched case-insensitively", async () => {
    seedInvitation({ id: "inv_hit" });

    await expect(hasPendingInvitation(d1, U_INVITEE, ORG)).resolves.toBe(true);
  });

  it("should refuse expired, revoked, other-org and demoted-inviter rows", async () => {
    seedInvitation({ id: "inv_expired", expires: "datetime('now', '-1 day')" });
    seedInvitation({ id: "inv_revoked", email: "revoked@example.test", status: "revoked" });
    seedInvitation({ id: "inv_other", orgId: ORG_B });
    db.exec(`UPDATE memberships SET role = 'viewer' WHERE user_id = ${lit(U_ADMIN)} AND org_id = ${lit(ORG)};`);
    db.exec(`INSERT INTO users (id, email) VALUES ('u-acc-third', 'third@example.test');`);
    seedInvitation({ id: "inv_demoted", email: "third@example.test", invitedBy: U_ADMIN });

    await expect(hasPendingInvitation(d1, U_INVITEE, ORG)).resolves.toBe(false);
    await expect(hasPendingInvitation(d1, "u-acc-third", ORG)).resolves.toBe(false);
  });
});
