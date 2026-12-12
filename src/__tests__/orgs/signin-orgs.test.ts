/**
 * EBATT-656 (MT-P1A-S1B) Sprint 3: the sign-in org write half over real SQLite.
 *
 * Applies migration 0086 (Sprint 1) to the stub tables and writes through a small in-test D1
 * adapter, because `INSERT OR IGNORE` plus a foreign-key naming a batch sibling only shows its
 * real behaviour on a real engine. The adapter adds `run`/`batch` to the read-only shape the
 * EBATT-651 tests use.
 *
 * Proves: the personal org + owner/signup membership (idempotent, existing rows untouched), the
 * vendor join (case-insensitive, verified AND active, org_id present, existing operator role kept),
 * `ensureSignInOrgs` propagating while `runSignInOrgHooks` logs and continues, and one `db.batch`.
 * Does NOT prove the auth call sites (that is `src/__tests__/auth/user-signin-orgs.test.ts`) or
 * Runtime Acceptance (probe legs RA-656h–i).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  ensurePersonalOrg,
  ensureSignInOrgs,
  joinVendorOrgByEmail,
  runSignInOrgHooks,
} from "@/lib/orgs/queries";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_organisations-memberships\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
const invitationFiles = readdirSync(dir).filter((f) => /^\d{4}_org-invitations\.sql$/.test(f));
const sqlInvitations = invitationFiles.length === 1 ? readFileSync(join(dir, invitationFiles[0]), "utf-8") : "";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const personalOrgId = (userId: string): string => `org_u_${userId}`;

const U_NEW = "u-new";
const U_EXISTING = "u-existing";
const U_VENDOR = "u-vendor";
const U_UNVERIFIED = "u-unverified";
const U_SUSPENDED = "u-suspended";
const U_NULL_ORG = "u-null-org";
const U_DIFF_EMAIL = "u-diff-email";
const U_OPERATOR = "u-operator";

interface ProgressStatement {
  bind(...values: unknown[]): ProgressStatement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/**
 * A D1Database-shaped adapter over the local SQLite handle (prepare → bind → all/first/run/batch).
 * `batch` executes the statements in array order with their bound arguments, like D1, and counts
 * its calls so a test can assert the single-batch requirement.
 */
function adapter(handle: SqliteDb): { db: D1Database; batchCalls: () => number } {
  let batches = 0;
  const prepare = (query: string): ProgressStatement => {
    const stmt = handle.prepare(query) as unknown as { all: (...args: unknown[]) => Row[] };
    let args: unknown[] = [];
    const statement: ProgressStatement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return statement;
      },
      all: async () => ({ results: stmt.all(...args), success: true, meta: {} }),
      first: async () => stmt.all(...args)[0] ?? null,
      run: async () => {
        stmt.all(...args);
        return { results: [], success: true, meta: {} };
      },
      execute: () => stmt.all(...args),
    };
    return statement;
  };
  const db = {
    prepare,
    batch: async (statements: ProgressStatement[]): Promise<Result[]> => {
      batches += 1;
      return statements.map((statement) => {
        statement.execute();
        return { results: [], success: true, meta: {} };
      });
    },
  };
  return { db: db as unknown as D1Database, batchCalls: () => batches };
}

/** The 0086-owning tables the migration itself needs; users rows are added after it runs. */
function createStubs(handle: SqliteDb): void {
  handle.exec(`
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
  `);
  handle.exec(sql);
}

/** `0089` needs a `user_sessions` table for its ALTER; its FK targets already exist. */
function applyInvitations(handle: SqliteDb): void {
  handle.exec(`
    CREATE TABLE user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      expires_at TEXT
    );
  `);
  handle.exec(sqlInvitations);
}

function insertUsers(handle: SqliteDb): void {
  const users: ReadonlyArray<[string, string]> = [
    [U_NEW, "new@example.test"],
    [U_EXISTING, "existing@example.test"],
    [U_VENDOR, "sales@vendora.test"],
    [U_UNVERIFIED, "unverified@vendor.test"],
    [U_SUSPENDED, "suspended@vendor.test"],
    [U_NULL_ORG, "nullorg@vendor.test"],
    [U_DIFF_EMAIL, "me@else.test"],
    [U_OPERATOR, "operator@vendor.test"],
  ];
  handle.exec(
    `INSERT INTO users (id, email, email_verified, account_status, tenant_id, role) VALUES ` +
      users
        .map(([id, email]) => `(${lit(id)}, ${lit(email)}, 1, 'active', 'ebatt', 'user')`)
        .join(", ") +
      ";",
  );
}

