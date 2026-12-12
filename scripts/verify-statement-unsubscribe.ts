/**
 * EBATT-885 §8.A Runtime Acceptance — the statement-notice unsubscribe link.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 STATEMENT_UNSUBSCRIBE_PORT=8797 \
 *     npx tsx scripts/verify-statement-unsubscribe.ts
 *   npx tsx scripts/verify-statement-unsubscribe.ts --seed-only   # no preview
 *
 * The off-state legs run on the shared preview (`BASE_URL`). The on-state legs run on this probe's
 * own `wrangler dev --test-scheduled` instance on 8797 (inspector 9246) with both statements
 * switches on and Resend pointed at a loopback capture server, so a notice send is observed rather
 * than inferred. The fixed clock (`time=` on the scheduled endpoint) puts the notice run on
 * 2 January 2031, i.e. period 2030-12, far from every other fixture. A's seeded notice is for
 * 2030-11, so the opt-out — not a claim conflict — is what keeps A from being claimed.
 *
 * The probe seeds only its own ebatt885 rows and deletes them in a `finally`. A missing preview,
 * migration or fixture is a FAIL; nothing self-skips.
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

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PROBE_PORT = Number(process.env.STATEMENT_UNSUBSCRIBE_PORT ?? "8797");
const PROBE_BASE = `http://localhost:${PROBE_PORT}`;
const INSPECTOR_PORT = "9246";
const TEMP_CONFIG = "wrangler.dev.ebatt885.jsonc";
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
const HTTP_NOT_FOUND = 404;
const REDIRECT = 303;
const CRON = "0+5+*+*+*";
/** 2 January 2031, 06:00 UTC — the last complete month is 2030-12. */
const NOTICE_TIME = Date.UTC(2031, 0, 2, 6);
const PERIOD = "2030-12";
const SEEDED_PERIOD = "2030-11";

const ORG_A = "org_ebatt885_a";
const ORG_B = "org_ebatt885_b";
const USER_A = "u_ebatt885_a";
const USER_B = "u_ebatt885_b";
const EMAIL_A = "vendor-a@ebatt885.invalid";
const EMAIL_B = "vendor-b@ebatt885.invalid";
const QUOTE_A = "q_ebatt885_a";
const QUOTE_B = "q_ebatt885_b";
const NOTICE_A = "sn_11111111-1111-4111-8111-111111111111";
const UNKNOWN_NOTICE = "sn_00000000-0000-4000-8000-000000000000";
const SEEDED_AT = "2030-11-01T06:00:00.000Z";
const DONE_PATH = "/vendor/statements/unsubscribe?done=1";
const INVALID_PATH = "/vendor/statements/unsubscribe?invalid=1";
const STOP_HEADING = "Stop the emails";
const DONE_SENTENCE = "The monthly statement emails have been stopped.";
const INVALID_SENTENCE = "This link is not valid.";

const probe = createProbe("EBATT-885");

interface Resp {
  status: number;
  text: string;
  headers: Headers;
  location: string | null;
}

interface CapturedEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  idempotencyKey: string | null;
}

interface CaptureState {
  emails: CapturedEmail[];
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

async function call(base: string, path: string, init: RequestInit = {}): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    init,
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-885 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, headers: res.headers, location: res.headers.get("location") };
}

function postForm(base: string, noticeId: string): Promise<Resp> {
  return call(base, "/api/v1/vendor/statements/unsubscribe", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ n: noticeId }).toString(),
    redirect: "manual",
  });
}

/** The `n` column of the first row `sql` returns, as a number (0 when there is no row). */
function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function optOutRows(): number {
  return count(
    `SELECT COUNT(*) AS n FROM statement_notice_optouts WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`,
  );
}

function noticeRows(vendorRef: string, period: string): number {
  return count(
    `SELECT COUNT(*) AS n FROM statement_notices
      WHERE vendor_ref = ${sqlLit(vendorRef)} AND period = ${sqlLit(period)}`,
  );
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM statement_notice_optouts WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM statement_notices WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM quotes WHERE id IN (${sqlLit(QUOTE_A)}, ${sqlLit(QUOTE_B)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)})
   OR org_id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM users WHERE id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(USER_A)}, ${sqlLit(EMAIL_A)}, 1, 'ebatt885.invalid', 'business', 'RA', '885',
        'EBATT-885 Alpha Vendor', 'active', 'ebatt', 'user'),
       (${sqlLit(USER_B)}, ${sqlLit(EMAIL_B)}, 1, 'ebatt885.invalid', 'business', 'RA', '885',
        'EBATT-885 Beta Vendor', 'active', 'ebatt', 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_A)}, 'ebatt885-a', 'business', 'EBATT-885 Alpha Vendor', NULL),
       (${sqlLit(ORG_B)}, 'ebatt885-b', 'business', 'EBATT-885 Beta Vendor', NULL);
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER_A)}, ${sqlLit(ORG_A)}, 'owner', 'all', 1, 'signup'),
       (${sqlLit(USER_B)}, ${sqlLit(ORG_B)}, 'owner', 'all', 1, 'signup');
