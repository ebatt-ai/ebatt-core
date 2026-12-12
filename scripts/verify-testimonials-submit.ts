/**
 * EBATT-966 §8.A Runtime Acceptance (Sprint 2 + Sprint 3) — submission, the author's record,
 * withdrawal and the branded-host gate.
 *
 * Browser-free. The off-state legs run on the shared preview on BASE_URL; the on-state legs run on
 * a second `wrangler dev` instance that shares `.wrangler/state` and is started with the switch on.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 TESTIMONIALS_PORT=8800 npm run verify -- testimonials-submit
 *   npx tsx scripts/verify-testimonials-submit.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-966x` / `FAIL  RA-966x`; exit 1 on any FAIL or zero legs):
 *   RA-966a  off: POST /api/v1/testimonials with no cookie → 404; no row.
 *   RA-966b  off: GET /api/v1/testimonials/mine with no cookie → 200 `{enabled:false}`.
 *   RA-966c  on: A's clean POST → 201; the stored row has the exact body, byline, proven features,
 *                64-hex canonical hash, consent version and NULL issue number.
 *   RA-966d  on: A's second POST → 409; A still has exactly one row.
 *   RA-966e  on: B's "the design passed inspection first time" → 422 with a compliance match.
 *   RA-966f  on: C (no usage events) posts a clean body → 403; no row.
 *   RA-966g  on: A's GET …/mine shows the submitted row and `showing:false`; withdrawal blanks the
 *                five columns, keeps `submitted_at`, is idempotent and leaves `live:null`.
 *   RA-966h  on: A resubmits → 201 and `mine` shows a new submitted live row (C8).
 *   RA-966i  on: approved among three → `showing:true`; seventh of nine → `showing:false` (C16).
 *   RA-966j  on: D (three withdrawn rows inside 30 days) posts → 429; D still has three rows.
 *   RA-966k  on: Host ra966-branded.invalid → POST 404, GET …/mine 200 `{enabled:false}`, and with
 *                a valid session cookie still `{enabled:false}` (auth never reached; C10/C15).
 *   RA-966clean: after the finally, no probe testimonial, usage event, session, user or tenant row.
 *
 * Never self-skips: a missing preview, table or fixture is a FAIL. It seeds only its own rows
 * (every address is under `.invalid`) and deletes them in a `finally`, before and after seeding.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { canonicalContent } from "../src/lib/testimonials/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TESTIMONIALS_PORT = Number(process.env.TESTIMONIALS_PORT ?? "8800");
const ON_BASE_URL = `http://localhost:${TESTIMONIALS_PORT}`;
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeout(process.env.PROBE_TIMEOUT_MS);
const INSPECTOR_PORT = "9250";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt966.jsonc";
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const HTTP_UNAUTHORIZED = 401;

const USER_A = "ra966-user-a";
const USER_B = "ra966-user-b";
const USER_C = "ra966-user-c";
const USER_D = "ra966-user-d";
const USER_E = "ra966-user-e";
const SESSION_A = "ra966-sess-a";
const SESSION_B = "ra966-sess-b";
const SESSION_C = "ra966-sess-c";
const SESSION_D = "ra966-sess-d";
const USERS = [USER_A, USER_B, USER_C, USER_D, USER_E];
const SESSION_USERS = [USER_A, USER_B, USER_C, USER_D];
const USAGE_USERS = [USER_A, USER_B, USER_D];
const BRANDED_TENANT = "ra966-branded";
const BRANDED_HOST = "ra966-branded.invalid";
const BODY_A = "The IEEE 485 sizing walked me through every factor.";
const BODY_CLAIM = "the design passed inspection first time";
const BYLINE_A = "Sarah K.";
const ON_LEGS = ["966c", "966d", "966e", "966f", "966g", "966h", "966i", "966j", "966k"];

function resolveTimeout(raw: string | undefined): number {
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20_000;
}

const probe = createProbe("EBATT-966");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string; details?: Record<string, unknown> };
}
interface Resp { status: number; text: string; json: Json | null }

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

function inList(column: string, values: readonly string[]): string {
  return `${column} IN (${values.map((value) => sqlLit(value)).join(", ")})`;
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`DELETE FROM testimonials WHERE ${inList("user_id", USERS)};
DELETE FROM usage_events WHERE ${inList("user_id", USERS)};
DELETE FROM user_sessions WHERE ${inList("user_id", USERS)};
DELETE FROM users WHERE ${inList("id", USERS)};
DELETE FROM tenant_domains WHERE tenant_id = ${sqlLit(BRANDED_TENANT)};
DELETE FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)};`);
}

/** The branded tenant row, matching the columns `verify-testimonials-home.ts` uses (EBATT-968). */
function tenantInsert(): string {
  return `INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(BRANDED_TENANT)}, ${sqlLit("RA 966 Branded")}, ${sqlLit(BRANDED_HOST)},
  ${sqlLit("RA 966 Branded")}, ${sqlLit(`RA 966 <ra@${BRANDED_HOST}>`)}, ${sqlLit(`ra@${BRANDED_HOST}`)},
  ${sqlLit(`https://${BRANDED_HOST}`)}, ${sqlLit(BRANDED_HOST)}, ${sqlLit("RA 966 Branded")},
  ${sqlLit(BRANDED_HOST)}, 1, ${sqlLit("RA 966 Product")}, ${sqlLit('{"brandedHome":false}')});`;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_A)}, 'ra966-a@ra966.invalid', 1, 'ra966.invalid', 'business', 'Sarah', 'Khan',
   'Meridian Energy', 'active', 'ebatt', 'user'),
  (${sqlLit(USER_B)}, 'ra966-b@ra966.invalid', 1, 'ra966.invalid', 'business', 'Ben', 'Ortiz',
   'Ortiz Co', 'active', 'ebatt', 'user'),
  (${sqlLit(USER_C)}, 'ra966-c@ra966.invalid', 1, 'ra966.invalid', 'business', 'Cara', 'Diaz',
   'Diaz Co', 'active', 'ebatt', 'user'),
  (${sqlLit(USER_D)}, 'ra966-d@ra966.invalid', 1, 'ra966.invalid', 'business', 'Dev', 'Singh',
   'Singh Co', 'active', 'ebatt', 'user'),
  (${sqlLit(USER_E)}, 'ra966-e@ra966.invalid', 1, 'ra966.invalid', 'business', 'Erin', 'Ward',
   'Ward Co', 'active', 'ebatt', 'user');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_A)}, ${sqlLit(USER_A)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL),
  (${sqlLit(SESSION_B)}, ${sqlLit(USER_B)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL),
  (${sqlLit(SESSION_C)}, ${sqlLit(USER_C)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL),
  (${sqlLit(SESSION_D)}, ${sqlLit(USER_D)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL);
INSERT INTO usage_events (id, kind, tenant_id, user_id, segment, synthetic)
VALUES
  ('ra966-evt-a', 'calc.ieee485', 'ebatt', ${sqlLit(USER_A)}, 'test', ${sqlInt(0)}),
  ('ra966-evt-b', 'calc.ieee485', 'ebatt', ${sqlLit(USER_B)}, 'test', ${sqlInt(0)}),
  ('ra966-evt-d', 'calc.ieee485', 'ebatt', ${sqlLit(USER_D)}, 'test', ${sqlInt(0)});
INSERT INTO testimonials
  (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
   features_proven, content_sha256, consent_version, status, submitted_at)
VALUES
  ('ra966-d-1', 'ebatt', ${sqlLit(USER_D)}, NULL, NULL, 'initial', 0, NULL, NULL, NULL,
   'testimonial-consent@1', 'withdrawn', datetime('now', '-1 day')),
  ('ra966-d-2', 'ebatt', ${sqlLit(USER_D)}, NULL, NULL, 'initial', 0, NULL, NULL, NULL,
   'testimonial-consent@1', 'withdrawn', datetime('now', '-1 day')),
  ('ra966-d-3', 'ebatt', ${sqlLit(USER_D)}, NULL, NULL, 'initial', 0, NULL, NULL, NULL,
   'testimonial-consent@1', 'withdrawn', datetime('now', '-1 day'));
${tenantInsert()}`);
}

