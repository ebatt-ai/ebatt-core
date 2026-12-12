/**
 * EBATT-969 §8.A Runtime Acceptance — publish-on-submission on a real Workers runtime.
 *
 * Browser-free. Starts its own `wrangler dev --test-scheduled` instance on port 8894 (inspector
 * 9264) from a temporary config derived from the gitignored `wrangler.dev.jsonc`, sharing
 * `.wrangler/state` with the preview. A Node `http` stub on 127.0.0.1:8895 serves the GitHub issue
 * creation endpoint; the temporary config points `GITHUB_API_BASE`, `GITHUB_PAT` and the feedback
 * repository at it.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-feedback-publish.ts
 *   npx tsx scripts/verify-feedback-publish.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * Legs (each prints `PASS  RA-5030-...` / `FAIL  RA-5030-...`; exit 1 on any FAIL or zero legs):
 *   5030-seed      the build, dev config, migration and fixture read back; GET /features 200.
 *   5030-clean     a ticked clean report returns the listed RA5030-1 ref and writes the shown row;
 *                  the stub saw exactly that POST, its title/label and the fixture Bearer token.
 *   5030-page      /features/issues?status=all shows the ref, title and state, not the email,
 *                  the description or a second row.
 *   5030-held      an email title returns the unlisted RA5030-2 held_filter row and the page hides it.
 *   5030-notick    the same body without the tick is a 400 validation_error, writes nothing and
 *                  sends no third GitHub request (these are exactly the 3/hour POST budget).
 *   5030-link      the success link is absolute in the served bundle (A6).
 *   5030-cleanup   every RA5030 fixture row, the temporary config and both processes are gone.
 *
 * It never self-skips: a missing build, config, migration, fixture or port is a leg FAIL. It seeds
 * only its own RA5030/ra5030-* ids and deletes them child-first in a finally.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const PORT = 8894;
const INSPECTOR_PORT = 9264;
const STUB_PORT = 8895;
const TEMP_CONFIG = "wrangler.dev.ebatt969.jsonc";
const WORKER_BASE = `http://localhost:${PORT}`;
const STUB_BASE = `http://127.0.0.1:${STUB_PORT}`;
const OWNER = "ra5030-owner";
const REPO = "ra5030-repo";
const SOURCE = "RA5030";
const PREFIX = "RA5030";
const TOKEN = "ra5030-not-a-real-token";
const SESSION = "ra5030-session";
const USER = "RA5030-user";
const EMAIL = "ra5030.reporter@example.test";
const NOTICE = "2026-01-01T00:00:00.000Z";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const FEATURES_READY_TIMEOUT_MS = 60_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const PORT_RELEASE_MS = 500;
const HTTP_OK = 200;
const HTTP_BAD_REQUEST = 400;

const CLEAN = {
  type: "bug",
  title: "Checkout button does nothing",
  description: "Pressing the send button leaves the form open.",
  priority: "medium",
  category: "other",
  pageUrl: "https://ebatt.ai/features",
  publicNoticeAccepted: true,
};
const EMAIL_TITLE = { ...CLEAN, title: `Broken for ${EMAIL}` };

const probe = createProbe("§8.A EBATT-969");

type Row = Record<string, unknown>;

interface Json {
  success?: boolean;
  result?: Record<string, unknown>;
  error?: { type?: string; message?: string };
}

interface Resp {
  status: number;
  text: string;
  json: Json | null;
}

interface StubRequest {
  method: string;
  path: string;
  authorization: string;
  body: string;
}

interface StubState {
  requests: StubRequest[];
  nextIssueNumber: number;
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

function cookie(): string {
  return `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;
}

async function call(path: string, init: RequestInit = {}, withCookie = true): Promise<Resp> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
  };
  if (withCookie) headers.cookie = cookie();
  const res = await probeFetch(
    `${WORKER_BASE}${path}`,
    { ...init, headers },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `§8.A EBATT-969 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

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

export function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES (${sqlLit(USER)}, ${sqlLit(EMAIL)}, 'example.test', 'personal', 'RA', '5030', 'active', 'ebatt', 'user');
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER)}, 'org_ebatt', 'member', 'own', ${sqlInt(0)}, 'signup');
INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(SESSION)}, ${sqlLit(USER)}, 'ebatt', '2099-01-01T00:00:00.000Z', '2026-01-01 00:00:00', ${sqlInt(1)});
INSERT INTO public_issue_sources (source, owner, repo, prefix, notice_live_at, backlog_released, last_synced_at)
VALUES (${sqlLit(SOURCE)}, ${sqlLit(OWNER)}, ${sqlLit(REPO)}, ${sqlLit(PREFIX)}, ${sqlLit(NOTICE)}, ${sqlInt(1)}, NULL);`);
}

function issueByRef(ref: string): Row | undefined {
  return rows(`SELECT * FROM public_issues WHERE ref = ${sqlLit(ref)}`)[0];
}

/** Files at the repo root that could carry a real GITHUB_PAT assignment. */
const TOKEN_FILES = [".dev.vars", ".env", ".env.local"];
const TOKEN_ASSIGNMENT = /^\s*(?:export\s+)?GITHUB_PAT\s*=/m;

