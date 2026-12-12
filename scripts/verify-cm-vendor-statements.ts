/**
 * EBATT-884 §8.A Runtime Acceptance — vendor statements at a fee of zero.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 VENDOR_STATEMENTS_PORT=8796 npx tsx scripts/verify-cm-vendor-statements.ts
 *   npx tsx scripts/verify-cm-vendor-statements.ts --seed-only   # seed/read-back/cleanup, no preview
 *
 * The off-state HTTP legs run on the shared preview (`BASE_URL`). The two cron instances are this
 * probe's own short-lived `wrangler dev --test-scheduled` processes on 8796/inspector 9245, started
 * and torn down sequentially: the shared 8788 preview has no `--test-scheduled`. It seeds only its
 * own ebatt884 rows through scripts/lib/local-d1-sqlite.ts and deletes them in a `finally`. A
 * missing preview, migration, fixture or switch is a FAIL; nothing self-skips and nothing sends
 * `pkill`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PROBE_PORT = Number(process.env.VENDOR_STATEMENTS_PORT ?? "8796");
const PROBE_BASE = `http://localhost:${PROBE_PORT}`;
const INSPECTOR_PORT = "9245";
const TEMP_CONFIG = "wrangler.dev.ebatt884.jsonc";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const SETTLE_MS = 2_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const CRON = "0+5+*+*+*";
const STATEMENT_PARAGRAPH =
  "Each month we show you which of your quotes buyers accepted. eBatt charges no fee on them.";

const ORG_A = "org_ebatt884_a";
const ORG_B = "org_ebatt884_b";
const ORG_USER = "org_ebatt884_user";
const MFR_A = 98841;
const MFR_B = 98842;
const MFR_USER_A = "mu_ebatt884_a";
const MFR_USER_B = "mu_ebatt884_b";
const MFR_SESSION_A = "msess_ebatt884_a";
const MFR_SESSION_B = "msess_ebatt884_b";
const MFR_EMAIL_A = "vendor-a@ebatt884.invalid";
const MFR_EMAIL_B = "vendor-b@ebatt884.invalid";
const OP_ID = "u_ebatt884_op";
const OP_EMAIL = "operator@ebatt884.invalid";
const OP_SESSION = "sess_ebatt884_op";
const USER_ID = "u_ebatt884_user";
const USER_EMAIL = "user@ebatt884.invalid";
const USER_SESSION = "sess_ebatt884_user";
const GENERIC_REF = "q_ebatt884_a";
const REQUEST_REF = "req_ebatt884_a";
const RESPONSE_REF = "resp_ebatt884_a";
const FUTURE = 4_102_444_800; // 2100-01-01 in unix seconds
const VENDOR_LABEL = "EBATT-884 Alpha Vendor";
const REASON = "Wrong quantity";

const probe = createProbe("EBATT-884");

/** The last complete UTC month at run time, the month the notice would name. */
function lastCompleteMonth(now: Date = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1))
    .toISOString()
    .slice(0, 7);
}

const period = lastCompleteMonth();
const epoch = (iso: string): number => Math.floor(Date.parse(iso) / 1000);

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

function authHeaders(cookie: string): Record<string, string> {
  return { cookie, accept: "application/json" };
}

async function call(base: string, path: string, init: RequestInit = {}, cookie?: string): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    {
      ...init,
      headers: {
        ...(cookie === undefined ? {} : authHeaders(cookie)),
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-884 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

const mfrCookie = (session: string): string => `${MFR_SESSION_CONFIG.COOKIE_NAME}=${session}`;
const userCookie = (session: string): string => `${SESSION_CONFIG.COOKIE_NAME}=${session}`;
const oraCookie = (session: string): string => userCookie(session);

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
UPDATE quote_requests SET accepted_response_id = NULL WHERE id = ${sqlLit(REQUEST_REF)};
DELETE FROM statement_notices WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM statement_line_verdicts WHERE quote_ref IN (${sqlLit(GENERIC_REF)}, ${sqlLit(REQUEST_REF)})
   OR vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM quotes WHERE id = ${sqlLit(GENERIC_REF)};
DELETE FROM quote_responses WHERE id = ${sqlLit(RESPONSE_REF)};
DELETE FROM quote_requests WHERE id = ${sqlLit(REQUEST_REF)};
DELETE FROM manufacturer_sessions WHERE id IN (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_SESSION_B)});
DELETE FROM manufacturer_users WHERE id IN (${sqlLit(MFR_USER_A)}, ${sqlLit(MFR_USER_B)});
DELETE FROM manufacturers WHERE id IN (${MFR_A}, ${MFR_B});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OP_ID)}, ${sqlLit(USER_ID)})
   OR org_id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}, ${sqlLit(ORG_USER)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(OP_SESSION)}, ${sqlLit(USER_SESSION)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}, ${sqlLit(ORG_USER)});
