/**
 * EBATT-656 (MT-P1A-S1B) Sprint 3: the sign-in call sites, end to end, over real SQLite.
 *
 * `verifyEmail` and `completeLogin` run for real (and `createSession` for real) against an
 * in-memory database shaped like migration 0086's tables plus the vendor chain. No module is
 * mocked: amendment A5 puts the try/catch in `runSignInOrgHooks`, so a database without
 * `manufacturer_users` proves log-and-continue more strongly than a mock would (the recorded
 * deviation from spec §5 test 6's `importOriginal` mechanics sentence).
 *
 * Proves: a verified sign-in leaves exactly one personal org and its owner/signup membership; a
 * verified, active portal row for the STORED email joins the vendor org and a row for any other
 * email does not; a failing vendor hook still yields `success: true`, a session, the personal org
 * and exactly one `sign_in_orgs_failed` log line. Does NOT prove Runtime Acceptance (probe legs
 * RA-656h–i) or production D1 state.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { completeLogin, verifyEmail } from "@/lib/auth/user";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

/** D1 binds booleans and `undefined`; node:sqlite takes 1/0 and null. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;
const personalOrgId = (userId: string): string => `org_u_${userId}`;

const dir = join(process.cwd(), "migrations");
const invitationFiles = readdirSync(dir).filter((f) => /^\d{4}_org-invitations\.sql$/.test(f));
const sqlInvitations = invitationFiles.length === 1 ? readFileSync(join(dir, invitationFiles[0]), "utf-8") : "";

const U_VERIFY = "u-verify";
const U_LOGIN = "u-login";
const U_VENDOR = "u-vendor";
const U_STORED_EMAIL = "u-stored-email";
const VENDOR_EMAIL = "vendor@example.test";
const OTHER_EMAIL = "other@example.test";

interface ProgressStatement {
  bind(...values: unknown[]): ProgressStatement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
  execute(): Row[];
}

/** A D1Database-shaped adapter (prepare → bind → all/first/run/batch) over the SQLite handle. */
function adapter(handle: SqliteDb): D1Database {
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
      return statements.map((statement) => {
        statement.execute();
        return { results: [], success: true, meta: {} };
      });
    },
  };
  return db as unknown as D1Database;
}

/** `scripts/lib/local-d1-sqlite.ts` types `all()` with no parameters; the real handle takes them. */
const query = (handle: SqliteDb, text: string, ...args: unknown[]): Row[] =>
  (handle.prepare(text) as unknown as { all: (...values: unknown[]) => Row[] }).all(...args);