INSERT INTO quotes
  (id, seller_org_id, version, status, firmness, valid_until, currency, market_id, tax_name,
   tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor, disclose_supplier)
VALUES (${sqlLit(QUOTE_A)}, ${sqlLit(ORG_A)}, 1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU',
        'GST', 1000, 1, 12000, 1200, 13200, 1),
       (${sqlLit(QUOTE_B)}, ${sqlLit(ORG_B)}, 1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU',
        'GST', 1000, 1, 12000, 1200, 13200, 1);
UPDATE quotes SET updated_at = '2030-12-15 10:00:00' WHERE id IN (${sqlLit(QUOTE_A)}, ${sqlLit(QUOTE_B)});
INSERT INTO statement_notices (id, vendor_kind, vendor_ref, vendor_org_id, period, claimed_at, sent_at)
VALUES (${sqlLit(NOTICE_A)}, 'org', ${sqlLit(ORG_A)}, ${sqlLit(ORG_A)}, ${sqlLit(SEEDED_PERIOD)},
        ${sqlLit(SEEDED_AT)}, ${sqlLit(SEEDED_AT)});`);
}

/** Null when local D1 has every table the seed and legs use, else the detail. */
function preflight(): string | null {
  try {
    const tables = [
      "quotes", "organisations", "memberships", "users", "statement_notices",
      "statement_notice_optouts", "tenants",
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
    ["statement_notice_optouts", `vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`],
    ["statement_notices", `vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`],
    ["quotes", `id IN (${sqlLit(QUOTE_A)}, ${sqlLit(QUOTE_B)})`],
    ["memberships", `user_id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}) OR org_id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`],
    ["users", `id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)})`],
    ["organisations", `id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`],
  ] as const;
  return ids.reduce((sum, [table, where]) => sum + count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`), 0);
}

function setupLeg(): LegVerdict {
  for (const org of [ORG_A, ORG_B]) {
    const accepted = count(
      `SELECT COUNT(*) AS n FROM quotes
        WHERE seller_org_id = ${sqlLit(org)} AND status = 'accepted'
          AND substr(updated_at, 1, 7) = ${sqlLit(PERIOD)}`,
    );
    if (accepted !== 1) return `${accepted} accepted quote(s) for ${org}, expected 1`;
  }
  if (noticeRows(ORG_A, SEEDED_PERIOD) !== 1) return "A's seeded 2030-11 notice is missing";
  if (optOutRows() !== 0) return `${optOutRows()} opt-out row(s) after seed`;
  return null;
}

async function offPageLeg(): Promise<LegVerdict> {
  const api = await call(BASE_URL, `/api/v1/vendor/statements?period=${PERIOD}`);
  if (api.status !== HTTP_NOT_FOUND) return `vendor statement GET ${api.status} with the switch off`;
  const page = await call(BASE_URL, `/vendor/statements/unsubscribe?n=${NOTICE_A}`);
  if (page.status !== HTTP_OK) return `unsubscribe page ${page.status}`;
  if (!page.text.includes(STOP_HEADING)) return "the unsubscribe page lacks the stop button copy";
  if (page.text.includes(ORG_A) || page.text.includes(EMAIL_A)) return "the page carries a vendor identifier";
  return optOutRows() === 0 ? null : `${optOutRows()} opt-out row(s) after a GET`;
}

async function offRecordLeg(): Promise<LegVerdict> {
  const res = await postForm(BASE_URL, NOTICE_A);
  if (res.status !== REDIRECT) return `record POST ${res.status}`;
  if (res.location?.endsWith(DONE_PATH) !== true) return `Location ${JSON.stringify(res.location)}`;
  const leaked = [res.text, ...[...res.headers.values()]].find(
    (value) => value.includes("@") || value.includes("org_u_") || value.includes(ORG_A) || value.includes(EMAIL_A),
  );
  if (leaked !== undefined) return "the POST response carries a recipient identifier";
  return optOutRows() === 1 ? null : `${optOutRows()} opt-out row(s) after the POST`;
}

