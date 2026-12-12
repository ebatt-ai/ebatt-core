/**
 * EBATT-893 §8.A Runtime Acceptance — retry an unsent monthly statement notice.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-tu-notice-retry.ts
 *   npx tsx scripts/verify-tu-notice-retry.ts --seed-only   # no worker build
 *
 * The probe owns one `wrangler dev --test-scheduled` instance on 8798 (inspector 9247) with both
 * statement switches on and Resend pointed at a loopback capture server that fails the first POST.
 * A fixed clock (2 and 3 January 2032 → period 2031-12) drives the notice through the only dev
 * route that forwards `time` into `event.scheduledTime`:
 * `/cdn-cgi/local/scheduled?cron=0+5+*+*+*&time=<ms>`. `/__scheduled` is never used — it drops
 * `time` and would run the notice at the wall clock.
 *
 * Day 2 fails the send and leaves the row with `sent_at` NULL; day 3 reclaims that same row under
 * its original id and delivers exactly one message; a third run sends nothing. Every id is in the
 * probe's own `tu893` namespace and is deleted in a `finally`. Nothing self-skips: a missing
 * migration, capture, port or non-200 trigger is a FAIL by leg id.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const PROBE_PORT = Number(process.env.NOTICE_RETRY_PORT ?? "8798");
const PROBE_BASE = `http://localhost:${PROBE_PORT}`;
const INSPECTOR_PORT = "9247";
const TEMP_CONFIG = "wrangler.dev.ebatt893.jsonc";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const CRON_WAIT_MS = 30_000;
const CRON_POLL_MS = 500;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const CRON = "0+5+*+*+*";
/** 2 January 2032, 06:00 UTC — the last complete month is 2031-12. */
const DAY_TWO = Date.UTC(2032, 0, 2, 6);
/** 3 January 2032, 06:00 UTC — same period, the next notice day. */
const DAY_THREE = Date.UTC(2032, 0, 3, 6);
const PERIOD = "2031-12";
const ORG = "org_tu893";
const USER = "u_tu893";
const EMAIL = "vendor@tu893.invalid";
const QUOTE = "q_tu893";
const IDEMPOTENCY_KEY = `statement/org/${ORG}/${PERIOD}`;
const NOTICE_SUMMARY = '"event":"cron_statement_notices"';

const probe = createProbe("EBATT-893");

interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string | null;
}

interface CaptureState {
  attempts: number;
  delivered: number;
  emails: CapturedEmail[];
  failNext: number;
}

interface Resp {
  status: number;
  text: string;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function parseJson(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

async function call(base: string, path: string): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    {},
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-893 GET ${path}` },
  );
  return { status: res.status, text: res.text };
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function noticeRow(): Record<string, unknown> | undefined {
  return runSqlite(
    `SELECT * FROM statement_notices WHERE vendor_ref = ${sqlLit(ORG)} AND period = ${sqlLit(PERIOD)}`,
  )[0];
}

function noticeRows(): number {
  return count(
    `SELECT COUNT(*) AS n FROM statement_notices
      WHERE vendor_ref = ${sqlLit(ORG)} AND period = ${sqlLit(PERIOD)}`,
  );
}

function acceptedGenericQuotes(): number {
  return count(
    `SELECT COUNT(*) AS n FROM quotes
      WHERE status = 'accepted' AND substr(updated_at, 1, 7) = ${sqlLit(PERIOD)}`,
  );
}

function acceptedLegacyQuotes(): number {
  return count(
    `SELECT COUNT(*) AS n FROM quote_responses
      WHERE status = 'accepted' AND reviewed_at IS NOT NULL
        AND strftime('%Y-%m', reviewed_at, 'unixepoch') = ${sqlLit(PERIOD)}`,
  );
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM statement_notices WHERE vendor_ref = ${sqlLit(ORG)};
DELETE FROM quotes WHERE id = ${sqlLit(QUOTE)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER)} OR org_id = ${sqlLit(ORG)};
DELETE FROM users WHERE id = ${sqlLit(USER)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(USER)}, ${sqlLit(EMAIL)}, 1, 'tu893.invalid', 'business', 'RA', '893',
        'EBATT-893 retry vendor', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG)}, 'tu893', 'business', 'EBATT-893 retry vendor', NULL);
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER)}, ${sqlLit(ORG)}, 'owner', 'all', 1, 'signup');
INSERT INTO quotes
  (id, seller_org_id, version, status, firmness, valid_until, currency, market_id, tax_name,
   tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor, disclose_supplier)
VALUES (${sqlLit(QUOTE)}, ${sqlLit(ORG)}, 1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU', 'GST',
        1000, 1, 12000, 1200, 13200, 1);
UPDATE quotes SET updated_at = '2031-12-15 10:00:00' WHERE id = ${sqlLit(QUOTE)};`);
}

