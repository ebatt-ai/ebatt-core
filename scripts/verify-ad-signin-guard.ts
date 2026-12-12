/**
 * EBATT-890 §8.A Runtime Acceptance — a non-active account is refused on every sign-in path.
 * Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ad-signin-guard
 *   npx tsx scripts/verify-ad-signin-guard.ts --seed-only   # seed/preflight/cleanup, no preview
 *
 * The probe seeds its own `adprobe4460` user, session, API key and magic-link token through
 * scripts/lib/local-d1-sqlite.ts and deletes every row it created in a finally. A missing
 * preview, migration or fixture is a FAIL; nothing self-skips. It never reads or writes
 * production: a non-local BASE_URL is refused before any SQL runs.
 */
import { createHash } from "node:crypto";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { generateRawKey } from "../src/lib/api-keys/generate";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const USER = "adprobe4460-u1";
const EMAIL = "adprobe4460@example.test";
const SESSION_1 = "adprobe4460-s1";
const LINK_1 = "adprobe4460-t1";
const LINK_2 = "adprobe4460-t2";
const KEY_ID = "adprobe4460-key1";
const DISPLAY_PREFIX = "ek_live_adprobe4460";
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";

const CHECK_PATH = "/api/auth/check";
const COMPLETE_PATH = "/api/auth/login/complete";
const CALC_PATH = "/api/v1/calculate/ieee485";

const rawKey = generateRawKey();
const keyHash = createHash("sha256").update(rawKey, "utf8").digest("hex");

const probe = createProbe("EBATT-890");
let session2 = "";

interface Json {
  authenticated?: boolean;
  user?: { id?: string; accountStatus?: string } | null;
  success?: boolean;
  error?: string | { type?: string; message?: string };
}

interface Resp {
  status: number;
  headers: Headers;
  text: string;
  json: Json | null;
}

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

async function request(path: string, init: RequestInit = {}): Promise<Resp> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    init,
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-890 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, headers: res.headers, text: res.text, json: parse(res.text) };
}

function check(session: string): Promise<Resp> {
  return request(CHECK_PATH, { headers: { cookie: `${SESSION_COOKIE}=${session}` } });
}

function calculate(): Promise<Resp> {
  return request(CALC_PATH, {
    method: "POST",
    headers: { authorization: `Bearer ${rawKey}`, "content-type": "application/json" },
    body: "{}",
  });
}

function complete(token: string): Promise<Resp> {
  return request(COMPLETE_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ token }),
  });
}

function setCookie(resp: Resp): string {
  return resp.headers.get("set-cookie") ?? "";
}

function countActiveSessions(): number {
  const rows = runSqlite(
    `SELECT COUNT(*) AS n FROM user_sessions
      WHERE user_id = ${sqlLit(USER)} AND is_active = 1`,
  );
  return Number(rows[0]?.n ?? 0);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM api_usage_logs WHERE user_id = ${sqlLit(USER)};
DELETE FROM usage_events WHERE user_id = ${sqlLit(USER)};
DELETE FROM api_keys WHERE user_id = ${sqlLit(USER)};
DELETE FROM user_sessions WHERE user_id = ${sqlLit(USER)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER)};
DELETE FROM organisations WHERE personal_user_id = ${sqlLit(USER)} OR id = ${sqlLit(`org_u_${USER}`)};
DELETE FROM users WHERE id = ${sqlLit(USER)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES
  (${sqlLit(USER)}, ${sqlLit(EMAIL)}, 1, 'example.test', 'personal', 'RA', '890',
   'active', 'ebatt', 'user', ${sqlLit(LINK_1)}, datetime('now', '+1 hour'));
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION_1)}, ${sqlLit(USER)}, 'ebatt', ${sqlLit(FUTURE)},
        '2026-01-01 00:00:00', 1);
INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES (${sqlLit(KEY_ID)}, ${sqlLit(keyHash)}, ${sqlLit(DISPLAY_PREFIX)}, 'ebatt',
        ${sqlLit(USER)}, 'EBATT-890 probe');`);
}

function preflight(): string | null {
  try {
    const tables = [
      "users", "user_sessions", "api_keys", "organisations", "memberships",
      "api_usage_logs", "usage_events",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master
        WHERE type = 'table' AND name IN (${tables.map((table) => sqlLit(table)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.length === 0) return null;
    return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\``;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

