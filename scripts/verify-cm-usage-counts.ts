/**
 * EBATT-883 §8.A Runtime Acceptance — the operator usage report counts real calculation events
 * and excludes probe traffic. Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npm run preview:local -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- cm-usage-counts
 *   npx tsx scripts/verify-cm-usage-counts.ts --seed-only   # seed/read-back/cleanup, no preview
 *
 * The probe seeds its own ebatt883 operator, ordinary user, personal organisation and two
 * sessions through scripts/lib/local-d1-sqlite.ts and deletes them in a finally. A missing
 * preview, migration or fixture is a FAIL; nothing self-skips.
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const POLL_ATTEMPTS = 12;
const POLL_INTERVAL_MS = 250;
const SETTLE_MS = 300;

const OPERATOR = "ebatt883-op";
const OPERATOR_EMAIL = "ebatt883-operator@ebatt.ai";
const USER = "ebatt883-user";
const USER_EMAIL = "ebatt883-user@example.test";
const ORG = "ebatt883-personal";
const OPERATOR_SESSION = "ebatt883-op-session";
const USER_SESSION = "ebatt883-user-session";
const CALC_PATH = "/api/v1/calculate/ieee485";
const ADMIN_PATH = "/api/v1/admin/usage";

/** Satisfies ieee485InputSchema; literal per the probe convention (no src/ imports). */
const VALID_BODY = {
  loads: [
    {
      id: 1,
      type: "dc",
      power: 500,
      current: (500 * 1000) / 48,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: "EBATT-883 usage probe load",
    },
  ],
  batteryType: "vrla",
  temperature: 25,
  designMargin: 1.15,
  systemVoltage: 48,
} as const;

const probe = createProbe("EBATT-883");
let month = "";

interface Json {
  result?: Record<string, any>;
  error?: { type?: string; message?: string };
}

interface Resp {
  status: number;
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

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function request(
  session: string,
  path: string,
  init: RequestInit = {},
  synthetic = true,
): Promise<Resp> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      ...init,
      headers: {
        cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}`,
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-883 ${init.method ?? "GET"} ${path}`, synthetic },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function postCalc(session: string, unmarked: boolean): Promise<Resp> {
  return request(
    session,
    CALC_PATH,
    { method: "POST", body: JSON.stringify(VALID_BODY) },
    !unmarked,
  );
}

function getUsage(session: string, query: string): Promise<Resp> {
  return request(session, `${ADMIN_PATH}?${query}`, {}, true);
}

function count(synthetic: 0 | 1): number {
  const rows = runSqlite(
    `SELECT COUNT(*) AS n FROM usage_events
      WHERE user_id = ${sqlLit(USER)} AND kind = 'calc.ieee485' AND synthetic = ${synthetic}`,
  );
  return Number(rows[0]?.n ?? 0);
}

async function poll(target: number, synthetic: 0 | 1): Promise<number> {
  let last = count(synthetic);
  for (let attempt = 0; attempt < POLL_ATTEMPTS && last < target; attempt += 1) {
    await sleep(POLL_INTERVAL_MS);
    last = count(synthetic);
  }
  return last;
}

async function settled(synthetic: 0 | 1): Promise<number> {
  await sleep(SETTLE_MS);
  return count(synthetic);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM usage_events WHERE user_id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(USER_SESSION)}, ${sqlLit(OPERATOR_SESSION)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)});
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};
DELETE FROM users WHERE id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(OPERATOR)}, ${sqlLit(OPERATOR_EMAIL)}, 1, 'ebatt.ai', 'business', 'RA', '883',
   'EBATT-883', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER)}, ${sqlLit(USER_EMAIL)}, 1, 'example.test', 'personal', 'RA', '883',
   'EBATT-883', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG)}, 'ebatt883-personal', 'personal', 'EBATT-883 Personal', ${sqlLit(USER)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OPERATOR)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
       (${sqlLit(USER)}, ${sqlLit(ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(OPERATOR)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, 'org_ebatt'),
  (${sqlLit(USER_SESSION)}, ${sqlLit(USER)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG)});`);
}

function preflight(): string | null {
  try {
    const tables = [
      "usage_events", "users", "organisations", "memberships", "user_sessions", "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("usage_events")) {
      return "usage_events is absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    const operator = runSqlite(
      `SELECT id FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`,
    );
    if (operator.length === 0) return "operator organisation org_ebatt is absent";
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) {
      return "tenant ebatt is absent";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftover(): number {
  const users = runSqlite(
    `SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)})`,
  );
  const sessions = runSqlite(
    `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sqlLit(USER_SESSION)}, ${sqlLit(OPERATOR_SESSION)})`,
  );
  const orgs = runSqlite(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(ORG)}`);
  const members = runSqlite(
    `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)})`,
  );
  const events = runSqlite(
    `SELECT COUNT(*) AS n FROM usage_events WHERE user_id IN (${sqlLit(USER)}, ${sqlLit(OPERATOR)})`,
  );
  return [users, sessions, orgs, members, events].reduce((sum, rows) => sum + Number(rows[0]?.n ?? 0), 0);
}

