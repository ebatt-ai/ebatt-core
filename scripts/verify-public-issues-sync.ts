/**
 * EBATT-934 §8.A Runtime Acceptance — the GitHub → D1 public-issues sync on a real Workers runtime.
 *
 * Browser-free. Starts its own `wrangler dev --test-scheduled` instance on port 8891 (inspector
 * 9261) from a temporary config derived from the gitignored `wrangler.dev.jsonc`, sharing
 * `.wrangler/state` with the preview. A Node `http` stub on 127.0.0.1:8892 serves the GitHub issues
 * payload; the temporary config points `GITHUB_API_BASE` and `GITHUB_ISSUES_READ_TOKEN` at it.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-public-issues-sync.ts
 *   npx tsx scripts/verify-public-issues-sync.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-5040x` / `FAIL  RA-5040x`; exit 1 on any FAIL or zero legs):
 *   5040a  preflight, five fixture rows read back, stub + instance healthy, GET /features 200.
 *   5040b  operator POST {"full":true}: 3 processed, 3 changed, counts shown/held_security/
 *          held_filter, the redactor's runtime output, the Bearer token and state=all&per_page=100
 *          observed at the stub, and the source watermark advanced.
 *   5040c  a second POST with no body writes nothing: changed 0, the same counts, identical rows.
 *   5040d  the same POST with no session answers 401 and leaves the rows untouched.
 *   5040e  a fourth issue is added and /__scheduled?cron=0+3+*+*+* is fired; RA5040-4 appears and
 *          the first three rows' synced_at values are unchanged.
 *   5040clean  every RA5040 fixture row, the temporary config and both processes are gone.
 *
 * It never self-skips: a missing build, config, migration, fixture or port is a leg FAIL. Failure
 * details name refs, counts and statuses only; never a title, body, reporter email or token. It
 * seeds only its own RA5040 ids and deletes them in a finally.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const PORT = 8891;
const INSPECTOR_PORT = 9261;
const STUB_PORT = 8892;
const TEMP_CONFIG = "wrangler.dev.ebatt934.jsonc";
const WORKER_BASE = `http://localhost:${PORT}`;
const STUB_BASE = `http://127.0.0.1:${STUB_PORT}`;
const TOKEN = "ra5040-not-a-real-token";
const SOURCE = "RA5040";
const PREFIX = "RA5040";
const SESSION = "ra5040-opsess";
const USER = "ra5040-op";
const EMAIL = "ra5040-op@example.test";
const REPORTER_EMAIL = "ra5040.reporter@example.test";
const NOTICE = "2026-01-01T00:00:00.000Z";
const CRON = "0+3+*+*+*";
const OWNER = "ra5040-owner";
const REPO = "ra5040-repo";
const SYNC_PATH = "/api/v1/admin/public-issues/sync";
const DESCRIPTION = "The export button does nothing.";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const FEATURES_READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const CRON_POLL_MS = 500;
const CRON_TIMEOUT_MS = 30_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;

const probe = createProbe("§8.A EBATT-934");

type Row = Record<string, unknown>;

interface Json {
  success?: boolean;
  result?: Record<string, unknown>;
  error?: { type?: string; message?: string };
  metadata?: Record<string, unknown>;
}

interface Resp {
  status: number;
  text: string;
  json: Json | null;
}

interface StubState {
  issues: Record<string, unknown>[];
  requests: { url: string; authorization: string }[];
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
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `§8.A EBATT-934 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

const cookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

const WIDGET_BODY = [
  "| Field | Value |",
  "|-------|-------|",
  "| Type | bug |",
  "| Priority | high |",
  "| Page | /features |",
  `| Reporter | ${REPORTER_EMAIL} |`,
  "| User Agent | ra5040-agent |",
  "",
  "## Description",
  "",
  DESCRIPTION,
  "",
  "## Screenshot",
  "",
  "[Screenshot (admins only)](https://example.test/s.png)",
  "",
  "---",
  "*Submitted via in-app feedback widget*",
].join("\n");

/** The three fixture issues, invented text only: one shown, one security hold, one in-app filter. */
function fixtureIssues(): Record<string, unknown>[] {
  return [
    {
      number: 1,
      title: "Export stalls on the queue",
      body: null,
      state: "closed",
      state_reason: "completed",
      labels: [],
      created_at: "2026-02-01T00:00:00Z",
      closed_at: "2026-02-02T00:00:00Z",
    },
    {
      number: 2,
      title: "Queue stalls on export",
      body: null,
      state: "open",
      state_reason: null,
      labels: [{ name: "security" }],
      created_at: "2026-02-01T00:00:00Z",
      closed_at: null,
    },
    {
      number: 3,
      title: `Broken for ${REPORTER_EMAIL}`,
      body: WIDGET_BODY,
      state: "open",
      state_reason: null,
      labels: [{ name: "source:in-app" }],
      created_at: "2026-02-03T00:00:00Z",
      closed_at: null,
    },
  ];
}