/** Null when local D1 has every table the seed and legs use, else a detail naming what to apply. */
function preflight(): string | null {
  try {
    const tables = [
      "testimonials", "usage_events", "users", "user_sessions", "tenants", "tenant_domains",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.length > 0) {
      return `local D1 lacks tables: ${missing.join(", ")} — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`;
    }
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function countFor(table: string, userId: string): number {
  return count(`SELECT COUNT(*) AS n FROM ${table} WHERE user_id = ${sqlLit(userId)}`);
}

function leftoverFixtures(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM testimonials WHERE ${inList("user_id", USERS)}`) +
    count(`SELECT COUNT(*) AS n FROM usage_events WHERE ${inList("user_id", USERS)}`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE ${inList("user_id", USERS)}`) +
    count(`SELECT COUNT(*) AS n FROM users WHERE ${inList("id", USERS)}`) +
    count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)}`) +
    count(`SELECT COUNT(*) AS n FROM tenant_domains WHERE tenant_id = ${sqlLit(BRANDED_TENANT)}`)
  );
}

// --- Requests ---

function headers(session: string | null): Record<string, string> {
  const init: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (session !== null) init.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
  return init;
}

async function post(
  base: string, session: string | null, body: Record<string, unknown>,
): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/testimonials`,
    { method: "POST", headers: headers(session), body: JSON.stringify(body) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-966 POST ${base}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

async function mine(base: string, session: string | null): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/testimonials/mine`,
    { method: "GET", headers: headers(session) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-966 mine ${base}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

async function withdraw(base: string, session: string | null): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/testimonials/mine/withdraw`,
    { method: "POST", headers: headers(session) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-966 withdraw ${base}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

interface HostResponse { status: number; text: string }

/** One request with an explicit Host (WHATWG fetch forbids a Host header); the base is the target. */
function withHost(
  base: string, path: string, host: string, method: string, body?: string, session?: string,
): Promise<HostResponse> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const outbound: Record<string, string> = {
      host, accept: "application/json", "accept-encoding": "identity", connection: "close",
    };
    if (body !== undefined) outbound["content-type"] = "application/json";
    if (session !== undefined) outbound.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
    const req = request(
      { hostname: url.hostname, port: url.port, path, method, headers: outbound },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`EBATT-966 ${method} ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

function cleanBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { body: BODY_A, nameStyle: "initial", featuresTicked: ["ieee485"], consent: true, ...overrides };
}

function guard(conflict: string | null, fn: () => Promise<LegVerdict>): Promise<LegVerdict> {
  return conflict === null ? fn() : Promise.resolve(conflict);
}

// --- Legs ---

async function offNotFound(): Promise<LegVerdict> {
  // seed() has already inserted D's three withdrawn fixture rows, so the leg asserts the off POST
  // writes no row by comparing the count before and after it, not by expecting an empty table.
  const before = USERS.reduce((total, user) => total + countFor("testimonials", user), 0);
  const res = await post(BASE_URL, null, cleanBody());
  if (res.status !== HTTP_NOT_FOUND) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const after = USERS.reduce((total, user) => total + countFor("testimonials", user), 0);
  return after === before ? null : `${after - before} testimonial row(s) written with the switch off`;
}

async function offMine(): Promise<LegVerdict> {
  const res = await mine(BASE_URL, null);
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const result = JSON.stringify(res.json?.result);
  return result === JSON.stringify({ enabled: false }) ? null : `result ${result}`;
}

async function onSubmit(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_A, cleanBody());
  if (res.status !== HTTP_CREATED) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as { id?: unknown; status?: unknown } | undefined;
  const id = String(result?.id ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) {
    return `id ${JSON.stringify(result?.id)}`;
  }
  if (result?.status !== "submitted") return `status ${JSON.stringify(result?.status)}`;
  const row = runSqlite(`SELECT * FROM testimonials WHERE id = ${sqlLit(id)}`)[0];
  if (row === undefined) return "no stored row for the returned id";
  const expectedHash = createHash("sha256")
    .update(canonicalContent(BODY_A, BYLINE_A, ["ieee485"]))
    .digest("hex");
  const bad = [
    ["tenant_id", row.tenant_id, "ebatt"],
    ["user_id", row.user_id, USER_A],
    ["body", row.body, BODY_A],
    ["byline", row.byline, BYLINE_A],
    ["name_style", row.name_style, "initial"],
    ["company_permission", Number(row.company_permission), 0],
    ["features_ticked", row.features_ticked, '["ieee485"]'],
    ["features_proven", row.features_proven, '["ieee485"]'],
    ["content_sha256", row.content_sha256, expectedHash],
    ["consent_version", row.consent_version, "testimonial-consent@1"],
    ["status", row.status, "submitted"],
    ["github_issue_number", row.github_issue_number, null],
  ].find(([, actual, expected]) => actual !== expected);
  if (bad) return `${bad[0]} ${JSON.stringify(bad[1])} !== ${JSON.stringify(bad[2])}`;
  return /^[0-9a-f]{64}$/.test(String(row.content_sha256)) ? null : "content_sha256 is not 64-hex";
}

async function onOneAtATime(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_A, cleanBody());
  if (res.status !== 409) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const rows = count(`SELECT COUNT(*) AS n FROM testimonials WHERE user_id = ${sqlLit(USER_A)}`);
  return rows === 1 ? null : `${rows} rows for A after the second POST`;
}

async function onClaims(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_B, cleanBody({ body: BODY_CLAIM, featuresTicked: [] }));
  if (res.status !== 422) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const matches = res.json?.error?.details?.matches;
  if (!Array.isArray(matches)) return `matches ${JSON.stringify(matches)}`;
  const compliance = matches.some(
    (match) => (match as { class?: unknown }).class === "compliance",
  );
  if (!compliance) return `no compliance match in ${JSON.stringify(matches).slice(0, 160)}`;
  const rows = count(`SELECT COUNT(*) AS n FROM testimonials WHERE user_id = ${sqlLit(USER_B)}`);
  return rows === 0 ? null : `${rows} rows for B after the refusal`;
}

async function onIneligible(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_C, cleanBody({ featuresTicked: [] }));
  if (res.status !== 403) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const rows = count(`SELECT COUNT(*) AS n FROM testimonials WHERE user_id = ${sqlLit(USER_C)}`);
  return rows === 0 ? null : `${rows} rows for C after the refusal`;
}

interface LiveShape {
  status?: unknown; body?: unknown; byline?: unknown; features?: unknown; showing?: unknown;
}

async function onMineAndWithdraw(): Promise<LegVerdict> {
  const shown = await mine(ON_BASE_URL, SESSION_A);
  if (shown.status !== HTTP_OK) return `mine status ${shown.status}: ${shown.text.slice(0, 160)}`;
  const result = shown.json?.result as Record<string, unknown> | undefined;
  if (result?.enabled !== true) return `enabled ${JSON.stringify(result?.enabled)}`;
  if (result?.eligible !== true) return `eligible ${JSON.stringify(result?.eligible)}`;
  const used = result?.usedFeatures;
  if (!Array.isArray(used) || !used.includes("ieee485")) return `usedFeatures ${JSON.stringify(used)}`;
  const prefill = result?.prefill as { firstName?: unknown; lastInitial?: unknown; company?: unknown } | undefined;
  if (prefill?.firstName !== "Sarah" || prefill.lastInitial !== "K" || prefill.company !== "Meridian Energy") {
    return `prefill ${JSON.stringify(prefill)}`;
  }
  const live = result?.live as LiveShape | undefined;
  if (live?.status !== "submitted") return `live.status ${JSON.stringify(live?.status)}`;
  if (live.body !== BODY_A) return `live.body ${JSON.stringify(live.body)}`;
  if (live.byline !== BYLINE_A) return `live.byline ${JSON.stringify(live.byline)}`;
  if (JSON.stringify(live.features) !== JSON.stringify(["ieee485"])) return `live.features ${JSON.stringify(live.features)}`;
  if (live.showing !== false) return `live.showing ${JSON.stringify(live.showing)}`;

  const before = runSqlite(
    `SELECT * FROM testimonials WHERE user_id = ${sqlLit(USER_A)} ORDER BY submitted_at DESC, rowid DESC LIMIT 1`,
  )[0];
  if (before === undefined) return "A has no submitted row before withdrawal";
  const submittedAt = before.submitted_at;

  const first = await withdraw(ON_BASE_URL, SESSION_A);
  if (first.status !== HTTP_OK) return `first withdraw status ${first.status}: ${first.text.slice(0, 160)}`;
  if (first.json?.result?.withdrawn !== true) return `first withdraw result ${JSON.stringify(first.json?.result)}`;
  const blanked = runSqlite(`SELECT * FROM testimonials WHERE id = ${sqlLit(String(before.id))}`)[0];
  if (blanked === undefined) return "A's row disappeared on withdrawal";
  const stillSet = ["body", "byline", "features_ticked", "features_proven", "content_sha256"]
    .find((column) => blanked[column] !== null);
  if (stillSet) return `${stillSet} is ${JSON.stringify(blanked[stillSet])} after withdrawal`;
  if (blanked.status !== "withdrawn") return `status ${JSON.stringify(blanked.status)} after withdrawal`;
  if (blanked.submitted_at !== submittedAt) return `submitted_at changed to ${JSON.stringify(blanked.submitted_at)}`;

  const second = await withdraw(ON_BASE_URL, SESSION_A);
  if (second.status !== HTTP_OK) return `second withdraw status ${second.status}: ${second.text.slice(0, 160)}`;
  if (second.json?.result?.withdrawn !== false) return `second withdraw result ${JSON.stringify(second.json?.result)}`;

  const after = await mine(ON_BASE_URL, SESSION_A);
  const liveAfter = (after.json?.result as { live?: unknown } | undefined)?.live;
  return liveAfter === null ? null : `mine live after withdrawal ${JSON.stringify(liveAfter)}`;
}

async function onResubmit(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_A, cleanBody());
  if (res.status !== HTTP_CREATED) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const shown = await mine(ON_BASE_URL, SESSION_A);
  const live = (shown.json?.result as { live?: LiveShape } | undefined)?.live;
  return live?.status === "submitted" ? null : `live.status ${JSON.stringify(live?.status)} after resubmission`;
}

function approvedRow(id: string, decidedAt: string, body: string): string {
  return `INSERT INTO testimonials
  (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
   features_proven, content_sha256, consent_version, status, submitted_at, decided_at)
VALUES (${sqlLit(id)}, 'ebatt', ${sqlLit(USER_E)}, ${sqlLit(body)}, ${sqlLit("RA 966 Echo")},
  'initial', 0, ${sqlLit('["ieee485"]')}, ${sqlLit('["ieee485"]')}, ${sqlLit("h")},
  ${sqlLit("testimonial-consent@1")}, 'approved', ${sqlLit("2026-12-09 00:00:00")},
  ${sqlLit(decidedAt)});`;
}

async function onShowing(): Promise<LegVerdict> {
  runSqlite(
    `UPDATE testimonials SET status = 'approved', decided_at = ${sqlLit("2026-12-11 00:00:00")}
      WHERE user_id = ${sqlLit(USER_A)} AND status = 'submitted';`,
  );
  runSqlite([
    approvedRow("ra966-i-old-1", "2026-12-10 23:58:00", "An older approved word one here."),
    approvedRow("ra966-i-old-2", "2026-12-10 23:59:00", "An older approved word two here."),
  ].join("\n"));
  const amongThree = await mine(ON_BASE_URL, SESSION_A);
  const first = (amongThree.json?.result as { live?: LiveShape } | undefined)?.live;
  if (first?.status !== "approved") return `live.status ${JSON.stringify(first?.status)} among three`;
  if (first.showing !== true) return `showing ${JSON.stringify(first.showing)} among three approved`;

  runSqlite([
    approvedRow("ra966-i-new-1", "2026-12-11 00:01:00", "A newer approved word one here."),
    approvedRow("ra966-i-new-2", "2026-12-11 00:02:00", "A newer approved word two here."),
    approvedRow("ra966-i-new-3", "2026-12-11 00:03:00", "A newer approved word three here."),
    approvedRow("ra966-i-new-4", "2026-12-11 00:04:00", "A newer approved word four here."),
    approvedRow("ra966-i-new-5", "2026-12-11 00:05:00", "A newer approved word five here."),
    approvedRow("ra966-i-new-6", "2026-12-11 00:06:00", "A newer approved word six here."),
  ].join("\n"));
  const seventh = await mine(ON_BASE_URL, SESSION_A);
  const second = (seventh.json?.result as { live?: LiveShape } | undefined)?.live;
  return second?.showing === false
    ? null
    : `showing ${JSON.stringify(second?.showing)} as the seventh of nine approved`;
}

async function onLimit(): Promise<LegVerdict> {
  const res = await post(ON_BASE_URL, SESSION_D, cleanBody());
  if (res.status !== 429) return `status ${res.status}: ${res.text.slice(0, 160)}`;
  const rows = count(`SELECT COUNT(*) AS n FROM testimonials WHERE user_id = ${sqlLit(USER_D)}`);
  return rows === 3 ? null : `${rows} rows for D after the refusal`;
}

async function onBrandedHost(): Promise<LegVerdict> {
  const posted = await withHost(
    ON_BASE_URL, "/api/v1/testimonials", BRANDED_HOST, "POST", JSON.stringify(cleanBody()),
  );
  if (posted.status !== HTTP_NOT_FOUND) return `POST status ${posted.status}: ${posted.text.slice(0, 160)}`;
  const shown = await withHost(ON_BASE_URL, "/api/v1/testimonials/mine", BRANDED_HOST, "GET");
  if (shown.status !== HTTP_OK) return `mine status ${shown.status}: ${shown.text.slice(0, 160)}`;
  if (JSON.stringify(parse(shown.text)?.result) !== JSON.stringify({ enabled: false })) {
    return `mine result ${JSON.stringify(parse(shown.text)?.result)}`;
  }
  const withCookie = await withHost(
    ON_BASE_URL, "/api/v1/testimonials/mine", BRANDED_HOST, "GET", undefined, SESSION_A,
  );
  if (withCookie.status !== HTTP_OK) {
    return `mine with a valid cookie status ${withCookie.status}: ${withCookie.text.slice(0, 160)}`;
  }
  return JSON.stringify(parse(withCookie.text)?.result) === JSON.stringify({ enabled: false })
    ? null
    : `mine with a valid cookie result ${JSON.stringify(parse(withCookie.text)?.result)}`;
}

// --- Second instance ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

class OutputBuffer {
  private text = "";
  append(chunk: Buffer): void {
    this.text += chunk.toString("utf8").replace(/\u001b\[[0-9;]*m/g, "");
  }
  tail(): string {
    return this.text.split(/\r?\n/).slice(-TAIL_LINES).join("\n");
  }
}

async function waitReady(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    if (await portOpen(TESTIMONIALS_PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function teardown(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals): void => {
    try { process.kill(-child.pid!, sig); } catch { /* group already gone */ }
  };
  signal("SIGTERM");
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) await sleep(READY_POLL_MS);
  signal("SIGKILL");
}

/** The generated dev config with the switch and a non-existent feedback repo as plain vars. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    TESTIMONIALS_ENABLED: "true",
    GITHUB_FEEDBACK_OWNER: "ra966-invalid",
    GITHUB_FEEDBACK_REPO: "ra966-invalid",
    GITHUB_PAT: "",
  };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

/** The switch is on when an unauthenticated POST answers 401 rather than the off-state 404. */
async function switchReadsTrue(): Promise<number> {
  const res = await post(ON_BASE_URL, null, cleanBody()).catch(() => ({ status: -1 }));
  return res.status;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (await portOpen(TESTIMONIALS_PORT)) {
    return { ok: false, error: `port ${TESTIMONIALS_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(TESTIMONIALS_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) {
    args.push(
      "--var", "TESTIMONIALS_ENABLED:true",
      "--var", "GITHUB_FEEDBACK_OWNER:ra966-invalid",
      "--var", "GITHUB_FEEDBACK_REPO:ra966-invalid",
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-966] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${TESTIMONIALS_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  const status = await switchReadsTrue();
  if (status === HTTP_UNAUTHORIZED) return { ok: true, child, buf };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch did not read true (unauth POST status ${status}, expected ${HTTP_UNAUTHORIZED}):\n${tail}` };
}

async function startOnInstance(): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the second instance: ${errorText(err)}` };
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("966seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      for (const user of USERS) {
        if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(user)}`) !== 1) {
          return `user ${user} was not seeded`;
        }
      }
      for (const user of SESSION_USERS) {
        if (countFor("user_sessions", user) !== 1) return `session for ${user} was not seeded`;
      }
      for (const user of USAGE_USERS) {
        if (countFor("usage_events", user) !== 1) return `usage event for ${user} was not seeded`;
      }
      if (countFor("testimonials", USER_D) !== 3) return "D does not have three withdrawn rows";
      if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)}`) !== 1) {
        return "the branded tenant was not seeded";
      }
      return null;
    } finally {
      cleanup();
    }
  });
  try {
    const leftovers = leftoverFixtures();
    probe.check("966clean", leftovers === 0, `${leftovers} leftover fixture row(s)`);
  } catch (err) {
    probe.fail("966clean", `could not count leftover fixtures: ${errorText(err)}`);
  }
  console.log("[§8.A EBATT-966] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("966a", () => guard(seedError, offNotFound));
    await probe.leg("966b", () => guard(seedError, offMine));
    if (seedError !== null) {
      for (const id of ON_LEGS) probe.fail(id, seedError);
      return;
    }
    const started = await startOnInstance();
    if (!started.ok) {
      for (const id of ON_LEGS) probe.fail(id, started.error);
      return;
    }
    try {
      await probe.leg("966c", onSubmit);
      await probe.leg("966d", onOneAtATime);
      await probe.leg("966e", onClaims);
      await probe.leg("966f", onIneligible);
      await probe.leg("966g", onMineAndWithdraw);
      await probe.leg("966h", onResubmit);
      await probe.leg("966i", onShowing);
      await probe.leg("966j", onLimit);
      await probe.leg("966k", onBrandedHost);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-966] cleanup failed: ${errorText(err)}`); }
    try {
      const leftovers = leftoverFixtures();
      probe.check("966clean", leftovers === 0, `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("966clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-966 testimonials against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-testimonials-submit(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("966main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
