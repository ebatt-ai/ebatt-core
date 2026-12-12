/**
 * EBATT-890 Sprint 1: a non-active account is refused on all three sign-in lookups.
 *
 * Runs the real `getSession`, `completeLogin` and `getApiKeyByHash` against real in-memory
 * SQLite (no module mocked). The schema carries exactly the columns those functions read, so
 * `completeLogin`'s active path reaches its personal-org hook, which logs and continues when
 * the org tables are absent (that is `runSignInOrgHooks`'s documented behaviour). The active
 * `completeLogin` org-hook path is owned by `user-signin-orgs.test.ts`; this file does not
 * duplicate it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1 } from "../interviews/helpers/sqlite-d1";
import type { D1Database } from "@/lib/cloudflare-types";
import { completeLogin } from "@/lib/auth/user";
import { getSession } from "@/lib/auth/session";
import { getApiKeyByHash } from "@/lib/api-keys/queries";

type Row = Record<string, unknown>;

const TARGET = "acct-target";
const OTHER = "acct-other";
const TARGET_SESSION = "sess-target";
const OTHER_SESSION = "sess-other";
const TARGET_TOKEN = "tok-target";
const OTHER_TOKEN = "tok-other";
const TARGET_KEY = "key-target";
const OTHER_KEY = "key-other";
const SENTINEL = "2026-01-01 00:00:00";
const FUTURE = "2099-01-01T00:00:00.000Z";
const INVALID_LINK = "Invalid or expired login link. Please request a new login email.";

let handle: SqliteDb | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  handle?.close();
  handle = undefined;
});

function schema(): void {
  handle!.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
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
      expires_at DATETIME NOT NULL,
      last_accessed DATETIME,
      user_agent TEXT,
      ip_address TEXT,
      is_active INTEGER NOT NULL DEFAULT 1
    );
    CREATE TABLE api_keys (
      id TEXT PRIMARY KEY,
      key_hash TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      user_id TEXT NOT NULL,
      name TEXT,
      permissions TEXT,
      rate_limit_tier TEXT,
      created_at DATETIME DEFAULT (datetime('now')),
      last_used_at DATETIME,
      revoked_at DATETIME
    );
  `);
}

/** One user row plus its session, token and key; `status` is the target account's status. */
function fixture(status: "active" | "suspended" | "deleted"): { db: D1Database; env: { DB: D1Database } } {
  handle = openSqlite(":memory:");
  schema();
  const insert = (id: string, email: string, accountStatus: string, session: string, token: string, key: string): void => {
    handle!.exec(`
      INSERT INTO users (id, email, email_verified, email_domain, domain_type, account_status, tenant_id, role,
                         verification_token, verification_expires)
        VALUES (${q(id)}, ${q(email)}, 1, 'example.test', 'personal', ${q(accountStatus)}, 'ebatt', 'user',
                ${q(token)}, ${q(FUTURE)});
      INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
        VALUES (${q(session)}, ${q(id)}, 'ebatt', ${q(FUTURE)}, ${q(SENTINEL)}, 1);
      INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
        VALUES (${q(key)}, ${q(`hash-${key}`)}, 'ek_live_test', 'ebatt', ${q(id)}, 'probe');
    `);
  };
  insert(TARGET, "target@example.test", status, TARGET_SESSION, TARGET_TOKEN, TARGET_KEY);
  insert(OTHER, "other@example.test", "active", OTHER_SESSION, OTHER_TOKEN, OTHER_KEY);
  const { db } = createSqliteD1(handle);
  return { db, env: { DB: db } };
}