async function offAgainLeg(): Promise<LegVerdict> {
  const res = await postForm(BASE_URL, NOTICE_A);
  if (res.status !== REDIRECT) return `second POST ${res.status}`;
  if (res.location?.endsWith(DONE_PATH) !== true) return `Location ${JSON.stringify(res.location)}`;
  return optOutRows() === 1 ? null : `${optOutRows()} opt-out row(s) after the second POST`;
}

async function offInvalidLeg(): Promise<LegVerdict> {
  const res = await postForm(BASE_URL, UNKNOWN_NOTICE);
  if (res.status !== REDIRECT) return `unknown-id POST ${res.status}`;
  if (res.location?.endsWith(INVALID_PATH) !== true) return `Location ${JSON.stringify(res.location)}`;
  return optOutRows() === 1 ? null : `${optOutRows()} opt-out row(s) after the unknown-id POST`;
}

async function offInvalidPageLeg(): Promise<LegVerdict> {
  const page = await call(BASE_URL, "/vendor/statements/unsubscribe?invalid=1");
  if (page.status !== HTTP_OK) return `invalid page ${page.status}`;
  if (!page.text.includes(INVALID_SENTENCE)) return "the invalid page lacks the invalid sentence";
  const statement = await call(BASE_URL, "/vendor/statements");
  return statement.status === HTTP_NOT_FOUND
    ? null
    : `/vendor/statements ${statement.status} with the switch off`;
}

// --- Capture server and the probe's own instance ---

function startCapture(state: CaptureState): Promise<Server> {
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      const key = request.headers["idempotency-key"];
      const body = parseJson(Buffer.concat(chunks).toString("utf8"));
      state.emails.push({
        to: typeof body?.to === "string" ? body.to : "",
        subject: typeof body?.subject === "string" ? body.subject : "",
        text: typeof body?.text === "string" ? body.text : "",
        html: typeof body?.html === "string" ? body.html : "",
        idempotencyKey: typeof key === "string" ? key : null,
      });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: "ra885-captured" }));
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

/** The generated dev config with both switches on and Resend pointed at the capture server. */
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

interface Started { ok: true; child: ChildProcess }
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
  console.log(`[§8.A EBATT-885] spawning: npx ${args.join(" ")}`);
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
  if (status === HTTP_UNAUTHORIZED) return { ok: true, child };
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

async function onOptoutLegs(): Promise<LegVerdict> {
  runSqlite(`DELETE FROM statement_notice_optouts WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`);
  const page = await call(PROBE_BASE, `/vendor/statements/unsubscribe?n=${NOTICE_A}`);
  if (page.status !== HTTP_OK) return `on page ${page.status}`;
  if (!page.text.includes(STOP_HEADING)) return "the on page lacks the stop button copy";
  if (optOutRows() !== 0) return `${optOutRows()} opt-out row(s) after a GET`;

  const first = await postForm(PROBE_BASE, NOTICE_A);
  if (first.status !== REDIRECT || first.location?.endsWith(DONE_PATH) !== true) {
    return `on record POST ${first.status} ${JSON.stringify(first.location)}`;
  }
  if (optOutRows() !== 1) return `${optOutRows()} opt-out row(s) after the on POST`;

  const again = await postForm(PROBE_BASE, NOTICE_A);
  if (again.status !== REDIRECT || again.location?.endsWith(DONE_PATH) !== true) {
    return `on second POST ${again.status} ${JSON.stringify(again.location)}`;
  }
  if (optOutRows() !== 1) return `${optOutRows()} opt-out row(s) after the on second POST`;

  const invalid = await postForm(PROBE_BASE, UNKNOWN_NOTICE);
  if (invalid.status !== REDIRECT || invalid.location?.endsWith(INVALID_PATH) !== true) {
    return `on unknown-id POST ${invalid.status} ${JSON.stringify(invalid.location)}`;
  }
  return optOutRows() === 1 ? null : `${optOutRows()} opt-out row(s) after the on unknown-id POST`;
}

async function waitFor(predicate: () => Promise<boolean> | boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await sleep(CRON_POLL_MS);
  }
  return await predicate();
}