function insertVendorChain(handle: SqliteDb): void {
  handle.exec(`
    INSERT INTO manufacturers (id, name, country) VALUES
      (1, 'Vendor A', 'NZ'), (2, 'Vendor Unverified', 'NZ'), (3, 'Vendor Suspended', 'NZ'),
      (4, 'Vendor Null Org', 'NZ'), (5, 'Vendor Operator', 'NZ');
    INSERT INTO organisations (id, slug, kind, name) VALUES
      ('org_m_1', 'm-1', 'business', 'Vendor A'),
      ('org_m_2', 'm-2', 'business', 'Vendor Unverified'),
      ('org_m_3', 'm-3', 'business', 'Vendor Suspended'),
      ('org_m_5', 'm-5', 'business', 'Vendor Operator');
    UPDATE manufacturers SET org_id = 'org_m_1' WHERE id = 1;
    UPDATE manufacturers SET org_id = 'org_m_2' WHERE id = 2;
    UPDATE manufacturers SET org_id = 'org_m_3' WHERE id = 3;
    UPDATE manufacturers SET org_id = 'org_m_5' WHERE id = 5;
    INSERT INTO manufacturer_users (id, manufacturer_id, email, email_verified, account_status) VALUES
      ('mu-1', 1, 'Sales@VendorA.test', 1, 'active'),
      ('mu-2', 2, 'unverified@vendor.test', 0, 'active'),
      ('mu-3', 3, 'suspended@vendor.test', 1, 'suspended'),
      ('mu-4', 4, 'nullorg@vendor.test', 1, 'active'),
      ('mu-5', 5, 'operator@vendor.test', 1, 'active'),
      ('mu-6', 1, 'different@vendor.test', 1, 'active');
  `);
}

/** The main fixture: 0086 + 0089 applied, users created after them, the vendor chain, STRICT portal rows. */
function createFixture(handle: SqliteDb): void {
  createStubs(handle);
  applyInvitations(handle);
  handle.exec(`
    CREATE TABLE manufacturer_users (
      id TEXT PRIMARY KEY,
      manufacturer_id INTEGER NOT NULL REFERENCES manufacturers(id),
      email TEXT NOT NULL UNIQUE,
      email_verified INTEGER NOT NULL DEFAULT 0,
      account_status TEXT NOT NULL DEFAULT 'active',
      role TEXT NOT NULL DEFAULT 'sales_rep'
    ) STRICT;
  `);
  insertUsers(handle);
  insertVendorChain(handle);
}

/**
 * Amendment A5's failure case: a database shaped like 0086's personal-org tables but without
 * `manufacturer_users`, so the vendor join throws after the personal batch committed.
 */