DELETE FROM users WHERE id IN (${sqlLit(OP_ID)}, ${sqlLit(USER_ID)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(OP_ID)}, ${sqlLit(OP_EMAIL)}, 1, 'ebatt884.invalid', 'business', 'RA', '884',
   'EBATT-884', 'active', 'ebatt', 'admin'),
       (${sqlLit(USER_ID)}, ${sqlLit(USER_EMAIL)}, 1, 'ebatt884.invalid', 'personal', 'RA', '884',
   'EBATT-884', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_A)}, 'ebatt884-alpha', 'business', ${sqlLit(VENDOR_LABEL)}, NULL),
       (${sqlLit(ORG_B)}, 'ebatt884-beta', 'business', 'EBATT-884 Beta Vendor', NULL),
       (${sqlLit(ORG_USER)}, 'ebatt884-user', 'personal', 'EBATT-884 User workspace', ${sqlLit(USER_ID)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OP_ID)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
       (${sqlLit(USER_ID)}, ${sqlLit(ORG_USER)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(OP_SESSION)}, ${sqlLit(OP_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
          '2026-01-01 00:00:00', 1, 'org_ebatt'),
       (${sqlLit(USER_SESSION)}, ${sqlLit(USER_ID)}, 'ebatt', '2099-01-01T00:00:00.000Z',
          '2026-01-01 00:00:00', 1, ${sqlLit(ORG_USER)});
INSERT INTO manufacturers (id, name, country, org_id)
VALUES (${MFR_A}, 'EBATT-884 Alpha Manufacturer', 'AU', ${sqlLit(ORG_A)}),
       (${MFR_B}, 'EBATT-884 Beta Manufacturer', 'AU', ${sqlLit(ORG_B)});
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_USER_A)}, ${MFR_A}, ${sqlLit(MFR_EMAIL_A)}, 'Alpha', 'admin', 1, 'active'),
       (${sqlLit(MFR_USER_B)}, ${MFR_B}, ${sqlLit(MFR_EMAIL_B)}, 'Beta', 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_USER_A)}, ${FUTURE}, ${epoch("2026-01-01T00:00:00Z")}, 1),
       (${sqlLit(MFR_SESSION_B)}, ${sqlLit(MFR_USER_B)}, ${FUTURE}, ${epoch("2026-01-01T00:00:00Z")}, 1);
INSERT INTO quotes
  (id, seller_org_id, version, status, firmness, valid_until, currency, market_id, tax_name,
   tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor, disclose_supplier)
VALUES (${sqlLit(GENERIC_REF)}, ${sqlLit(ORG_A)}, 1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU',
        'GST', 1000, 1, 12000, 1200, 13200, 1);
UPDATE quotes SET updated_at = ${sqlLit(`${period}-15 10:00:00`)} WHERE id = ${sqlLit(GENERIC_REF)};
INSERT INTO quote_requests (id, user_id, title, source_type, quantity, status)
VALUES (${sqlLit(REQUEST_REF)}, ${sqlLit(USER_ID)}, 'EBATT-884 legacy quote', 'manual', 1, 'completed');
INSERT INTO quote_responses
  (id, quote_request_id, manufacturer_id, battery_snapshot_json, offered_model_name,
   offered_chemistry, offered_capacity_ah, offered_voltage, unit_price_amount, unit_price_currency,
   total_price_amount, quantity_offered, lead_time_days, status, reviewed_at)