async function cronLeg(state: CaptureState): Promise<LegVerdict> {
  const query = `cron=${CRON}&time=${NOTICE_TIME}`;
  // The fixed clock only reaches `event.scheduledTime` through miniflare's
  // `/cdn-cgi/local/scheduled` handler, which reads `time` and builds `scheduledTime` from it.
  // Wrangler's `/__scheduled` dev middleware forwards only `{cron}` and drops `time`, so it would
  // run the notice pass at the wall clock (not 2 January 2031) and never claim/send.
  let fired = await call(PROBE_BASE, `/cdn-cgi/local/scheduled?${query}`);
  if (fired.status !== HTTP_OK) {
    fired = await call(PROBE_BASE, `/__scheduled?${query}`);
  }
  if (fired.status !== HTTP_OK) return `scheduled trigger ${fired.status}: ${fired.text.slice(0, 200)}`;

  const ready = await waitFor(() => {
    const claimed = count(
      `SELECT COUNT(*) AS n FROM statement_notices
        WHERE vendor_ref IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}) AND period = ${sqlLit(PERIOD)}
          AND sent_at IS NOT NULL`,
    );
    return state.emails.length > 0 && claimed > 0;
  }, CRON_WAIT_MS);
  if (!ready) return `no captured send and no sent notice within ${CRON_WAIT_MS / 1000}s`;

  if (state.emails.length !== 1) return `${state.emails.length} captured message(s), expected 1`;
  const email = state.emails[0];
  if (email.to !== EMAIL_B) return `the notice was sent to ${JSON.stringify(email.to)}`;
  const linkId = /\/vendor\/statements\/unsubscribe\?n=(sn_[0-9a-f-]+)/.exec(email.text)?.[1];
  if (linkId === undefined) return "the notice lacks the unsubscribe link";
  const claimed = runSqlite(
    `SELECT id FROM statement_notices WHERE vendor_ref = ${sqlLit(ORG_B)} AND period = ${sqlLit(PERIOD)}`,
  )[0]?.id;
  if (linkId !== claimed) return `link id ${linkId} does not match B's claimed id ${JSON.stringify(claimed)}`;
  if (email.idempotencyKey?.endsWith(`/${PERIOD}`) !== true) {
    return `idempotency key ${JSON.stringify(email.idempotencyKey)}`;
  }
  const aNew = noticeRows(ORG_A, PERIOD);
  if (aNew !== 0) return `A has ${aNew} ${PERIOD} notice row(s) — the skip did not precede the claim`;
  const aSeeded = runSqlite(
    `SELECT sent_at FROM statement_notices
      WHERE vendor_ref = ${sqlLit(ORG_A)} AND period = ${sqlLit(SEEDED_PERIOD)}`,
  )[0]?.sent_at;
  return aSeeded === SEEDED_AT ? null : `A's seeded sent_at changed to ${JSON.stringify(aSeeded)}`;
}

async function onPageLeg(): Promise<LegVerdict> {
  const page = await call(PROBE_BASE, `/vendor/statements/unsubscribe?n=${NOTICE_A}`);
  if (page.status !== HTTP_OK) return `on seeded-link page ${page.status}`;
  if (!page.text.includes(STOP_HEADING)) return "the on seeded-link page lacks the stop button copy";
  const done = await call(PROBE_BASE, "/vendor/statements/unsubscribe?done=1");
  return done.status === HTTP_OK && done.text.includes(DONE_SENTENCE)
    ? null
    : `done page ${done.status} lacks the stopped sentence`;
}

// --- Modes ---

const ALL_LEGS = ["885setup", "885a", "885b", "885c", "885d", "885e", "885f", "885g", "885h"];
const ON_LEGS = ["885f", "885g", "885h"];

async function runSeedOnly(): Promise<void> {
  await probe.leg("885seed", async () => {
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
  if (leftover !== 0) probe.fail("885clean", `${leftover} leftover fixture row(s)`);
  console.log("[§8.A EBATT-885] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: CaptureState = { emails: [] };
  let capture: Server | null = null;
  let captureProblem: string | null = null;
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
      for (const id of ALL_LEGS) probe.fail(id, seedProblem);
    } else {
      await probe.leg("885setup", () => Promise.resolve(setupLeg()));
      await probe.leg("885a", offPageLeg);
      await probe.leg("885b", offRecordLeg);
      await probe.leg("885c", offAgainLeg);
      await probe.leg("885d", offInvalidLeg);
      await probe.leg("885e", offInvalidPageLeg);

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
        try {
          await probe.leg("885f", onOptoutLegs);
          await probe.leg("885g", () => cronLeg(state));
          await probe.leg("885h", onPageLeg);
        } finally {
          await teardown(on.child);
          await waitPortClosed(PROBE_PORT);
        }
      }
    }
  } finally {
    let cleanupProblem: string | null = null;
    try {
      cleanup();
    } catch (err) {
      cleanupProblem = `cleanup failed: ${errorText(err)}`;
    }
    await probe.leg("885i", async () => {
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
  console.log(`[§8.A] EBATT-885 statement unsubscribe against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-statement-unsubscribe(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("885main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