function q(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function rows(sql: string): Row[] {
  return (handle!.prepare(sql) as unknown as { all: (...args: unknown[]) => Row[] }).all();
}

function sessionCount(): number {
  return Number(rows(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ${q(TARGET)}`)[0].n);
}

function lastAccessed(session: string): string {
  return String(rows(`SELECT last_accessed FROM user_sessions WHERE id = ${q(session)}`)[0].last_accessed);
}

function request(): Request {
  return new Request("http://localhost/api/auth/login/complete", { method: "POST" });
}

describe("getSession refuses a non-active account", () => {
  it("returns the user and session for an active account and touches last_accessed", async () => {
    const { env } = fixture("active");

    const lookup = await getSession(TARGET_SESSION, env);

    expect(lookup?.user.id).toBe(TARGET);
    expect(lookup?.session.id).toBe(TARGET_SESSION);
    expect(lookup?.user.account_status).toBe("active");
    expect(lastAccessed(TARGET_SESSION)).not.toBe(SENTINEL);
  });

  it("returns null for a suspended account whose session row is active and unexpired", async () => {
    const { env } = fixture("suspended");

    expect(await getSession(TARGET_SESSION, env)).toBeNull();
    expect(lastAccessed(TARGET_SESSION)).toBe(SENTINEL);
  });

  it("returns null for a deleted account with an active, unexpired session", async () => {
    const { env } = fixture("deleted");

    expect(await getSession(TARGET_SESSION, env)).toBeNull();
    expect(lastAccessed(TARGET_SESSION)).toBe(SENTINEL);
  });

  it("carries the predicate in the tenant-scoped SELECT (home tenant admission is not the refusal)", async () => {
    const { env } = fixture("active");
    expect((await getSession(TARGET_SESSION, env, "ebatt"))?.user.id).toBe(TARGET);

    handle!.exec(`UPDATE users SET account_status = 'deleted' WHERE id = ${q(TARGET)}`);
    expect(await getSession(TARGET_SESSION, env, "ebatt")).toBeNull();
  });
});

describe("completeLogin refuses a non-active account", () => {
  it("returns the invalid-link error for a deleted account and leaves the token and sessions alone", async () => {
    const { env } = fixture("deleted");
    const before = sessionCount();

    const result = await completeLogin(TARGET_TOKEN, request(), { ...env, RESEND_API_KEY: "test" });

    expect(result.success).toBe(false);
    expect(result.error).toBe(INVALID_LINK);
    expect(rows(`SELECT verification_token FROM users WHERE id = ${q(TARGET)}`)[0].verification_token).toBe(TARGET_TOKEN);
    expect(rows(`SELECT verification_expires FROM users WHERE id = ${q(TARGET)}`)[0].verification_expires).toBe(FUTURE);
    expect(sessionCount()).toBe(before);
  });

  it("returns the same invalid-link error for a suspended account", async () => {
    const { env } = fixture("suspended");

    const result = await completeLogin(TARGET_TOKEN, request(), { ...env, RESEND_API_KEY: "test" });

    expect(result.success).toBe(false);
    expect(result.error).toBe(INVALID_LINK);
    expect(rows(`SELECT verification_token FROM users WHERE id = ${q(TARGET)}`)[0].verification_token).toBe(TARGET_TOKEN);
  });
});

describe("getApiKeyByHash refuses a non-active owner", () => {
  it("returns the joined row for an active owner", async () => {
    const { db } = fixture("active");

    const key = await getApiKeyByHash(db, `hash-${TARGET_KEY}`);

    expect(key?.id).toBe(TARGET_KEY);
    expect(key?.user_email).toBe("target@example.test");
  });

  it("returns null for suspended and deleted owners", async () => {
    const { db } = fixture("suspended");
    expect(await getApiKeyByHash(db, `hash-${TARGET_KEY}`)).toBeNull();

    handle!.exec(`UPDATE users SET account_status = 'deleted' WHERE id = ${q(TARGET)}`);
    expect(await getApiKeyByHash(db, `hash-${TARGET_KEY}`)).toBeNull();
  });
});

describe("the predicate is per row", () => {
  it("keeps an unrelated active account's session, key and magic link valid", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { db, env } = fixture("deleted");
    expect(await getSession(TARGET_SESSION, env)).toBeNull();

    const otherSession = await getSession(OTHER_SESSION, env);
    expect(otherSession?.user.id).toBe(OTHER);
    expect((await getApiKeyByHash(db, `hash-${OTHER_KEY}`))?.id).toBe(OTHER_KEY);

    const result = await completeLogin(OTHER_TOKEN, request(), { ...env, RESEND_API_KEY: "test" });
    expect(result.success).toBe(true);
    expect(result.session?.user_id).toBe(OTHER);
    expect(rows(`SELECT verification_token FROM users WHERE id = ${q(OTHER)}`)[0].verification_token).toBeNull();
  });
});