VALUES (${sqlLit(RESPONSE_REF)}, ${sqlLit(REQUEST_REF)}, ${MFR_A}, '{}', 'EBATT-884 model', 'LiFePO4',
        100, 48, 200, 'AUD', 200, 1, 30, 'accepted', ${epoch(`${period}-15T10:00:00Z`)});
UPDATE quote_requests SET accepted_response_id = ${sqlLit(RESPONSE_REF)},
       accepted_at = ${epoch(`${period}-15T10:00:00Z`)} WHERE id = ${sqlLit(REQUEST_REF)};`);
}

/** Null when local D1 has every table the seed and legs use, else the detail. */
function preflight(): string | null {
  try {
    const tables = [
      "quotes", "quote_responses", "quote_requests", "manufacturers", "manufacturer_users",
      "manufacturer_sessions", "organisations", "memberships", "users", "user_sessions",
      "statement_line_verdicts", "statement_notices",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("statement_notices") || missing.includes("statement_line_verdicts")) {
      return "vendor-statements tables are absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    if (runSqlite(`SELECT id FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`).length === 0) {
      return "operator organisation org_ebatt is absent";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  const ids = [
    ["users", `id IN (${sqlLit(OP_ID)}, ${sqlLit(USER_ID)})`],
    ["user_sessions", `id IN (${sqlLit(OP_SESSION)}, ${sqlLit(USER_SESSION)})`],
    ["organisations", `id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}, ${sqlLit(ORG_USER)})`],
    ["memberships", `user_id IN (${sqlLit(OP_ID)}, ${sqlLit(USER_ID)}) OR org_id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}, ${sqlLit(ORG_USER)})`],
    ["manufacturers", `id IN (${MFR_A}, ${MFR_B})`],
    ["manufacturer_users", `id IN (${sqlLit(MFR_USER_A)}, ${sqlLit(MFR_USER_B)})`],
    ["manufacturer_sessions", `id IN (${sqlLit(MFR_SESSION_A)}, ${sqlLit(MFR_SESSION_B)})`],
    ["quotes", `id = ${sqlLit(GENERIC_REF)}`],
    ["quote_responses", `id = ${sqlLit(RESPONSE_REF)}`],
    ["quote_requests", `id = ${sqlLit(REQUEST_REF)}`],
    ["statement_line_verdicts", `quote_ref IN (${sqlLit(GENERIC_REF)}, ${sqlLit(REQUEST_REF)})`],
    ["statement_notices", `vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`],
  ] as const;
  return ids.reduce((sum, [table, where]) => sum + count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`), 0);
}

function noticeRows(): number {
  return count(
    `SELECT COUNT(*) AS n FROM statement_notices WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`,
  );
}

// --- Legs ---

async function setupLeg(): Promise<LegVerdict> {
  const generic = count(
    `SELECT COUNT(*) AS n FROM quotes WHERE seller_org_id = ${sqlLit(ORG_A)} AND status = 'accepted' AND substr(updated_at, 1, 7) = ${sqlLit(period)}`,
  );
  const legacy = count(
    `SELECT COUNT(*) AS n FROM quote_responses qr JOIN manufacturers m ON m.id = qr.manufacturer_id
      WHERE m.org_id = ${sqlLit(ORG_A)} AND qr.status = 'accepted'
        AND strftime('%Y-%m', qr.reviewed_at, 'unixepoch') = ${sqlLit(period)}`,
  );
  if (generic !== 1) return `${generic} generic accepted line(s) for A, expected 1`;
  if (legacy !== 1) return `${legacy} legacy accepted line(s) for A, expected 1`;
  return noticeRows() === 0 ? null : `${noticeRows()} notice row(s) after seed`;
}