function tokenRisk(): string | null {
  if ((process.env.GITHUB_PAT ?? "").trim() !== "") {
    return "GITHUB_PAT is set in the probe environment";
  }
  const hits = TOKEN_FILES.filter((file) => {
    if (!existsSync(file)) return false;
    return TOKEN_ASSIGNMENT.test(readFileSync(file, "utf8"));
  });
  if (hits.length > 0) return `${hits.join(", ")} assigns GITHUB_PAT`;
  return null;
}

async function preflight(): Promise<string | null> {
  if (!existsSync(join(process.cwd(), ".open-next/worker.js"))) {
    return ".open-next/worker.js is absent — run `npx opennextjs-cloudflare build`";
  }
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return "wrangler.dev.jsonc is absent — run `node scripts/preview-local.mjs --config-only`";
  }
  const risk = tokenRisk();
  if (risk !== null) return `refusing to POST — ${risk}`;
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
  for (const port of [PORT, INSPECTOR_PORT, STUB_PORT]) {
    if (await portOpen(port)) return `port ${port} is already in use; refusing to drive a foreign process`;
  }
  return null;
}

// --- GitHub stub ---

function startStub(state: StubState): Promise<Server> {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", STUB_BASE);
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      state.requests.push({
        method: request.method ?? "",
        path: `${url.pathname}${url.search}`,
        authorization: String(request.headers.authorization ?? ""),
        body: Buffer.concat(chunks).toString("utf8"),
      });
      const expected = `/repos/${OWNER}/${REPO}/issues`;
      if (request.method === "POST" && url.pathname === expected) {
        const number = state.nextIssueNumber;
        state.nextIssueNumber += 1;
        response.writeHead(HTTP_OK, { "content-type": "application/json" });
        response.end(
          JSON.stringify({
            number,
            html_url: `https://github.example.test/${OWNER}/${REPO}/issues/${number}`,
          }),
        );
        return;
      }
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ error: "not found" }));
    });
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
    return this.text.split(/\r?\n/).slice(-40).join("\n");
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
        { retries: 0, timeoutMs: 10_000, label: "§8.A EBATT-969 GET /features" },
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
  const config = JSON.parse(json) as { vars?: Record<string, unknown> };
  config.vars = {
    ...(config.vars ?? {}),
    GITHUB_API_BASE: STUB_BASE,
    GITHUB_PAT: TOKEN,
    GITHUB_FEEDBACK_OWNER: OWNER,
    GITHUB_FEEDBACK_REPO: REPO,
  };
  const path = join(process.cwd(), TEMP_CONFIG);
  writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
  const written = JSON.parse(readFileSync(path, "utf8")) as { vars?: Record<string, unknown> };
  const expected: Record<string, string> = {
    GITHUB_API_BASE: STUB_BASE,
    GITHUB_PAT: TOKEN,
    GITHUB_FEEDBACK_OWNER: OWNER,
    GITHUB_FEEDBACK_REPO: REPO,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (written.vars?.[key] !== value) throw new Error(`the temporary config lost ${key}`);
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
  console.log(`[§8.A EBATT-969] spawning: npx ${args.join(" ")}`);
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

async function legSeed(): Promise<LegVerdict> {
  const counts = fixtureCounts();
  if (counts.users !== 1) return `fixture users ${counts.users}`;
  if (counts.memberships !== 1) return `fixture memberships ${counts.memberships}`;
  if (counts.sessions !== 1) return `fixture sessions ${counts.sessions}`;
  if (counts.sources !== 1) return `fixture sources ${counts.sources}`;
  if (counts.issues !== 0) return `fixture issues ${counts.issues} before the first POST`;
  const source = rows(`SELECT prefix, notice_live_at FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`)[0];
  if (source?.prefix !== PREFIX) return `source prefix ${String(source?.prefix)}`;
  if (source?.notice_live_at !== NOTICE) return `source notice_live_at ${String(source?.notice_live_at)}`;
  const user = rows(`SELECT role FROM users WHERE id = ${sqlLit(USER)}`)[0];
  if (user?.role !== "user") return `fixture user role ${String(user?.role)}`;
  const features = await call("/features", {}, false);
  if (features.status !== HTTP_OK) return `GET /features ${features.status}: ${slice(features.text)}`;
  return null;
}

function acceptedPosts(state: StubState): StubRequest[] {
  return state.requests.filter(
    (entry) => entry.method === "POST" && entry.path === `/repos/${OWNER}/${REPO}/issues`,
  );
}

async function legClean(state: StubState): Promise<LegVerdict> {
  const res = await call("/api/v1/feedback", { method: "POST", body: JSON.stringify(CLEAN) });
  if (res.status !== HTTP_OK) return `POST ${res.status}: ${slice(res.text)}`;
  if (res.json?.success !== true) return "envelope success is not true";
  const result = res.json.result ?? {};
  if (result.publicRef !== `${PREFIX}-1`) return `publicRef ${String(result.publicRef)}`;
  if (result.listed !== true) return `listed ${String(result.listed)}`;

  const row = issueByRef(`${PREFIX}-1`);
  if (row === undefined) return `${PREFIX}-1 row is missing`;
  const expected = {
    origin: "in-app",
    state: "Not yet reviewed",
    visibility: "shown",
    title_public: "Checkout button does nothing",
    detail_public: "Pressing the send button leaves the form open.",
  };
  for (const [key, value] of Object.entries(expected)) {
    if (row[key] !== value) return `${PREFIX}-1 ${key}=${String(row[key])}`;
  }

  const posts = acceptedPosts(state);
  if (posts.length !== 1) return `stub saw ${posts.length} accepted POST(s), expected 1`;
  if (posts[0].authorization !== `Bearer ${TOKEN}`) return "stub saw the wrong Authorization header";
  let body: { title?: unknown; labels?: unknown };
  try {
    body = JSON.parse(posts[0].body) as { title?: unknown; labels?: unknown };
  } catch {
    return "stub saw a non-JSON POST body";
  }
  if (body.title !== "[bug] Checkout button does nothing") return `issue title ${String(body.title)}`;
  if (!Array.isArray(body.labels) || !body.labels.includes("source:in-app")) {
    return "issue labels lack source:in-app";
  }
  return null;
}

async function legPage(): Promise<LegVerdict> {
  const res = await call("/features/issues?status=all", {}, false);
  if (res.status !== HTTP_OK) return `page ${res.status}: ${slice(res.text)}`;
  if (!res.text.includes(`${PREFIX}-1`)) return `${PREFIX}-1 is not on the page`;
  if (!res.text.includes('id="RA5030-1"')) return `${PREFIX}-1 has no anchor`;
  if (!res.text.includes("Checkout button does nothing")) return "the title is not on the page";
  if (!res.text.includes("Not yet reviewed")) return "the state is not on the page";
  if (res.text.includes(EMAIL)) return "the page carries the reporter email";
  if (res.text.includes(CLEAN.description)) return "the page carries the description";
  if (res.text.includes(`${PREFIX}-2`)) return `${PREFIX}-2 is already on the page`;
  return null;
}

async function legHeld(state: StubState): Promise<LegVerdict> {
  const res = await call("/api/v1/feedback", { method: "POST", body: JSON.stringify(EMAIL_TITLE) });
  if (res.status !== HTTP_OK) return `POST ${res.status}: ${slice(res.text)}`;
  if (res.json?.success !== true) return "envelope success is not true";
  const result = res.json.result ?? {};
  if (result.publicRef !== `${PREFIX}-2`) return `publicRef ${String(result.publicRef)}`;
  if (result.listed !== false) return `listed ${String(result.listed)}`;

  const row = issueByRef(`${PREFIX}-2`);
  if (row === undefined) return `${PREFIX}-2 row is missing`;
  if (row.visibility !== "held_filter") return `${PREFIX}-2 visibility ${String(row.visibility)}`;
  if (!String(row.title_public).includes("[removed]")) return `${PREFIX}-2 title is not redacted`;
  if (JSON.stringify(row).includes(EMAIL)) return `${PREFIX}-2 carries the reporter email`;

  const page = await call("/features/issues?status=all", {}, false);
  if (page.status !== HTTP_OK) return `second page ${page.status}: ${slice(page.text)}`;
  if (page.text.includes(`${PREFIX}-2`)) return `${PREFIX}-2 is listed`;
  if (page.text.includes(EMAIL)) return "the page carries the reporter email";
  const posts = acceptedPosts(state);
  if (posts.length !== 2) return `stub saw ${posts.length} accepted POST(s), expected 2`;
  return null;
}

async function legNoTick(state: StubState): Promise<LegVerdict> {
  const { publicNoticeAccepted, ...noTick } = CLEAN;
  void publicNoticeAccepted;
  const res = await call("/api/v1/feedback", { method: "POST", body: JSON.stringify(noTick) });
  if (res.status !== HTTP_BAD_REQUEST) return `POST ${res.status}, expected 400: ${slice(res.text)}`;
  if (res.json?.error?.type !== "validation_error") {
    return `error.type ${String(res.json?.error?.type)}`;
  }
  const posts = acceptedPosts(state);
  if (posts.length !== 2) return `stub saw ${posts.length} accepted POST(s), expected still 2`;
  const issues = count(`SELECT COUNT(*) AS n FROM public_issues WHERE source = ${sqlLit(SOURCE)}`);
  if (issues !== 2) return `public_issues count ${issues}, expected 2`;
  return null;
}

const BUILD_DIRS = [".open-next/assets/_next/static/chunks", ".next/static/chunks"];
const LINK_MARKER = "See it on the list";
const PUBLIC_LIST_BASE = "https://ebatt.ai/features/issues#";

/** Relative paths of built chunks containing `marker`, from the first build dir that exists. */
function chunksContaining(marker: string): string[] | null {
  for (const dir of BUILD_DIRS) {
    if (!existsSync(dir)) continue;
    return readdirRecursive(dir, "").filter((rel) =>
      readFileSync(join(dir, rel), "utf8").includes(marker),
    );
  }
  return null;
}

function readdirRecursive(root: string, prefix: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const rel = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) out.push(...readdirRecursive(root, rel));
    else if (entry.name.endsWith(".js")) out.push(rel);
  }
  return out;
}

