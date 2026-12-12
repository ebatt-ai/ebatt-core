/**
 * EBATT-951 §8.A Runtime Acceptance — the F06 operator controls on a real Workers runtime.
 *
 * Browser-free. Starts its own `wrangler dev` instance on port 8893 (inspector 9263) from the
 * gitignored `wrangler.dev.jsonc`, sharing `.wrangler/state` with the preview. F06 reads no new
 * binding or variable, so there is no temporary config and nothing to remove.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-public-issues-operator.ts
 *   npx tsx scripts/verify-public-issues-operator.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-5050x` / `FAIL  RA-5050x`; exit 1 on any FAIL or zero legs):
 *   5050a  preflight, the fixture reads back, the operator list answers held-first, no cookie is 401.
 *   5050b  the non-operator session is 403 on the list, the row PATCH and the hide POST; no override.
 *   5050c  the hide confirmation GET renders escaped HTML and writes nothing; an unknown ref is 404.
 *   5050d  the hide POST and the row PATCH persist operator_override/detail_shown in D1.
 *   5050e  a term POST stores the term and NULLs every watermark; DELETE removes it.
 *   5050f  a plain PUT NULLs the watermark; an unconfirmed release is 400; a prefix change is 409;
 *          a confirmed release sets backlog_released = 1 and NULLs the watermark.
 *   5050clean  every RA5050 fixture row is gone and the instance is stopped.
 *
 * It never self-skips: a missing build, config, migration, fixture or port is a leg FAIL. Failure
 * details name refs, counts and statuses only; never a title or body. It seeds only its own RA5050
 * ids (every SQL literal goes through sqlLit/sqlInt) and deletes them in a finally.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const PORT = 8893;
const INSPECTOR_PORT = 9263;
const CONFIG = "wrangler.dev.jsonc";
const WORKER_BASE = `http://localhost:${PORT}`;
const LIST_PATH = "/api/v1/admin/public-issues";
const SOURCES_PATH = `${LIST_PATH}/sources`;
const TERMS_PATH = `${LIST_PATH}/terms`;
const SOURCE = "RA5050";
const OWNER = "ra5050-owner";
const REPO = "ra5050-repo";
const PREFIX = "RA5050";
const NOTICE = "2026-01-01T00:00:00.000Z";
const WATERMARK = "2026-01-02T00:00:00.000Z";
const OPERATOR_USER = "RA5050-op";
const OPERATOR_EMAIL = "ra5050-op@example.test";
const OPERATOR_SESSION = "RA5050-opsess";
const PLAIN_USER = "RA5050-user";
const PLAIN_EMAIL = "ra5050-user@example.test";
const PLAIN_SESSION = "RA5050-usersess";
const TERM = "RA5050term";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 120_000;
const FEATURES_READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;

const probe = createProbe("§8.A EBATT-951");

type Row = Record<string, unknown>;
type IssueRef = string;

interface Json {
  success?: boolean;
  result?: Record<string, unknown>;
  error?: { type?: string; message?: string; details?: Record<string, unknown> };
  metadata?: Record<string, unknown>;
}

interface Resp {
  status: number;
  text: string;
  headers: Headers;
  json: Json | null;
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function slice(text: string): string {
  return text.replace(/\s+/g, " ").slice(0, 220);
}

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

async function call(path: string, init: RequestInit = {}, cookie?: string): Promise<Resp> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (cookie !== undefined) headers.cookie = cookie;
  const res = await probeFetch(
    `${WORKER_BASE}${path}`,
    { ...init, headers },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `§8.A EBATT-951 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, headers: res.headers, json: parse(res.text) };
}

const operatorCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${OPERATOR_SESSION}`;
const plainCookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${PLAIN_SESSION}`;

// --- Local D1 ---

const rows = (sql: string): Row[] => runSqlite(sql).map((row) => ({ ...row }));
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

function tableExists(name: string): boolean {
  return count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`) > 0;
}

function fixtureCounts(): Record<string, number> {
  const users = `${sqlLit(OPERATOR_USER)}, ${sqlLit(PLAIN_USER)}`;
  return {
    users: count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${users})`),
    memberships: count(
      `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OPERATOR_USER)} AND org_id = 'org_ebatt'`,
    ),
    sessions: count(
      `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(PLAIN_SESSION)})`,
    ),
    sources: count(`SELECT COUNT(*) AS n FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`),
    issues: count(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${sqlLit(SOURCE)}`),
  };
}

function leftoverFixtures(): number {
  return Object.values(fixtureCounts()).reduce((sum, value) => sum + value, 0)
    + count(`SELECT COUNT(*) AS n FROM redaction_terms WHERE term = ${sqlLit(TERM)}`);
}

function issueByRef(ref: IssueRef): Row | undefined {
  return rows(`SELECT * FROM public_issues WHERE ref = ${sqlLit(ref)}`)[0];
}

function sourceRow(): Row | undefined {
  return rows(`SELECT * FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`)[0];
}

function overrideOf(ref: IssueRef): unknown {
  return issueByRef(ref)?.operator_override ?? null;
}

function termCount(): number {
  return count(`SELECT COUNT(*) AS n FROM redaction_terms WHERE term = ${sqlLit(TERM)}`);
}

function nonNullSourcedWatermarks(): number {
  return count("SELECT COUNT(*) AS n FROM public_issue_sources WHERE last_synced_at IS NOT NULL");
}

function setWatermark(): void {
  runSqlite(
    `UPDATE public_issue_sources SET last_synced_at = ${sqlLit(WATERMARK)} WHERE source = ${sqlLit(SOURCE)}`,
  );
}

/** Delete only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM public_issues WHERE source = ${sqlLit(SOURCE)};
DELETE FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)};
DELETE FROM redaction_terms WHERE term = ${sqlLit(TERM)};
DELETE FROM user_sessions WHERE id IN (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(PLAIN_SESSION)});
DELETE FROM memberships WHERE user_id IN (${sqlLit(OPERATOR_USER)}, ${sqlLit(PLAIN_USER)});
DELETE FROM users WHERE id IN (${sqlLit(OPERATOR_USER)}, ${sqlLit(PLAIN_USER)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${sqlLit(OPERATOR_USER)}, ${sqlLit(OPERATOR_EMAIL)}, 'example.test', 'personal', 'RA', '5050', 'active', 'ebatt', 'admin'),
       (${sqlLit(PLAIN_USER)}, ${sqlLit(PLAIN_EMAIL)}, 'example.test', 'personal', 'RA', '5050', 'active', 'ebatt', 'admin');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(OPERATOR_USER)}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(OPERATOR_SESSION)}, ${sqlLit(OPERATOR_USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1),
       (${sqlLit(PLAIN_SESSION)}, ${sqlLit(PLAIN_USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO public_issue_sources (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
VALUES (${sqlLit(SOURCE)}, ${sqlLit(OWNER)}, ${sqlLit(REPO)}, ${sqlLit(PREFIX)}, ${sqlLit(NOTICE)}, ${sqlInt(0)}, ${sqlLit(WATERMARK)});
INSERT INTO public_issues
  (ref, source, issue_number, kind, origin, area, title_public, detail_public, detail_shown, state,
   visibility, operator_override, opened_at, closed_at, synced_at, content_hash)
VALUES
  (${sqlLit(`${PREFIX}-1`)}, ${sqlLit(SOURCE)}, ${sqlInt(1)}, 'fault', 'internal', NULL,
   'Export stalls on the queue', 'The export button does nothing.', ${sqlInt(0)}, 'Logged', 'shown',
   NULL, '2026-02-01T00:00:00.000Z', NULL, '2026-02-01T00:00:00.000Z', 'ra5050-1'),
  (${sqlLit(`${PREFIX}-2`)}, ${sqlLit(SOURCE)}, ${sqlInt(2)}, 'fault', 'in-app', NULL,
   'Queue stalls <script>alert(1)</script>', NULL, ${sqlInt(0)}, 'Logged', 'held_filter',
   NULL, '2026-02-03T00:00:00.000Z', NULL, '2026-02-03T00:00:00.000Z', 'ra5050-2');`);
}

async function preflight(seedOnly: boolean): Promise<string | null> {
  if (!seedOnly && !existsSync(join(process.cwd(), ".open-next/worker.js"))) {
    return ".open-next/worker.js is absent — run `npx opennextjs-cloudflare build`";
  }
  if (!existsSync(join(process.cwd(), CONFIG))) {
    return `${CONFIG} is absent — run \`node scripts/preview-local.mjs --config-only\``;
  }
  try {
    const required = [
      "public_issue_sources",
      "public_issues",
      "redaction_terms",
      "users",
      "user_sessions",
      "memberships",
      "organisations",
      "tenants",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (count("SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'") === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = rows("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
    if (String(operator[0]?.kind ?? "") !== "operator") {
      return "local D1 lacks the org_ebatt operator organisation";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (!seedOnly) {
    for (const port of [PORT, INSPECTOR_PORT]) {
      if (await portOpen(port)) return `port ${port} is already in use; refusing to drive a foreign process`;
    }
  }
  return null;
}

// --- Second instance ---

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
    if (await portOpen(PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function waitFeaturesReady(): Promise<boolean> {
  const deadline = Date.now() + FEATURES_READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      const res = await probeFetch(
        `${WORKER_BASE}/features`,
        {},
        { retries: 0, timeoutMs: 10_000, label: "§8.A EBATT-951 GET /features" },
      );
      if (res.status === HTTP_OK) return true;
    } catch {
      // The instance is still compiling; poll again until the deadline.
    }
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

interface Started { child: ChildProcess; buf: OutputBuffer }

async function startInstance(): Promise<Started> {
  if (await portOpen(PORT)) {
    throw new Error(`port ${PORT} is already in use; refusing to drive a foreign process`);
  }
  const args = [
    "wrangler", "dev", "-c", CONFIG, "--persist-to", ".wrangler/state",
    "--port", String(PORT), "--inspector-port", String(INSPECTOR_PORT),
  ];
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-951] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    throw new Error(`wrangler dev did not bind :${PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}`);
  }
  if (!(await waitFeaturesReady())) {
    const tail = buf.tail();
    await teardown(child);
    throw new Error(`GET /features did not answer 200 within ${FEATURES_READY_TIMEOUT_MS / 1000}s:\n${tail}`);
  }
  return { child, buf };
}

// --- Legs ---

async function legA(): Promise<LegVerdict> {
  const counts = fixtureCounts();
  const expected: Record<string, [keyof typeof counts, number]> = {
    users: ["users", 2], memberships: ["memberships", 1], sessions: ["sessions", 2],
    sources: ["sources", 1], issues: ["issues", 2],
  };
  for (const [name, [, value]] of Object.entries(expected)) {
    if (counts[name] !== value) return `fixture ${name} ${counts[name]}`;
  }
  const list = await call(LIST_PATH, {}, operatorCookie());
  if (list.status !== HTTP_OK) return `list ${list.status}: ${slice(list.text)}`;
  const listed = list.json?.result?.rows as Row[] | undefined;
  if (listed?.[0]?.ref !== `${PREFIX}-2` || listed?.[1]?.ref !== `${PREFIX}-1`) {
    return `list order ${String(listed?.[0]?.ref)}/${String(listed?.[1]?.ref)}`;
  }
  const anonymous = await call(LIST_PATH);
  if (anonymous.status !== HTTP_UNAUTHORIZED) return `anonymous list ${anonymous.status}`;
  return null;
}

async function legB(): Promise<LegVerdict> {
  const responses: [string, Resp][] = [
    ["list", await call(LIST_PATH, {}, plainCookie())],
    ["patch", await call(`${LIST_PATH}/${PREFIX}-1`, {
      method: "PATCH", body: JSON.stringify({ operatorOverride: "hide" }),
    }, plainCookie())],
    ["hide", await call(`${LIST_PATH}/${PREFIX}-1/hide`, { method: "POST" }, plainCookie())],
  ];
  for (const [label, response] of responses) {
    if (response.status !== HTTP_FORBIDDEN) return `non-operator ${label} ${response.status}`;
  }
  if (overrideOf(`${PREFIX}-1`) !== null || overrideOf(`${PREFIX}-2`) !== null) {
    return "a non-operator request wrote an override";
  }
  return null;
}

async function legC(): Promise<LegVerdict> {
  const page = await call(`${LIST_PATH}/${PREFIX}-2/hide`, {}, operatorCookie());
  if (page.status !== HTTP_OK) return `hide page ${page.status}: ${slice(page.text)}`;
  if (!page.headers.get("content-type")?.includes("text/html")) return "hide page is not HTML";
  if (!page.text.includes(`${PREFIX}-2`)) return "hide page does not name the ref";
  if (!page.text.includes("&lt;script&gt;")) return "hide page did not escape the title";
  if (page.text.includes("<script")) return "hide page contains an unescaped <script";
  if (overrideOf(`${PREFIX}-1`) !== null || overrideOf(`${PREFIX}-2`) !== null) {
    return "the confirmation GET wrote an override";
  }
  const unknown = await call(`${LIST_PATH}/${PREFIX}-404/hide`, {}, operatorCookie());
  if (unknown.status !== HTTP_NOT_FOUND) return `unknown hide ref ${unknown.status}`;
  return null;
}

async function legD(): Promise<LegVerdict> {
  const hidden = await call(`${LIST_PATH}/${PREFIX}-1/hide`, { method: "POST" }, operatorCookie());
  if (hidden.status !== HTTP_OK) return `hide POST ${hidden.status}: ${slice(hidden.text)}`;
  if (overrideOf(`${PREFIX}-1`) !== "hide") return `${PREFIX}-1 did not store hide`;
  const shown = await call(`${LIST_PATH}/${PREFIX}-2`, {
    method: "PATCH", body: JSON.stringify({ operatorOverride: "show" }),
  }, operatorCookie());
  if (shown.status !== HTTP_OK) return `show PATCH ${shown.status}: ${slice(shown.text)}`;
  if (overrideOf(`${PREFIX}-2`) !== "show") return `${PREFIX}-2 did not store show`;
  const detail = await call(`${LIST_PATH}/${PREFIX}-1`, {
    method: "PATCH", body: JSON.stringify({ detailShown: true }),
  }, operatorCookie());
  if (detail.status !== HTTP_OK) return `detail PATCH ${detail.status}: ${slice(detail.text)}`;
  if (Number(issueByRef(`${PREFIX}-1`)?.detail_shown ?? 0) !== 1) return `${PREFIX}-1 did not store detail_shown`;
  return null;
}

async function legE(): Promise<LegVerdict> {
  const saved = await call(TERMS_PATH, {
    method: "POST", body: JSON.stringify({ term: TERM, kind: "abuse" }),
  }, operatorCookie());
  if (saved.status !== HTTP_OK) return `term POST ${saved.status}: ${slice(saved.text)}`;
  if (termCount() !== 1) return "the term was not stored";
  if (nonNullSourcedWatermarks() !== 0) return "a source watermark survived the term write";
  const removed = await call(`${TERMS_PATH}?term=${encodeURIComponent(TERM)}`, {
    method: "DELETE",
  }, operatorCookie());
  if (removed.status !== HTTP_OK) return `term DELETE ${removed.status}: ${slice(removed.text)}`;
  if (removed.json?.result?.removed !== true) return "term DELETE did not report removed";
  if (termCount() !== 0) return "the term row survived the delete";
  return null;
}

function putSource(body: Record<string, unknown>): Promise<Resp> {
  return call(SOURCES_PATH, { method: "PUT", body: JSON.stringify(body) }, operatorCookie());
}

function sourceBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { source: SOURCE, owner: OWNER, repo: REPO, prefix: PREFIX, noticeLiveAt: NOTICE, ...overrides };
}

async function legF(): Promise<LegVerdict> {
  setWatermark();
  const plain = await putSource(sourceBody());
  if (plain.status !== HTTP_OK) return `plain PUT ${plain.status}: ${slice(plain.text)}`;
  if (plain.json?.result?.saved !== true) return "plain PUT did not report saved";
  const afterPlain = sourceRow();
  if (afterPlain?.last_synced_at !== null) return "plain PUT did not NULL the watermark";

  setWatermark();
  const unconfirmed = await putSource(sourceBody({ releaseBacklog: true }));
  if (unconfirmed.status !== HTTP_BAD_REQUEST) return `unconfirmed release ${unconfirmed.status}`;
  const afterUnconfirmed = sourceRow();
  if (Number(afterUnconfirmed?.backlog_released ?? 1) !== 0) return "unconfirmed release set backlog_released";
  if (afterUnconfirmed?.last_synced_at !== WATERMARK) return "unconfirmed release changed the watermark";

  const renamed = await putSource(sourceBody({ prefix: `${PREFIX}X` }));
  if (renamed.status !== HTTP_CONFLICT) return `prefix change ${renamed.status}`;
  if (sourceRow()?.prefix !== PREFIX) return "the prefix change reached D1";

  const released = await putSource(sourceBody({ releaseBacklog: true, securityLabelled: true }));
  if (released.status !== HTTP_OK) return `confirmed release ${released.status}: ${slice(released.text)}`;
  const afterRelease = sourceRow();
  if (Number(afterRelease?.backlog_released ?? 0) !== 1) return "confirmed release did not set backlog_released";
  if (afterRelease?.last_synced_at !== null) return "confirmed release did not NULL the watermark";
  return null;
}

function cleanLeg(): LegVerdict {
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) return `${leftovers} leftover fixture row(s)`;
  return null;
}

async function cleanAndStopped(): Promise<LegVerdict> {
  const rowsLeft = cleanLeg();
  if (rowsLeft !== null) return rowsLeft;
  return (await portOpen(PORT)) ? `port ${PORT} is still open` : null;
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("5050seed", async () => {
    const problem = await preflight(true);
    if (problem !== null) return problem;
    seed();
    const counts = fixtureCounts();
    if (counts.users !== 2 || counts.memberships !== 1 || counts.sessions !== 2) {
      return `fixture users/memberships/sessions ${counts.users}/${counts.memberships}/${counts.sessions}`;
    }
    if (counts.sources !== 1 || counts.issues !== 2) return `fixture sources/issues ${counts.sources}/${counts.issues}`;
    return null;
  });
  try {
    cleanup();
  } catch (err) {
    console.error(`[§8.A EBATT-951] cleanup failed: ${errorText(err)}`);
  }
  await probe.leg("5050clean", cleanAndStopped);
  console.log("[§8.A EBATT-951] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const legIds = ["5050a", "5050b", "5050c", "5050d", "5050e", "5050f"];
  const problem = await preflight(false);
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  if (seedError !== null) {
    for (const id of legIds) probe.fail(id, seedError);
    try { cleanup(); } catch { /* best effort */ }
    await probe.leg("5050clean", cleanAndStopped);
    return;
  }

  let instance: Started | null = null;
  let anyFailed = false;
  try {
    instance = await startInstance();
    const legs: [string, () => Promise<LegVerdict>][] = [
      ["5050a", legA], ["5050b", legB], ["5050c", legC],
      ["5050d", legD], ["5050e", legE], ["5050f", legF],
    ];
    for (const [id, run] of legs) {
      const passed = await probe.leg(id, run);
      anyFailed = anyFailed || !passed;
    }
    if (anyFailed) console.error(`[§8.A EBATT-951] wrangler tail:\n${instance.buf.tail()}`);
  } catch (err) {
    const message = errorText(err);
    for (const id of legIds) probe.fail(id, message);
    anyFailed = true;
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[§8.A EBATT-951] cleanup failed: ${errorText(err)}`);
    }
    if (instance !== null) await teardown(instance.child);
    await probe.leg("5050clean", cleanAndStopped);
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-951] operator controls against ${WORKER_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-public-issues-operator(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("5050main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