async function offHttpLeg(): Promise<LegVerdict> {
  const statement = await call(BASE_URL, `/api/v1/vendor/statements?period=${period}`, {}, mfrCookie(MFR_SESSION_A));
  if (statement.status !== HTTP_NOT_FOUND) return `vendor statement GET ${statement.status} with the switch off`;
  const page = await call(BASE_URL, "/vendor/statements", {}, mfrCookie(MFR_SESSION_A));
  if (page.status !== HTTP_NOT_FOUND) return `/vendor/statements ${page.status} with the switch off`;
  const vendors = await call(BASE_URL, "/vendors");
  if (vendors.status !== HTTP_OK) return `/vendors ${vendors.status}`;
  return vendors.text.includes(STATEMENT_PARAGRAPH)
    ? "/vendors states the statement paragraph on the off preview"
    : null;
}

async function offCronLeg(): Promise<LegVerdict> {
  const fired = await call(PROBE_BASE, `/__scheduled?cron=${CRON}`);
  if (fired.status !== HTTP_OK) return `/__scheduled ${fired.status}: ${fired.text.slice(0, 200)}`;
  await sleep(SETTLE_MS);
  return noticeRows() === 0 ? null : `${noticeRows()} notice row(s) written with the switches off`;
}

async function linesLeg(): Promise<LegVerdict> {
  const res = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${period}`, {}, mfrCookie(MFR_SESSION_A));
  if (res.status !== HTTP_OK) return `vendor statement GET ${res.status}: ${res.text.slice(0, 200)}`;
  const lines = (res.json?.result?.lines ?? []) as Array<Record<string, unknown>>;
  if (lines.length !== 2) return `${lines.length} line(s), expected 2`;
  for (const line of lines) {
    if (line.feeMinor !== 0) return `feeMinor ${JSON.stringify(line.feeMinor)} on ${String(line.quoteRef)}`;
  }
  const kinds = lines.map((line) => String(line.quoteKind)).sort();
  if (kinds.join(",") !== "generic,legacy") return `kinds ${kinds.join(",")}`;
  const generic = lines.find((line) => line.quoteKind === "generic");
  const legacy = lines.find((line) => line.quoteKind === "legacy");
  if (generic?.orderValueMinor !== 13200) return `generic orderValueMinor ${JSON.stringify(generic?.orderValueMinor)}`;
  if (legacy?.orderValueMinor !== 20000) return `legacy orderValueMinor ${JSON.stringify(legacy?.orderValueMinor)}`;
  return null;
}

function verdictBody(quoteKind: string, quoteRef: string, verdict: string, reason?: string): string {
  return JSON.stringify({ quoteKind, quoteRef, verdict, ...(reason === undefined ? {} : { reason }) });
}

async function confirmLeg(): Promise<LegVerdict> {
  const res = await call(
    PROBE_BASE,
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: verdictBody("generic", GENERIC_REF, "confirmed") },
    mfrCookie(MFR_SESSION_A),
  );
  if (res.status !== HTTP_OK) return `confirm status ${res.status}: ${res.text.slice(0, 200)}`;
  return res.json?.result?.verdict === "confirmed" ? null : `verdict ${JSON.stringify(res.json?.result?.verdict)}`;
}

async function challengeLeg(): Promise<LegVerdict> {
  const res = await call(
    PROBE_BASE,
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: verdictBody("legacy", REQUEST_REF, "challenged", REASON) },
    mfrCookie(MFR_SESSION_A),
  );
  if (res.status !== HTTP_OK) return `challenge status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result ?? {};
  if (result.verdict !== "challenged") return `verdict ${JSON.stringify(result.verdict)}`;
  return result.reason === REASON ? null : `reason ${JSON.stringify(result.reason)}`;
}

async function validationLeg(): Promise<LegVerdict> {
  const noReason = await call(
    PROBE_BASE,
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: verdictBody("legacy", REQUEST_REF, "challenged") },
    mfrCookie(MFR_SESSION_A),
  );
  if (noReason.status !== HTTP_BAD_REQUEST) return `challenge without a reason ${noReason.status}`;
  const tooLong = await call(
    PROBE_BASE,
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: verdictBody("legacy", REQUEST_REF, "challenged", "a".repeat(1001)) },
    mfrCookie(MFR_SESSION_A),
  );
  return tooLong.status === HTTP_BAD_REQUEST ? null : `1001-character reason ${tooLong.status}`;
}