async function legLink(): Promise<LegVerdict> {
  const chunks = chunksContaining(LINK_MARKER);
  if (chunks === null) return `no build dir among ${BUILD_DIRS.join(", ")} — build the preview first`;
  if (chunks.length === 0) return `0 built chunks contain "${LINK_MARKER}" — refusing to pass vacuously`;
  const nonOk: string[] = [];
  let absolute = 0;
  for (const rel of chunks) {
    const res = await probeFetch(`${WORKER_BASE}/_next/static/chunks/${rel}`, {}, {
      timeoutMs: TIMEOUT_MS,
      retries: 1,
      label: `§8.A EBATT-969 GET ${rel}`,
    });
    if (res.status !== HTTP_OK) {
      nonOk.push(`${rel} -> ${res.status}`);
      continue;
    }
    if (res.text.includes(PUBLIC_LIST_BASE)) absolute += 1;
  }
  if (nonOk.length > 0) return `${nonOk.length} link chunk(s) answered non-200: ${nonOk.slice(0, 3).join(", ")}`;
  if (absolute === 0) return `no served link chunk contains "${PUBLIC_LIST_BASE}"`;
  return null;
}

function leftoverFixtures(): number {
  return Object.values(fixtureCounts()).reduce((sum, value) => sum + value, 0);
}