const CLEAN_FOURTH_ISSUE: Record<string, unknown> = {
  number: 4,
  title: "Queue stalls after release",
  body: null,
  state: "closed",
  state_reason: "completed",
  labels: [],
  created_at: "2026-02-04T00:00:00Z",
  closed_at: "2026-02-05T00:00:00Z",
};

// --- Local D1 ---

const rows = (sql: string): Row[] => runSqlite(sql).map((row) => ({ ...row }));
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

function tableExists(name: string): boolean {
  return count(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`) > 0;
}

function fixtureCounts(): Record<string, number> {
  return {
    users: count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(USER)}`),
    memberships: count(
      `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(USER)} AND org_id = 'org_ebatt'`,
    ),
    sessions: count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(SESSION)}`),
    sources: count(`SELECT COUNT(*) AS n FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`),
    issues: count(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${sqlLit(SOURCE)}`),
  };
}

/** Delete only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM public_issues WHERE source = ${sqlLit(SOURCE)};
DELETE FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)};
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION)};
DELETE FROM memberships WHERE user_id = ${sqlLit(USER)};
DELETE FROM users WHERE id = ${sqlLit(USER)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${sqlLit(USER)}, ${sqlLit(EMAIL)}, 'example.test', 'personal', 'RA', '5040', 'active', 'ebatt', 'admin');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER)}, 'org_ebatt', 'admin', 'all', 1, 'operator');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION)}, ${sqlLit(USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', 1);
INSERT INTO public_issue_sources (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
VALUES (${sqlLit(SOURCE)}, ${sqlLit(OWNER)}, ${sqlLit(REPO)}, ${sqlLit(PREFIX)}, ${sqlLit(NOTICE)}, ${sqlInt(1)}, NULL);`);
}

async function preflight(): Promise<string | null> {
  if (!existsSync(join(process.cwd(), ".open-next/worker.js"))) {
    return ".open-next/worker.js is absent — run `npx opennextjs-cloudflare build`";
  }
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return "wrangler.dev.jsonc is absent — run `node scripts/preview-local.mjs --config-only`";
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
  for (const port of [PORT, INSPECTOR_PORT, STUB_PORT]) {
    if (await portOpen(port)) return `port ${port} is already in use; refusing to drive a foreign process`;
  }
  return null;
}

// --- GitHub stub ---

function startStub(state: StubState): Promise<Server> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", STUB_BASE);
    state.requests.push({
      url: url.toString(),
      authorization: String(request.headers.authorization ?? ""),
    });
    if (request.method === "GET" && url.pathname === `/repos/${OWNER}/${REPO}/issues`) {
      response.writeHead(HTTP_OK, { "content-type": "application/json" });
      response.end(JSON.stringify(state.issues));
      return;
    }
    response.writeHead(404, { "content-type": "application/json" });
    response.end(JSON.stringify({ error: "not found" }));
  });
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(STUB_PORT, "127.0.0.1", () => resolve(server));
  });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()));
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
        { retries: 0, timeoutMs: 10_000, label: "§8.A EBATT-934 GET /features" },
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

/** The generated dev config with the GitHub fixture vars; every other key is preserved. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    GITHUB_API_BASE: STUB_BASE,
    GITHUB_ISSUES_READ_TOKEN: TOKEN,
  };
  const path = join(process.cwd(), TEMP_CONFIG);
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  const written = JSON.parse(readFileSync(path, "utf8")) as { vars?: Record<string, string> };
  if (written.vars?.GITHUB_API_BASE !== STUB_BASE || written.vars?.GITHUB_ISSUES_READ_TOKEN !== TOKEN) {
    throw new Error("the temporary config lost the GitHub fixture vars");
  }
  return TEMP_CONFIG;
}

interface Started { child: ChildProcess; buf: OutputBuffer }

async function startInstance(): Promise<Started> {
  if (await portOpen(PORT)) {
    throw new Error(`port ${PORT} is already in use; refusing to drive a foreign process`);
  }
  const config = writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(PORT), "--inspector-port", String(INSPECTOR_PORT), "--test-scheduled",
  ];
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-934] spawning: npx ${args.join(" ")}`);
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

function fixedRows(): Row[] {
  return rows(
    `SELECT ref, synced_at, content_hash, title_public, state, visibility
       FROM public_issues WHERE source = ${sqlLit(SOURCE)} AND ref IN (${sqlLit(`${PREFIX}-1`)}, ${sqlLit(`${PREFIX}-2`)}, ${sqlLit(`${PREFIX}-3`)})
      ORDER BY ref`,
  );
}

function issueByRef(ref: string): Row | undefined {
  return rows(`SELECT * FROM public_issues WHERE ref = ${sqlLit(ref)}`)[0];
}

async function legA(): Promise<LegVerdict> {
  const counts = fixtureCounts();
  if (counts.users !== 1) return `fixture users ${counts.users}`;
  if (counts.memberships !== 1) return `fixture memberships ${counts.memberships}`;
  if (counts.sessions !== 1) return `fixture sessions ${counts.sessions}`;
  if (counts.sources !== 1) return `fixture sources ${counts.sources}`;
  const features = await call("/features");
  if (features.status !== HTTP_OK) return `GET /features ${features.status}: ${slice(features.text)}`;
  return null;
}

async function legB(state: StubState): Promise<LegVerdict> {
  const res = await call(SYNC_PATH, { method: "POST", body: JSON.stringify({ full: true }) }, cookie());
  if (res.status !== HTTP_OK) return `sync ${res.status}: ${slice(res.text)}`;
  const result = res.json?.result ?? {};
  if (res.json?.success !== true) return "envelope success is not true";
  if (result.configured !== true) return "result.configured is not true";
  if (result.failed !== 0) return `result.failed ${String(result.failed)}`;
  if (result.sources !== 1) return `result.sources ${String(result.sources)}`;
  if (result.processed !== 3) return `result.processed ${String(result.processed)}`;
  if (result.changed !== 3) return `result.changed ${String(result.changed)}`;
  const expectedCounts = { shown: 1, held_security: 1, held_filter: 1, held_backlog: 0, hidden_spam: 0 };
  if (JSON.stringify(result.counts) !== JSON.stringify(expectedCounts)) {
    return `counts ${JSON.stringify(result.counts)}`;
  }
  if (!state.requests.some((entry) => entry.authorization === `Bearer ${TOKEN}`)) {
    return "stub saw no Bearer token";
  }
  if (!state.requests.some((entry) => entry.url.includes("state=all") && entry.url.includes("per_page=100"))) {
    return "stub request lacked state=all/per_page=100";
  }
  const one = issueByRef(`${PREFIX}-1`);
  if (one === undefined || one.visibility !== "shown" || one.state !== "Done") {
    return `${PREFIX}-1 ${one === undefined ? "missing" : `${String(one.visibility)}/${String(one.state)}`}`;
  }
  const two = issueByRef(`${PREFIX}-2`);
  if (two === undefined || two.visibility !== "held_security") {
    return `${PREFIX}-2 ${two === undefined ? "missing" : String(two.visibility)}`;
  }
  const three = issueByRef(`${PREFIX}-3`);
  if (three === undefined || three.visibility !== "held_filter") {
    return `${PREFIX}-3 ${three === undefined ? "missing" : String(three.visibility)}`;
  }
  if (!String(three.title_public).includes("[removed]") || String(three.title_public).includes(REPORTER_EMAIL)) {
    return `${PREFIX}-3 title redaction is wrong`;
  }
  if (three.detail_public !== DESCRIPTION) return `${PREFIX}-3 detail is not the Description sentence`;
  if (String(three.detail_public).includes(REPORTER_EMAIL) || String(three.detail_public).includes("/features")) {
    return `${PREFIX}-3 detail carries a metadata value`;
  }
  const source = rows(`SELECT last_synced_at FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`)[0];
  if (source?.last_synced_at === null || source?.last_synced_at === undefined) {
    return "source watermark is NULL";
  }
  return null;
}

async function legC(before: Row[]): Promise<LegVerdict> {
  const res = await call(SYNC_PATH, { method: "POST" }, cookie());
  if (res.status !== HTTP_OK) return `second sync ${res.status}: ${slice(res.text)}`;
  const result = res.json?.result ?? {};
  if (result.changed !== 0) return `second sync changed ${String(result.changed)}`;
  const expectedCounts = { shown: 1, held_security: 1, held_filter: 1, held_backlog: 0, hidden_spam: 0 };
  if (JSON.stringify(result.counts) !== JSON.stringify(expectedCounts)) {
    return `second counts ${JSON.stringify(result.counts)}`;
  }
  return JSON.stringify(fixedRows()) === JSON.stringify(before) ? null : "a stored column changed on the second sync";
}

async function legD(before: Row[]): Promise<LegVerdict> {
  const res = await call(SYNC_PATH, { method: "POST" });
  if (res.status !== HTTP_UNAUTHORIZED) return `anonymous sync ${res.status}: ${slice(res.text)}`;
  return JSON.stringify(fixedRows()) === JSON.stringify(before) ? null : "a stored column changed on the 401";
}

async function legE(state: StubState, before: Row[]): Promise<LegVerdict> {
  state.issues.push({ ...CLEAN_FOURTH_ISSUE });
  const fired = await call(`/__scheduled?cron=${CRON}`);
  if (fired.status !== HTTP_OK) return `/__scheduled ${fired.status}: ${slice(fired.text)}`;
  const deadline = Date.now() + CRON_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const fourth = issueByRef(`${PREFIX}-4`);
    if (fourth !== undefined && fourth.visibility === "shown") {
      return JSON.stringify(fixedRows()) === JSON.stringify(before)
        ? null
        : "the first three rows changed on the nightly sync";
    }
    await sleep(CRON_POLL_MS);
  }
  return `${PREFIX}-4 did not appear within ${CRON_TIMEOUT_MS / 1000}s`;
}

function leftoverFixtures(): number {
  return Object.values(fixtureCounts()).reduce((sum, value) => sum + value, 0);
}

function cleanLeg(): LegVerdict {
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) return `${leftovers} leftover fixture row(s)`;
  if (existsSync(join(process.cwd(), TEMP_CONFIG))) return "the temporary config is still present";
  return null;
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("5040seed", async () => {
    const problem = await preflight();
    if (problem !== null) return problem;
    seed();
    const counts = fixtureCounts();
    if (counts.users !== 1) return `fixture users ${counts.users}`;
    if (counts.memberships !== 1) return `fixture memberships ${counts.memberships}`;
    if (counts.sessions !== 1) return `fixture sessions ${counts.sessions}`;
    if (counts.sources !== 1) return `fixture sources ${counts.sources}`;
    return null;
  });
  try {
    cleanup();
  } catch (err) {
    console.error(`[§8.A EBATT-934] cleanup failed: ${errorText(err)}`);
  }
  let tempRemoved = true;
  try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { tempRemoved = false; }
  if (!tempRemoved) probe.fail("5040clean", "could not remove the temporary config");
  probe.check("5040clean", leftoverFixtures() === 0, `${leftoverFixtures()} leftover fixture row(s)`);
  console.log("[§8.A EBATT-934] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: StubState = { issues: fixtureIssues(), requests: [] };
  const legIds = ["5040a", "5040b", "5040c", "5040d", "5040e"];
  const problem = await preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  if (seedError !== null) {
    for (const id of legIds) probe.fail(id, seedError);
    try { cleanup(); } catch { /* best effort */ }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
    probe.leg("5040clean", async () => cleanLeg());
    return;
  }

  let server: Server | null = null;
  let instance: Started | null = null;
  let anyFailed = false;
  try {
    server = await startStub(state);
    instance = await startInstance();
    const a = await probe.leg("5040a", legA);
    anyFailed = anyFailed || !a;
    const b = await probe.leg("5040b", () => legB(state));
    anyFailed = anyFailed || !b;
    const snapshot = fixedRows();
    const c = await probe.leg("5040c", () => legC(snapshot));
    anyFailed = anyFailed || !c;
    const d = await probe.leg("5040d", () => legD(snapshot));
    anyFailed = anyFailed || !d;
    const e = await probe.leg("5040e", () => legE(state, snapshot));
    anyFailed = anyFailed || !e;
    if (anyFailed) console.error(`[§8.A EBATT-934] wrangler tail:\n${instance.buf.tail()}`);
  } catch (err) {
    const message = errorText(err);
    for (const id of legIds) probe.fail(id, message);
    anyFailed = true;
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[§8.A EBATT-934] cleanup failed: ${errorText(err)}`);
    }
    if (instance !== null) await teardown(instance.child);
    if (server !== null) await closeServer(server);
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
    await probe.leg("5040clean", async () => cleanLeg());
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-934] public-issues sync against ${WORKER_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-public-issues-sync(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("5040main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