function createTablelessFixture(handle: SqliteDb, userId: string): void {
  handle.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL);
    CREATE TABLE organisations (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      personal_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE memberships (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      project_access TEXT NOT NULL DEFAULT 'own',
      can_see_cost INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      PRIMARY KEY (user_id, org_id)
    );
    INSERT INTO users (id, email) VALUES (${lit(userId)}, 'no-vendor@example.test');
  `);
}

/** `scripts/lib/local-d1-sqlite.ts` types `all()` with no parameters; the real handle takes them. */
const query = (handle: SqliteDb, text: string, ...args: unknown[]): Row[] =>
  (handle.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

const orgRows = (handle: SqliteDb, userId: string): Row[] =>
  query(handle, `SELECT * FROM organisations WHERE personal_user_id = ?`, userId);

const membershipRows = (handle: SqliteDb, userId: string, orgId: string): Row[] =>
  query(handle, `SELECT * FROM memberships WHERE user_id = ? AND org_id = ?`, userId, orgId);

let db: SqliteDb;
let batchCalls: () => number;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createFixture(db);
  ({ db: d1, batchCalls } = adapter(db));
});

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("ensurePersonalOrg (EBATT-656 Sprint 3)", () => {
  it("should create the personal org and its owner/signup membership once", async () => {
    await ensurePersonalOrg(d1, U_NEW);

    const orgs = orgRows(db, U_NEW);
    expect(orgs).toHaveLength(1);
    expect(orgs[0]).toMatchObject({
      id: personalOrgId(U_NEW),
      slug: `u-${U_NEW}`,
      kind: "personal",
      name: "Personal workspace",
      personal_user_id: U_NEW,
    });

    const members = membershipRows(db, U_NEW, personalOrgId(U_NEW));
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      role: "owner",
      project_access: "all",
      can_see_cost: 1,
      source: "signup",
    });

    await ensurePersonalOrg(d1, U_NEW);
    expect(orgRows(db, U_NEW)).toHaveLength(1);
    expect(membershipRows(db, U_NEW, personalOrgId(U_NEW))).toHaveLength(1);
  });

  it("should leave a pre-existing personal org and a viewer membership alone", async () => {
    db.exec(`
      INSERT INTO organisations (id, slug, kind, name, personal_user_id)
        VALUES (${lit(personalOrgId(U_EXISTING))}, ${lit(`u-${U_EXISTING}`)}, 'personal',
                'Personal workspace', ${lit(U_EXISTING)});
      INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES (${lit(U_EXISTING)}, ${lit(personalOrgId(U_EXISTING))}, 'viewer', 'own', 0, 'backfill');
    `);

    await ensurePersonalOrg(d1, U_EXISTING);

    expect(orgRows(db, U_EXISTING)).toHaveLength(1);
    const members = membershipRows(db, U_EXISTING, personalOrgId(U_EXISTING));
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ role: "viewer", source: "backfill" });
  });

  it("should issue its two statements in one db.batch", async () => {
    await ensurePersonalOrg(d1, U_NEW);

    expect(batchCalls()).toBe(1);
  });
});

describe("joinVendorOrgByEmail (EBATT-656 Sprint 3)", () => {
  it("should join the org of a verified, active portal row with the same email, case-insensitively", async () => {
    await joinVendorOrgByEmail(d1, U_VENDOR, "sales@vendora.test");

    const members = membershipRows(db, U_VENDOR, "org_m_1");
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      role: "member",
      project_access: "own",
      can_see_cost: 0,
      source: "vendor_join",
    });
  });

  it("should join nothing for an unverified, suspended, NULL-org or different-email row", async () => {
    await joinVendorOrgByEmail(d1, U_UNVERIFIED, "unverified@vendor.test");
    await joinVendorOrgByEmail(d1, U_SUSPENDED, "suspended@vendor.test");
    await joinVendorOrgByEmail(d1, U_NULL_ORG, "nullorg@vendor.test");
    await joinVendorOrgByEmail(d1, U_DIFF_EMAIL, "me@else.test");

    const rows = query(
      db,
      `SELECT user_id, org_id FROM memberships WHERE user_id IN (?, ?, ?, ?)`,
      U_UNVERIFIED, U_SUSPENDED, U_NULL_ORG, U_DIFF_EMAIL,
    );
    expect(rows).toEqual([]);
  });

  it("should leave an operator-set admin membership in the vendor org untouched", async () => {
    db.exec(`
      INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES (${lit(U_OPERATOR)}, 'org_m_5', 'admin', 'all', 1, 'operator');
    `);

    await joinVendorOrgByEmail(d1, U_OPERATOR, "operator@vendor.test");

    const members = membershipRows(db, U_OPERATOR, "org_m_5");
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ role: "admin", source: "operator", can_see_cost: 1 });
  });
});

describe("ensureSignInOrgs and runSignInOrgHooks (EBATT-656 Sprint 3)", () => {
  it("should propagate the vendor join's error after the personal org batch committed", async () => {
    const tableless = openSqlite(":memory:");
    tableless.exec("PRAGMA foreign_keys = ON");
    createTablelessFixture(tableless, U_NEW);
    const { db: tablelessD1 } = adapter(tableless);
    try {
      await expect(ensureSignInOrgs(tablelessD1, U_NEW, "no-vendor@example.test")).rejects.toThrow();
      expect(orgRows(tableless, U_NEW)).toHaveLength(1);
    } finally {
      tableless.close();
    }
  });

  it("should log sign_in_orgs_failed once and continue when the vendor join fails", async () => {
    const tableless = openSqlite(":memory:");
    tableless.exec("PRAGMA foreign_keys = ON");
    createTablelessFixture(tableless, U_NEW);
    const { db: tablelessD1 } = adapter(tableless);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      await expect(runSignInOrgHooks(tablelessD1, U_NEW, "no-vendor@example.test")).resolves.toBeUndefined();

      expect(orgRows(tableless, U_NEW)).toHaveLength(1);
      expect(errorSpy).toHaveBeenCalledTimes(1);
      const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
      expect(logged).toMatchObject({ event: "sign_in_orgs_failed", userId: U_NEW });
      expect(typeof logged.error).toBe("string");
    } finally {
      tableless.close();
    }
  });

  it("should run personal org, vendor join, then invitation acceptance (EBATT-669 Sprint 3)", async () => {
    const invitationOrg = "org_inv_accept";
    db.exec(`
      INSERT INTO organisations (id, slug, kind, name)
        VALUES (${lit(invitationOrg)}, 'inv-accept', 'business', 'Invited Org');
      INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES (${lit(U_EXISTING)}, ${lit(invitationOrg)}, 'owner', 'all', 1, 'operator');
      INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
        VALUES ('inv_signin', ${lit(invitationOrg)}, 'sales@vendora.test', 'member', 'team', 'pending',
                ${lit(U_EXISTING)}, datetime('now', '+14 days'));
    `);

    await ensureSignInOrgs(d1, U_VENDOR, "sales@vendora.test");

    expect(orgRows(db, U_VENDOR)).toHaveLength(1);
    expect(membershipRows(db, U_VENDOR, "org_m_1")).toHaveLength(1);
    const invited = membershipRows(db, U_VENDOR, invitationOrg);
    expect(invited).toHaveLength(1);
    expect(invited[0]).toMatchObject({
      role: "member", project_access: "team", source: "invitation", created_by: U_EXISTING,
    });
    expect(query(db, `SELECT status, accepted_by FROM org_invitations WHERE id = ?`, "inv_signin")[0])
      .toMatchObject({ status: "accepted", accepted_by: U_VENDOR });
  });

  it("should log once and keep the personal org and vendor membership when acceptance throws (EBATT-669)", async () => {
    db.exec("DROP TABLE org_invitations;");
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(runSignInOrgHooks(d1, U_VENDOR, "sales@vendora.test")).resolves.toBeUndefined();

    expect(orgRows(db, U_VENDOR)).toHaveLength(1);
    expect(membershipRows(db, U_VENDOR, "org_m_1")).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "sign_in_orgs_failed", userId: U_VENDOR });
  });
});