async function setupLeg(): Promise<LegVerdict> {
  const hostname = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(hostname)) {
    return `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
  }
  const missing = preflight();
  if (missing) return missing;
  seed();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const before = count(0);
  const res = await postCalc(USER_SESSION, true);
  if (res.status !== HTTP_OK) return `POST status ${res.status}: ${res.text.slice(0, 200)}`;
  const after = await poll(before + 1, 0);
  if (after !== before + 1) return `used ${after - before} unmarked row(s), expected 1`;
  const again = await settled(0);
  return again === after ? null : `unmarked row count moved from ${after} to ${again} after settling`;
}

async function legB(): Promise<LegVerdict> {
  const beforeSynthetic = count(1);
  const beforeReal = count(0);
  const res = await postCalc(USER_SESSION, false);
  if (res.status !== HTTP_OK) return `POST status ${res.status}: ${res.text.slice(0, 200)}`;
  const after = await poll(beforeSynthetic + 1, 1);
  if (after !== beforeSynthetic + 1) return `used ${after - beforeSynthetic} synthetic row(s), expected 1`;
  if (count(0) !== beforeReal) return "marked POST wrote an unmarked row";
  const again = await settled(1);
  if (again !== after) return `synthetic row count moved from ${after} to ${again} after settling`;
  const rows = runSqlite(
    `SELECT occurred_at AS occurredAt FROM usage_events
      WHERE user_id = ${sqlLit(USER)} AND kind = 'calc.ieee485' AND synthetic = 0
      ORDER BY occurred_at DESC LIMIT 1`,
  );
  const occurredAt = String(rows[0]?.occurredAt ?? "");
  month = occurredAt.slice(0, 7);
  return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) ? null : `no valid unmarked event month (${occurredAt})`;
}

async function legC(): Promise<LegVerdict> {
  if (!month) return "no month captured from leg b";
  const before = await getUsage(OPERATOR_SESSION, `month=${month}`);
  if (before.status !== HTTP_OK) return `operator GET status ${before.status}: ${before.text.slice(0, 200)}`;
  const baseline = Number(before.json?.result?.totals?.["calc.ieee485"] ?? 0);
  const beforeRows = count(0);
  const posted = await postCalc(USER_SESSION, true);
  if (posted.status !== HTTP_OK) return `POST status ${posted.status}: ${posted.text.slice(0, 200)}`;
  const afterRows = await poll(beforeRows + 1, 0);
  if (afterRows !== beforeRows + 1) return `used ${afterRows - beforeRows} unmarked row(s), expected 1`;
  const after = await getUsage(OPERATOR_SESSION, `month=${month}`);
  if (after.status !== HTTP_OK) return `operator GET status ${after.status}: ${after.text.slice(0, 200)}`;
  const total = Number(after.json?.result?.totals?.["calc.ieee485"] ?? 0);
  if (total - baseline !== 1) return `operator total moved ${total - baseline}, expected 1`;
  return count(1) === 1 ? null : `synthetic row is not present (${count(1)})`;
}

async function legD(): Promise<LegVerdict> {
  const res = await getUsage(USER_SESSION, `month=${month || new Date().toISOString().slice(0, 7)}`);
  if (res.status !== HTTP_FORBIDDEN) return `ordinary user GET status ${res.status}, expected 403`;
  return res.json?.error?.type === "authorization_error" ? null : `error type ${res.json?.error?.type}`;
}

async function legE(): Promise<LegVerdict> {
  const res = await getUsage(OPERATOR_SESSION, `month=${month || new Date().toISOString().slice(0, 7)}`);
  if (res.status !== HTTP_OK) return `operator GET status ${res.status}: ${res.text.slice(0, 200)}`;
  return res.text.includes("@") ? "operator body contains an email address (R10)" : null;
}

async function legF(): Promise<LegVerdict> {
  const remaining = leftover();
  return remaining === 0 ? null : `${remaining} seeded row(s) remain after cleanup`;
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-883 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      cleanup();
      console.log("EBATT-883 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-883 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  try {
    await probe.leg("883setup", setupLeg);
    await probe.leg("883a", legA);
    await probe.leg("883b", legB);
    await probe.leg("883c", legC);
    await probe.leg("883d", legD);
    await probe.leg("883e", legE);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-883 cleanup failed: ${errorText(err)}`);
    }
  }
  await probe.leg("883f", legF);
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-883 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