/** Null when local D1 has every table and tenant the seed and legs use, else the detail. */
function preflight(): string | null {
  try {
    const tables = [
      "users", "organisations", "memberships", "quotes", "statement_notices", "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`;
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'`) === 0) return "tenant ebatt is absent";
    if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`) === 0) {
      return "operator organisation org_ebatt is absent";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  const ids = [
    ["statement_notices", `vendor_ref = ${sqlLit(ORG)}`],
    ["quotes", `id = ${sqlLit(QUOTE)}`],
    ["memberships", `user_id = ${sqlLit(USER)} OR org_id = ${sqlLit(ORG)}`],
    ["users", `id = ${sqlLit(USER)}`],
    ["organisations", `id = ${sqlLit(ORG)}`],
  ] as const;
  return ids.reduce((sum, [table, where]) => sum + count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`), 0);
}

/** The seeded state and the "only one vendor in the run" preflight. */
function setupLeg(): LegVerdict {
  if (count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(QUOTE)} AND status = 'accepted' AND substr(updated_at, 1, 7) = ${sqlLit(PERIOD)}`) !== 1) {
    return `the seeded quote ${QUOTE} is not an accepted ${PERIOD} line`;
  }
  if (noticeRows() !== 0) return `${noticeRows()} ${PERIOD} notice row(s) after seed`;
  if (acceptedGenericQuotes() !== 1) return `${acceptedGenericQuotes()} accepted generic quote(s) for ${PERIOD}, expected 1`;
  if (acceptedLegacyQuotes() !== 0) return `${acceptedLegacyQuotes()} accepted legacy quote(s) for ${PERIOD}, expected 0`;
  return null;
}

// --- Capture server and the probe's own instance ---

function startCapture(state: CaptureState): Promise<Server> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      if (request.method !== "POST" || !(request.url ?? "").split("?")[0].endsWith("/emails")) {
        response.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: "not the capture path" }));
        return;
      }
      state.attempts += 1;
      if (state.failNext > 0) {
        state.failNext -= 1;
        response.writeHead(500, { "content-type": "application/json" }).end(JSON.stringify({ error: "captured failure" }));
        return;
      }
      const key = request.headers["idempotency-key"];
      const body = parseJson(Buffer.concat(chunks).toString("utf8"));
      state.emails.push({
        to: typeof body?.to === "string" ? body.to : "",
        subject: typeof body?.subject === "string" ? body.subject : "",
        text: typeof body?.text === "string" ? body.text : "",
        html: typeof body?.html === "string" ? body.html : "",
        idempotencyKey: typeof key === "string" ? key : null,
      });
      state.delivered += 1;
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "ra893-captured" }));
    });
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve(server));
  });
}

function capturePort(server: Server): number {
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("capture server has no TCP address");
  return address.port;
}

function closeCapture(server: Server): Promise<void> {
  return new Promise((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
}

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
  all(): string {
    return this.text;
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

function writeTempConfig(captureUrl: string): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    VENDOR_STATEMENTS_ENABLED: "true",
    VENDOR_STATEMENT_NOTICES_ENABLED: "true",
    RESEND_API_KEY: "test-key",
    RESEND_API_BASE: captureUrl,
  };
  delete config.vars.LETTER_OF_INTENT_ENABLED;
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
type StartResult = Started | { ok: false; error: string };

/** The on-state instance is ready only when an anonymous vendor request answers 401. */
async function switchOn(): Promise<number> {
  const res = await call(PROBE_BASE, `/api/v1/vendor/statements?period=${PERIOD}`).catch(() => null);
  return res?.status ?? -1;
}

async function attemptInstance(useVar: boolean, captureUrl: string): Promise<StartResult> {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (await portOpen(PROBE_PORT)) {
    return { ok: false, error: `port ${PROBE_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig(captureUrl);
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(PROBE_PORT), "--inspector-port", INSPECTOR_PORT, "--test-scheduled",
  ];
  if (useVar) {
    args.push(
      "--var", "VENDOR_STATEMENTS_ENABLED:true",
      "--var", "VENDOR_STATEMENT_NOTICES_ENABLED:true",
      "--var", "RESEND_API_KEY:test-key",
      "--var", `RESEND_API_BASE:${captureUrl}`,
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-893] spawning: npx ${args.join(" ")}`);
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
  const status = await switchOn();
  if (status === HTTP_UNAUTHORIZED) return { ok: true, child, buf };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch did not read on (anonymous vendor status ${status}, expected 401):\n${tail}` };
}