async function isolationLeg(): Promise<LegVerdict> {
  const bLines = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${period}`, {}, mfrCookie(MFR_SESSION_B));
  if (bLines.status !== HTTP_OK) return `vendor B GET ${bLines.status}`;
  const lines = (bLines.json?.result?.lines ?? []) as unknown[];
  if (lines.length !== 0) return `vendor B sees ${lines.length} line(s)`;
  const write = await call(
    PROBE_BASE,
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: verdictBody("legacy", REQUEST_REF, "confirmed") },
    mfrCookie(MFR_SESSION_B),
  );
  if (write.status !== HTTP_NOT_FOUND) return `vendor B writing A's line returned ${write.status}`;
  const aLines = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${period}`, {}, mfrCookie(MFR_SESSION_A));
  if (aLines.status !== HTTP_OK) return `vendor A re-GET ${aLines.status}`;
  const legacy = ((aLines.json?.result?.lines ?? []) as Array<Record<string, any>>).find(
    (line) => line.quoteKind === "legacy",
  );
  if (legacy?.verdict?.verdict !== "challenged") return `A's legacy verdict ${JSON.stringify(legacy?.verdict?.verdict)}`;
  return legacy?.verdict?.reason === REASON ? null : `A's legacy reason ${JSON.stringify(legacy?.verdict?.reason)}`;
}

async function adminLeg(): Promise<LegVerdict> {
  const res = await call(
    PROBE_BASE,
    `/api/v1/admin/statements?period=${period}`,
    {},
    oraCookie(OP_SESSION),
  );
  if (res.status !== HTTP_OK) return `operator GET ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.text.includes("@")) return "the operator response contains an @";
  const vendors = (res.json?.result?.vendors ?? []) as Array<Record<string, any>>;
  const matches = vendors.filter((entry) => entry.vendorLabel === VENDOR_LABEL);
  if (matches.length !== 1) return `${matches.length} entries labelled ${VENDOR_LABEL}, expected 1`;
  const entry = matches[0];
  const expected = { lines: 2, confirmed: 1, challenged: 1, unanswered: 0, confirmRate: 0.5 };
  for (const [key, value] of Object.entries(expected)) {
    if (entry[key] !== value) return `${key} ${JSON.stringify(entry[key])}, expected ${String(value)}`;
  }
  const reasons = (entry.reasons ?? []) as string[];
  return reasons.length === 1 && reasons[0] === REASON ? null : `reasons ${JSON.stringify(reasons)}`;
}

async function ordinaryUserLeg(): Promise<LegVerdict> {
  const res = await call(
    PROBE_BASE,
    `/api/v1/admin/statements?period=${period}`,
    {},
    oraCookie(USER_SESSION),
  );
  return res.status === HTTP_FORBIDDEN ? null : `ordinary user GET ${res.status}, expected 403`;
}

async function vendorsPageLeg(): Promise<LegVerdict> {
  const res = await call(PROBE_BASE, "/vendors");
  if (res.status !== HTTP_OK) return `/vendors ${res.status}`;
  return res.text.includes(STATEMENT_PARAGRAPH) ? null : "/vendors lacks the statement paragraph with the switch on";
}

async function onCronLeg(): Promise<LegVerdict> {
  const fired = await call(PROBE_BASE, `/__scheduled?cron=${CRON}`);
  if (fired.status !== HTTP_OK) return `/__scheduled ${fired.status}: ${fired.text.slice(0, 200)}`;
  await sleep(SETTLE_MS);
  return noticeRows() === 0
    ? null
    : `${noticeRows()} notice row(s) written with VENDOR_STATEMENT_NOTICES_ENABLED unset`;
}

async function cleanupLeg(): Promise<LegVerdict> {
  const leftover = leftoverFixtures();
  return leftover === 0 ? null : `${leftover} leftover fixture row(s)`;
}

// --- Off/on `wrangler dev` instances ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => { socket.destroy(); resolve(true); });
    socket.once("error", () => resolve(false));
  });
}

async function waitPortClosed(port: number): Promise<void> {
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && (await portOpen(port))) await sleep(READY_POLL_MS);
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
    if (await portOpen(PROBE_PORT)) return true;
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

/** The generated dev config with the switch on and Resend pointed at a closed loopback port. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    VENDOR_STATEMENTS_ENABLED: "true",
    RESEND_API_BASE: "http://127.0.0.1:9",
  };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

interface Started { ok: true; child: ChildProcess }
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(mode: "off" | "on", useVar: boolean): Promise<StartResult> {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (await portOpen(PROBE_PORT)) {
    return { ok: false, error: `port ${PROBE_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(PROBE_PORT), "--inspector-port", INSPECTOR_PORT, "--test-scheduled",
  ];
  if (useVar && mode === "on") {
    args.push(
      "--var", "VENDOR_STATEMENTS_ENABLED:true",
      "--var", "RESEND_API_BASE:http://127.0.0.1:9",
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-884] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${PROBE_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  if (mode === "off") {
    const off = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${period}`, {}, mfrCookie(MFR_SESSION_A)).catch(() => null);
    if (off?.status === HTTP_NOT_FOUND) return { ok: true, child };
  } else {
    const status = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${period}`).catch(() => null);
    if (status?.status === HTTP_UNAUTHORIZED) return { ok: true, child };
  }
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the ${mode} instance was not ready:\n${tail}` };
}

async function startInstance(mode: "off" | "on"): Promise<StartResult> {
  try {
    if (mode === "off") return await attemptInstance("off", true);
    const withVar = await attemptInstance("on", true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance("on", false);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the ${mode} instance: ${errorText(err)}` };
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("884seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const generic = count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(GENERIC_REF)}`);
      if (generic !== 1) return `${generic} seeded generic quote(s), expected 1`;
      return noticeRows() === 0 ? null : `${noticeRows()} notice row(s) after seed`;
    } finally {
      cleanup();
    }
  });
  const leftover = leftoverFixtures();
  if (leftover !== 0) probe.fail("884clean", `${leftover} leftover fixture row(s)`);
  console.log("[§8.A EBATT-884] seed-only: seeded, read back and cleaned up");
}