async function setupLeg(): Promise<LegVerdict> {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  if (!LOCAL_HOSTS.has(hostname)) {
    return `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
  }
  const missing = preflight();
  if (missing) return missing;
  seed();
  return countActiveSessions() === 1
    ? null
    : `seeded ${countActiveSessions()} active session(s), expected 1`;
}

async function legA(): Promise<LegVerdict> {
  const res = await check(SESSION_1);
  if (res.status !== 200) return `GET ${CHECK_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.json?.authenticated !== true) return `authenticated=${String(res.json?.authenticated)}`;
  if (res.json.user?.accountStatus !== "active") {
    return `accountStatus=${String(res.json.user?.accountStatus)}`;
  }
  return null;
}

async function legB(): Promise<LegVerdict> {
  const res = await calculate();
  if (res.status !== 400) return `POST ${CALC_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const type = typeof res.json?.error === "object" ? res.json.error?.type : undefined;
  return type === "validation_error" ? null : `error.type=${String(type)}, expected validation_error`;
}

async function legC(): Promise<LegVerdict> {
  const before = countActiveSessions();
  const res = await complete(LINK_1);
  if (res.status !== 200) return `POST ${COMPLETE_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.json?.success !== true) return `success=${String(res.json?.success)}`;
  const match = new RegExp(`${SESSION_COOKIE}=([^;]+)`).exec(setCookie(res));
  if (!match) return `no ${SESSION_COOKIE} in set-cookie: ${setCookie(res).slice(0, 200)}`;
  session2 = match[1];
  const after = countActiveSessions();
  return after === before + 1 ? null : `active sessions ${before} -> ${after}, expected +1`;
}

async function legD(): Promise<LegVerdict> {
  if (!session2) return "no S2 captured from RA-890c";
  runSqlite(`UPDATE users SET account_status = 'deleted' WHERE id = ${sqlLit(USER)}`);
  for (const [label, session] of [["S1", SESSION_1], ["S2", session2]] as const) {
    const res = await check(session);
    if (res.status !== 200) return `${label} GET status ${res.status}: ${res.text.slice(0, 200)}`;
    if (res.json?.authenticated !== false) return `${label} authenticated=${String(res.json?.authenticated)}`;
    if (res.json.user !== null) return `${label} user is not null`;
  }
  return null;
}

async function legE(): Promise<LegVerdict> {
  const res = await calculate();
  if (res.status !== 401) return `POST ${CALC_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const type = typeof res.json?.error === "object" ? res.json.error?.type : undefined;
  if (type === "validation_error") return "the request reached body validation";
  return type === "authentication_error" ? null : `error.type=${String(type)}, expected authentication_error`;
}

async function legF(): Promise<LegVerdict> {
  runSqlite(`UPDATE users
                 SET verification_token = ${sqlLit(LINK_2)},
                     verification_expires = datetime('now', '+1 hour')
               WHERE id = ${sqlLit(USER)}`);
  const before = countActiveSessions();
  const res = await complete(LINK_2);
  if (res.status !== 400) return `POST ${COMPLETE_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.json?.success !== false) return `success=${String(res.json?.success)}`;
  const rawError = res.json?.error;
  const message = typeof rawError === "string" ? rawError : rawError?.message ?? "";
  if (!message.includes("Invalid or expired login link")) return `error message: ${message}`;
  if (setCookie(res).includes(`${SESSION_COOKIE}=`)) return "a session cookie was set for a refused token";
  const rows = runSqlite(
    `SELECT verification_token AS token FROM users WHERE id = ${sqlLit(USER)}`,
  );
  if (String(rows[0]?.token ?? "") !== LINK_2) return `stored token ${String(rows[0]?.token)} is not ${LINK_2}`;
  const after = countActiveSessions();
  return after === before ? null : `active sessions ${before} -> ${after} after a refused completion`;
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-890 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      cleanup();
      console.log("EBATT-890 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-890 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("890setup", setupLeg);
    await probe.leg("890a", legA);
    await probe.leg("890b", legB);
    await probe.leg("890c", legC);
    await probe.leg("890d", legD);
    await probe.leg("890e", legE);
    await probe.leg("890f", legF);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-890 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-890 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