async function startOnInstance(captureUrl: string): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true, captureUrl);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false, captureUrl);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the on instance: ${errorText(err)}` };
  }
}

// --- On-instance legs ---

async function trigger(time: number): Promise<LegVerdict> {
  const res = await call(PROBE_BASE, `/cdn-cgi/local/scheduled?cron=${CRON}&time=${time}`);
  return res.status === HTTP_OK ? null : `scheduled trigger ${res.status}: ${res.text.slice(0, 200)}`;
}

async function waitFor(predicate: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (predicate()) return true;
    await sleep(CRON_POLL_MS);
  }
  return predicate();
}

function countOccurrences(text: string, needle: string): number {
  return text.split(needle).length - 1;
}

async function firstRunLeg(state: CaptureState, buf: OutputBuffer): Promise<LegVerdict> {
  state.failNext = 1;
  const fired = await trigger(DAY_TWO);
  if (fired !== null) return fired;
  const ready = await waitFor(
    () => state.attempts >= 1 && buf.all().includes('"event":"statement_notice_send_failed"'),
    CRON_WAIT_MS,
  );
  if (!ready) return `no captured send attempt and no send-failed log within ${CRON_WAIT_MS / 1000}s`;
  const row = noticeRow();
  if (row === undefined) return "the claim did not create a statement_notices row";
  if (row.sent_at !== null) return `sent_at is ${JSON.stringify(row.sent_at)}, expected NULL`;
  if (state.attempts !== 1) return `${state.attempts} captured attempt(s), expected 1`;
  if (state.delivered !== 0) return `${state.delivered} delivered message(s), expected 0`;
  const line = buf.all().split(/\r?\n/).find((text) => text.includes('"event":"statement_notice_send_failed"'));
  if (line === undefined) return "the send-failed log line is missing";
  if (!line.includes('"vendorKind":"org"') || !line.includes(`"period":"${PERIOD}"`)) {
    return `the send-failed log line lacks vendorKind/period: ${line.slice(0, 200)}`;
  }
  const leaked = [ORG, EMAIL, "vendorRef"].find((value) => line.includes(value));
  return leaked === undefined ? null : `the send-failed log line carries ${leaked}: ${line.slice(0, 200)}`;
}

async function retryLeg(state: CaptureState): Promise<LegVerdict> {
  const fired = await trigger(DAY_THREE);
  if (fired !== null) return fired;
  const ready = await waitFor(() => noticeRow()?.sent_at != null && state.delivered === 1, CRON_WAIT_MS);
  if (!ready) return `no delivered message and no sent_at within ${CRON_WAIT_MS / 1000}s`;
  if (state.attempts !== 2) return `${state.attempts} captured attempt(s), expected 2`;
  if (state.delivered !== 1) return `${state.delivered} delivered message(s), expected 1`;
  if (noticeRows() !== 1) return `${noticeRows()} notice row(s), expected 1`;
  const email = state.emails[0];
  if (email.to !== EMAIL) return `the notice was sent to ${JSON.stringify(email.to)}`;
  if (email.idempotencyKey !== IDEMPOTENCY_KEY) return `idempotency key ${JSON.stringify(email.idempotencyKey)}`;
  const linkId = /\/vendor\/statements\/unsubscribe\?n=(sn_[0-9a-f-]+)/.exec(email.text)?.[1];
  const storedId = noticeRow()?.id;
  if (linkId === undefined) return "the notice lacks the unsubscribe link";
  return linkId === storedId ? null : `link id ${linkId} does not match the stored row id ${JSON.stringify(storedId)}`;
}

async function thirdRunLeg(state: CaptureState, buf: OutputBuffer): Promise<LegVerdict> {
  const before = countOccurrences(buf.all(), NOTICE_SUMMARY);
  const sentAt = noticeRow()?.sent_at;
  const fired = await trigger(DAY_THREE);
  if (fired !== null) return fired;
  const settled = await waitFor(() => countOccurrences(buf.all(), NOTICE_SUMMARY) > before, CRON_WAIT_MS);
  if (!settled) return `no third cron_statement_notices summary within ${CRON_WAIT_MS / 1000}s`;
  const summaries = buf.all().split(/\r?\n/).filter((line) => line.includes(NOTICE_SUMMARY));
  const last = summaries[summaries.length - 1] ?? "";
  if (!last.includes('"attempted":0') || !last.includes('"sent":0')) {
    return `the third run did not settle at attempted 0/sent 0: ${last.slice(0, 200)}`;
  }
  if (state.delivered !== 1) return `${state.delivered} delivered message(s), expected 1`;
  if (state.attempts !== 2) return `${state.attempts} captured attempt(s), expected 2`;
  if (noticeRows() !== 1) return `${noticeRows()} notice row(s), expected 1`;
  return noticeRow()?.sent_at === sentAt ? null : "the sent_at value changed on the third run";
}

// --- Modes ---

const FULL_LEGS = ["893a", "893b", "893c", "893d", "893e"];
const ON_LEGS = ["893b", "893c", "893d"];

async function runSeedOnly(): Promise<void> {
  await probe.leg("893seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      return setupLeg();
    } finally {
      cleanup();
    }
  });
  const leftover = leftoverFixtures();
  if (leftover !== 0) probe.fail("893clean", `${leftover} leftover fixture row(s)`);
  console.log("[§8.A EBATT-893] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: CaptureState = { attempts: 0, delivered: 0, emails: [], failNext: 0 };
  let capture: Server | null = null;
  let captureProblem: string | null = null;
  let started: Started | null = null;
  let seedProblem = preflight();
  if (seedProblem === null) {
    try {
      seed();
    } catch (err) {
      seedProblem = `seed failed: ${errorText(err)}`;
    }
  }

  try {
    if (seedProblem !== null) {
      for (const id of FULL_LEGS) probe.fail(id, seedProblem);
    } else {
      await probe.leg("893a", () => Promise.resolve(setupLeg()));
      try {
        capture = await startCapture(state);
      } catch (err) {
        captureProblem = `capture server failed: ${errorText(err)}`;
      }
      const captureUrl = capture === null ? "" : `http://127.0.0.1:${capturePort(capture)}`;
      const on = captureProblem === null
        ? await startOnInstance(captureUrl)
        : { ok: false as const, error: captureProblem };
      if (!on.ok) {
        for (const id of ON_LEGS) probe.fail(id, on.error);
      } else {
        started = { ok: true, child: on.child, buf: on.buf };
        try {
          await probe.leg("893b", () => firstRunLeg(state, on.buf));
          await probe.leg("893c", () => retryLeg(state));
          await probe.leg("893d", () => thirdRunLeg(state, on.buf));
        } finally {
          await teardown(on.child);
          await waitPortClosed(PROBE_PORT);
        }
      }
    }
  } finally {
    if (started !== null) await teardown(started.child);
    let cleanupProblem: string | null = null;
    try {
      cleanup();
    } catch (err) {
      cleanupProblem = `cleanup failed: ${errorText(err)}`;
    }
    await probe.leg("893e", async () => {
      if (cleanupProblem !== null) return cleanupProblem;
      const leftover = leftoverFixtures();
      return leftover === 0 ? null : `${leftover} leftover fixture row(s)`;
    });
    if (capture !== null) {
      try { await closeCapture(capture); } catch { /* already closed */ }
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-893 statement-notice retry on ${PROBE_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-tu-notice-retry(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("893main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