function createSchema(handle: SqliteDb, opts: { manufacturerUsers?: boolean } = {}): void {
  handle.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      email_verified INTEGER NOT NULL DEFAULT 0,
      email_domain TEXT,
      domain_type TEXT,
      signup_date DATETIME DEFAULT (datetime('now')),
      last_login DATETIME,
      company_name TEXT,
      first_name TEXT,
      last_name TEXT,
      account_status TEXT NOT NULL DEFAULT 'active',
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      role TEXT NOT NULL DEFAULT 'user',
      verification_token TEXT,
      verification_expires DATETIME
    );
    CREATE TABLE user_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      expires_at TEXT,
      last_accessed TEXT,
      user_agent TEXT,
      ip_address TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE organisations (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      personal_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE memberships (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      org_id TEXT NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
      role TEXT NOT NULL DEFAULT 'member',
      project_access TEXT NOT NULL DEFAULT 'own',
      can_see_cost INTEGER NOT NULL DEFAULT 0,
      source TEXT NOT NULL,
      created_by TEXT,
      PRIMARY KEY (user_id, org_id)
    );
    CREATE TABLE manufacturers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      country TEXT,
      org_id TEXT REFERENCES organisations(id)
    ) STRICT;
  `);
  // EBATT-669 Sprint 3: the sign-in hooks accept invitations, so the stub schema carries 0089
  // (org_invitations; user_sessions above gains acting_org_id).
  handle.exec(sqlInvitations);
  if (opts.manufacturerUsers !== false) {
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
  }
}

/** A user row with a magic-link token valid for an hour (`verification_expires` is UTC). */
function insertUser(
  handle: SqliteDb,
  id: string,
  email: string,
  opts: { verified: boolean; token: string },
): void {
  handle.exec(`
    INSERT INTO users (id, email, email_verified, email_domain, domain_type, first_name, last_name,
      account_status, tenant_id, role, verification_token, verification_expires)
    VALUES (${lit(id)}, ${lit(email)}, ${opts.verified ? 1 : 0}, 'example.test', 'business',
      'RA', '656', 'active', 'ebatt', 'user', ${lit(opts.token)}, datetime('now', '+1 hour'));
  `);
}

function insertVendor(handle: SqliteDb, id: number, orgId: string, email: string): void {
  handle.exec(`
    INSERT INTO organisations (id, slug, kind, name)
      VALUES (${lit(orgId)}, ${lit(`m-${id}`)}, 'business', ${lit(`Vendor ${id}`)});
    INSERT INTO manufacturers (id, name, country, org_id)
      VALUES (${id}, ${lit(`Vendor ${id}`)}, 'NZ', ${lit(orgId)});
    INSERT INTO manufacturer_users (id, manufacturer_id, email, email_verified, account_status)
      VALUES (${lit(`mu-${id}`)}, ${id}, ${lit(email)}, 1, 'active');
  `);
}

const request = (): Request =>
  new Request("https://ebatt.ai/api/auth/verify", {
    method: "POST",
    headers: { "user-agent": "vitest", "x-forwarded-for": "127.0.0.1" },
  });

const orgRows = (handle: SqliteDb, userId: string): Row[] =>
  query(handle, `SELECT * FROM organisations WHERE personal_user_id = ?`, userId);

const membershipRows = (handle: SqliteDb, userId: string, orgId: string): Row[] =>
  query(handle, `SELECT * FROM memberships WHERE user_id = ? AND org_id = ?`, userId, orgId);

let db: SqliteDb;
let d1: D1Database;
let env: { DB: D1Database; RESEND_API_KEY: string };

function openFixture(opts: { manufacturerUsers?: boolean } = {}): void {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  createSchema(db, opts);
  d1 = adapter(db);
  env = { DB: d1, RESEND_API_KEY: "test" };
}

afterEach(() => {
  vi.restoreAllMocks();
  db.close();
});

describe("verifyEmail sign-in org hooks (EBATT-656 Sprint 3)", () => {
  it("should create the personal org and owner/signup membership on a verified sign-in", async () => {
    openFixture();
    insertUser(db, U_VERIFY, "verify@example.test", { verified: false, token: "v-token" });

    const result = await verifyEmail({ token: "v-token" }, request(), env);

    expect(result.success, `error: ${result.error}`).toBe(true);
    expect(result.session?.user_id).toBe(U_VERIFY);
    expect(query(db, `SELECT id FROM user_sessions WHERE user_id = ?`, U_VERIFY)).toHaveLength(1);

    const orgs = orgRows(db, U_VERIFY);
    expect(orgs).toHaveLength(1);
    expect(orgs[0]).toMatchObject({
      id: personalOrgId(U_VERIFY), kind: "personal", personal_user_id: U_VERIFY,
    });
    const members = membershipRows(db, U_VERIFY, personalOrgId(U_VERIFY));
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ role: "owner", source: "signup", can_see_cost: 1 });
  });

  it("should still succeed, create the personal org and log once when the vendor join fails", async () => {
    openFixture({ manufacturerUsers: false });
    insertUser(db, U_VERIFY, "verify@example.test", { verified: false, token: "v-token" });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await verifyEmail({ token: "v-token" }, request(), env);

    expect(result.success, `error: ${result.error}`).toBe(true);
    expect(result.session?.user_id).toBe(U_VERIFY);
    expect(orgRows(db, U_VERIFY)).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "sign_in_orgs_failed", userId: U_VERIFY });
  });
});

describe("completeLogin sign-in org hooks (EBATT-656 Sprint 3)", () => {
  it("should create the personal org and join a verified, active vendor row for the stored email", async () => {
    openFixture();
    insertUser(db, U_VENDOR, VENDOR_EMAIL, { verified: true, token: "l-token" });
    insertVendor(db, 70, "org_m_70", VENDOR_EMAIL);

    const result = await completeLogin("l-token", request(), env, "ebatt");

    expect(result.success, `error: ${result.error}`).toBe(true);
    expect(result.session?.user_id).toBe(U_VENDOR);
    expect(orgRows(db, U_VENDOR)).toHaveLength(1);
    const members = membershipRows(db, U_VENDOR, "org_m_70");
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({ role: "member", source: "vendor_join", can_see_cost: 0 });
  });

  it("should join only on the stored email, never another portal row's email", async () => {
    openFixture();
    insertUser(db, U_STORED_EMAIL, VENDOR_EMAIL, { verified: true, token: "l-token" });
    insertVendor(db, 70, "org_m_70", VENDOR_EMAIL);
    insertVendor(db, 71, "org_m_71", OTHER_EMAIL);

    const result = await completeLogin("l-token", request(), env, "ebatt");

    expect(result.success, `error: ${result.error}`).toBe(true);
    expect(membershipRows(db, U_STORED_EMAIL, "org_m_70")).toHaveLength(1);
    expect(membershipRows(db, U_STORED_EMAIL, "org_m_71")).toHaveLength(0);
  });

  it("should accept a pending invitation at completion (EBATT-669 Sprint 3)", async () => {
    openFixture();
    insertUser(db, U_LOGIN, "login@example.test", { verified: true, token: "l-token" });
    db.exec(`
      INSERT INTO users (id, email, email_verified, account_status, tenant_id, role)
        VALUES ('u-inviter', 'inviter@example.test', 1, 'active', 'ebatt', 'user');
      INSERT INTO organisations (id, slug, kind, name)
        VALUES ('org_inv_login', 'inv-login', 'business', 'Invited Org');
      INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
        VALUES ('u-inviter', 'org_inv_login', 'owner', 'all', 1, 'operator');
      INSERT INTO org_invitations (id, org_id, email, role, project_access, status, invited_by, expires_at)
        VALUES ('inv_login', 'org_inv_login', 'login@example.test', 'member', 'team', 'pending',
                'u-inviter', datetime('now', '+14 days'));
    `);

    const result = await completeLogin("l-token", request(), env, "ebatt");

    expect(result.success, `error: ${result.error}`).toBe(true);
    const members = membershipRows(db, U_LOGIN, "org_inv_login");
    expect(members).toHaveLength(1);
    expect(members[0]).toMatchObject({
      role: "member", project_access: "team", source: "invitation", created_by: "u-inviter",
    });
    expect(query(db, `SELECT status FROM org_invitations WHERE id = ?`, "inv_login")[0])
      .toMatchObject({ status: "accepted" });
  });

  it("should still succeed, create the personal org and log once when the vendor join fails", async () => {
    openFixture({ manufacturerUsers: false });
    insertUser(db, U_LOGIN, "login@example.test", { verified: true, token: "l-token" });
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const result = await completeLogin("l-token", request(), env, "ebatt");

    expect(result.success).toBe(true);
    expect(result.session?.user_id).toBe(U_LOGIN);
    expect(query(db, `SELECT id FROM user_sessions WHERE user_id = ?`, U_LOGIN)).toHaveLength(1);
    expect(orgRows(db, U_LOGIN)).toHaveLength(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(String(errorSpy.mock.calls[0][0])) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "sign_in_orgs_failed", userId: U_LOGIN });
  });
});