async function cleanLeg(): Promise<LegVerdict> {
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) return `${leftovers} leftover fixture row(s)`;
  if (existsSync(join(process.cwd(), TEMP_CONFIG))) return "the temporary config is still present";
  await sleep(PORT_RELEASE_MS);
  if (await portOpen(PORT)) return `port ${PORT} is still open`;
  if (await portOpen(STUB_PORT)) return `port ${STUB_PORT} is still open`;
  return null;
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("5030-seed-only", async () => {
    const problem = await preflight();
    if (problem !== null) return problem;
    seed();
    const counts = fixtureCounts();
    if (counts.users !== 1) return `fixture users ${counts.users}`;
    if (counts.memberships !== 1) return `fixture memberships ${counts.memberships}`;
    if (counts.sessions !== 1) return `fixture sessions ${counts.sessions}`;
    if (counts.sources !== 1) return `fixture sources ${counts.sources}`;
    const source = rows(`SELECT prefix, notice_live_at FROM public_issue_sources WHERE source = ${sqlLit(SOURCE)}`)[0];
    if (source?.prefix !== PREFIX) return `source prefix ${String(source?.prefix)}`;
    if (source?.notice_live_at !== NOTICE) return `source notice_live_at ${String(source?.notice_live_at)}`;
    return null;
  });
  try {
    cleanup();
  } catch (err) {
    console.error(`[§8.A EBATT-969] cleanup failed: ${errorText(err)}`);
  }
  try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  probe.check("5030-cleanup", leftoverFixtures() === 0, `${leftoverFixtures()} leftover fixture row(s)`);
  console.log("[§8.A EBATT-969] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const state: StubState = { requests: [], nextIssueNumber: 1 };
  const httpLegIds = ["5030-clean", "5030-page", "5030-held", "5030-notick", "5030-link"];
  const problem = await preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  if (seedError !== null) {
    probe.fail("5030-seed", seedError);
    for (const id of httpLegIds) probe.fail(id, seedError);
    try { cleanup(); } catch { /* best effort */ }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
    await probe.leg("5030-cleanup", cleanLeg);
    return;
  }

  let server: Server | null = null;
  let instance: Started | null = null;
  try {
    server = await startStub(state);
    instance = await startInstance();
    const seeded = await probe.leg("5030-seed", legSeed);
    if (!seeded) {
      for (const id of httpLegIds) probe.fail(id, "5030-seed failed; HTTP legs not run");
    } else {
      await probe.leg("5030-clean", () => legClean(state));
      await probe.leg("5030-page", legPage);
      await probe.leg("5030-held", () => legHeld(state));
      await probe.leg("5030-notick", () => legNoTick(state));
      await probe.leg("5030-link", legLink);
    }
  } catch (err) {
    const message = errorText(err);
    for (const id of ["5030-seed", ...httpLegIds]) {
      probe.fail(id, message);
    }
    if (instance !== null) console.error(`[§8.A EBATT-969] wrangler tail:\n${instance.buf.tail()}`);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[§8.A EBATT-969] cleanup failed: ${errorText(err)}`);
    }
    if (instance !== null) await teardown(instance.child);
    if (server !== null) await closeServer(server);
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
    await probe.leg("5030-cleanup", cleanLeg);
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A EBATT-969] feedback publish against ${WORKER_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-feedback-publish(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("5030main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