const ON_LEGS = ["884c", "884d", "884e", "884f", "884g", "884h", "884i", "884j", "884k"];
const ALL_LEGS = ["884setup", "884a", "884b", ...ON_LEGS];

async function runProbe(): Promise<void> {
  let problem = preflight();
  if (problem === null) {
    try {
      seed();
    } catch (err) {
      problem = `seed failed: ${errorText(err)}`;
    }
  }
  if (problem !== null) {
    for (const id of ALL_LEGS) probe.fail(id, problem);
  }
  try {
    if (problem !== null) return;

    await probe.leg("884setup", setupLeg);
    await probe.leg("884a", offHttpLeg);

    const off = await startInstance("off");
    if (!off.ok) {
      probe.fail("884b", off.error);
    } else {
      try {
        await probe.leg("884b", offCronLeg);
      } finally {
        await teardown(off.child);
        await waitPortClosed(PROBE_PORT);
      }
    }

    const on = await startInstance("on");
    if (!on.ok) {
      for (const id of ON_LEGS) probe.fail(id, on.error);
    } else {
      try {
        await probe.leg("884c", linesLeg);
        await probe.leg("884d", confirmLeg);
        await probe.leg("884e", challengeLeg);
        await probe.leg("884f", validationLeg);
        await probe.leg("884g", isolationLeg);
        await probe.leg("884h", adminLeg);
        await probe.leg("884i", ordinaryUserLeg);
        await probe.leg("884j", vendorsPageLeg);
        await probe.leg("884k", onCronLeg);
      } finally {
        await teardown(on.child);
        await waitPortClosed(PROBE_PORT);
      }
    }
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[EBATT-884] cleanup failed: ${errorText(err)}`);
    }
    await probe.leg("884l", cleanupLeg);
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-884 vendor statements against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-cm-vendor-statements(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("884main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
