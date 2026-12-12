/**
 * EBATT-926 §8.A Runtime Acceptance — saved signed-in chats, the org-scoped
 * resume list (#3089) and the unreadable-URL project surface (#3090).
 * Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-save-every-chat
 *   BASE_URL=http://localhost:8788 RA926_BROWSER=1 npm run verify -- assistant-save-every-chat
 *   npx tsx scripts/verify-assistant-save-every-chat.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra926 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them in
 * a finally. It refuses a non-local BASE_URL before any SQL. Every request sends `Host: ebatt.ai`
 * (node:http; WHATWG fetch cannot set Host) so the seeded session resolves to the ebatt tenant.
 *
 *   USER_1  role user, owner with project_access 'own' in orgs A and B, session acts in B, holds an
 *           EMPTY org-A default, so its project list contains only its own rows (RA-926d)
 *   USER_2  role user, owner with project_access 'all' in orgs A and B, session acts in B, has an
 *           active thread on a project in each org (only org B's is visible) and a seeded assistant
 *           message to vote on
 *
 * Legs (each prints `PASS  RA-926…` / `FAIL  RA-926…`; exit 1 on any FAIL):
 *   RA-926a     POST ensure-default as USER_1 returns an org-B project; local D1 shows it is_default=1,
 *               the org-A default is_default=0 and archived (it was empty).
 *   RA-926b     GET threads/recent as USER_2 returns only the org-B thread; GET the org-A project 404s.
 *   RA-926c     GET threads/active?projectId=<org B> returns the seeded thread; POST feedback
 *               {vote:1,qualifier:"other"} 2xx; a bounded D1 poll finds it; the thread read returns it.
 *   RA-926d     after RA-926a, GET projects lists the empty org-B default with isDefault and isDraft
 *               true and total 1; after system_voltage_v=48 it stays listed with isDraft false.
 *   RA-926z     cleanup leaves none of the probe's rows behind.
 *   RA-926B1–B5 opt-in Chromium legs (RA926_BROWSER=1). Unset prints one NOTE per leg; a launch
 *               failure FAILs every browser leg — it never skips.
 */
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const BASE = new URL(BASE_URL);
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER = process.env.RA926_BROWSER === "1";
const EBATT_HOST = "ebatt.ai";
const TENANT = "ebatt";
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const TIMEOUT_MS = 20_000;
const BROWSER_TIMEOUT_MS = 30_000;
const POLL_MS = 100;
const POLL_MAX_MS = 5_000;
const HTTP_UNKNOWN = 0;
const FUTURE = "2099-01-01T00:00:00.000Z";
const MODEL_ID = "ra926-model";
const DEFAULT_NAME = "My First Battery Project"; // mirrors DEFAULT_PROJECT_NAME (draft-project.ts)
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

const probe = createProbe("EBATT-926");
let seeded = false;
let ensuredProjectId: string | null = null;

interface UserFixture {
  readonly id: string;
  readonly email: string;
  readonly sessionId: string;
}

const USER_1: UserFixture = {
  id: "ra926-user-1",
  email: "ra926-u1@e2e.invalid",
  sessionId: "ra926-session-1",
};
const USER_2: UserFixture = {
  id: "ra926-user-2",
  email: "ra926-u2@e2e.invalid",
  sessionId: "ra926-session-2",
};
const USERS = [USER_1, USER_2] as const;

const ORG_A = "ra926-org-a";
const ORG_B = "ra926-org-b";
const U1_ORGA_DEFAULT = "ra926-u1-orga-default";
const PROJECT_A = "ra926-proj-a";
const PROJECT_B = "ra926-proj-b";
const THREAD_A = "ra926-thread-a";
const THREAD_B = "ra926-thread-b";
const MSG_A_USER = "ra926-msg-a-user";
const MSG_A_ASSIST = "ra926-msg-a-assist";
const MSG_B_USER = "ra926-msg-b-user";
const MSG_B_ASSIST = "ra926-msg-b-assist";

const userIds = (): string => USERS.map((u) => sqlLit(u.id)).join(", ");
const sessionIds = (): string => USERS.map((u) => sqlLit(u.sessionId)).join(", ");
const messageIds = (): string =>
  [MSG_A_USER, MSG_A_ASSIST, MSG_B_USER, MSG_B_ASSIST].map(sqlLit).join(", ");
const orgIds = (): string => `${sqlLit(ORG_A)}, ${sqlLit(ORG_B)}`;

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  try {
    const hostname = new URL(BASE_URL).hostname;
    return LOCAL_HOSTS.has(hostname)
      ? null
      : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
}

/** The local-D1 rows the probe depends on. */
function localD1Problem(): string | null {
  try {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    const operator = runSqlite(
      `SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`,
    );
    if (operator.length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

interface CallOptions {
  body?: unknown;
  session?: string;
}

/** One request with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(method: "GET" | "POST", path: string, opts: CallOptions = {}): Promise<HostResponse> {
  const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "user-agent": "ebatt-ra-926-probe",
  };
  if (payload !== undefined) {
    headers["content-type"] = "application/json";
    headers["content-length"] = String(Buffer.byteLength(payload));
  }
  if (opts.session) headers.cookie = `${SESSION_COOKIE}=${opts.session}`;

  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: BASE.hostname,
        port: BASE.port || undefined,
        path,
        method,
        headers,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          resolve({ status: res.statusCode ?? HTTP_UNKNOWN, raw, json: parseJson(raw) });
        });
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () =>
      req.destroy(new Error(`EBATT-926 ${method} ${path} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

function resultOf(res: HostResponse): Record<string, unknown> {
  const result = res.json?.result;
  return typeof result === "object" && result !== null
    ? (result as Record<string, unknown>)
    : {};
}

function projectsOf(res: HostResponse): Array<Record<string, unknown>> {
  const projects = resultOf(res).projects;
  return Array.isArray(projects)
    ? projects.filter((p): p is Record<string, unknown> => typeof p === "object" && p !== null)
    : [];
}

function asRecords(value: unknown): Array<Record<string, unknown>> {
  return Array.isArray(value)
    ? value.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
}

/** Polls local D1 every 100 ms for up to 5 s until `want` holds. */
async function pollFor(
  sql: string,
  want: (rows: Array<Record<string, unknown>>) => boolean,
  label: string,
): Promise<LegVerdict> {
  const deadline = Date.now() + POLL_MAX_MS;
  let last: Array<Record<string, unknown>> = [];
  for (;;) {
    last = runSqlite(sql);
    if (want(last)) return null;
    if (Date.now() >= deadline) return `${label}: last ${JSON.stringify(last)}`;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM ai_message_feedback WHERE user_id IN (${userIds()});
DELETE FROM ai_messages WHERE thread_id IN (SELECT id FROM ai_threads WHERE user_id IN (${userIds()}));
DELETE FROM ai_threads WHERE user_id IN (${userIds()});
DELETE FROM project_contexts WHERE user_id IN (${userIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE user_id IN (${userIds()});
DELETE FROM users WHERE id IN (${userIds()});
DELETE FROM organisations WHERE id IN (${orgIds()});`);
}

/** Delete-then-insert the two orgs, users, sessions, memberships, projects, threads and messages. */
function seed(): void {
  cleanup();

  const orgs = `INSERT INTO organisations (id, slug, kind, name) VALUES
  (${sqlLit(ORG_A)}, ${sqlLit(ORG_A)}, 'business', 'RA 926 Org A'),
  (${sqlLit(ORG_B)}, ${sqlLit(ORG_B)}, 'business', 'RA 926 Org B');`;

  const users = USERS.map(
    (u) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(u.id)}, ${sqlLit(u.email)}, 1, 'e2e.invalid', 'business',
   'RA', '926', 'active', ${sqlLit(TENANT)}, 'user');`,
  ).join("\n");

  const sessions = USERS.map(
    (u) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(u.sessionId)}, ${sqlLit(u.id)}, ${sqlLit(TENANT)}, ${sqlLit(FUTURE)},
   '2026-01-01 00:00:00', 1, ${sqlLit(ORG_B)});`,
  ).join("\n");

  // USER_1 holds 'own' access so its project list contains only its own rows; RA-926d's before
  // total is then exactly its hidden draft, and USER_2's org-B project never leaks in. USER_2 holds
  // 'all' so the org-scoped project and thread that RA-926b/RA-926c exercise stay visible.
  const access = (u: UserFixture): string => (u.id === USER_1.id ? "own" : "all");
  const memberships = USERS.flatMap((u) =>
    [ORG_A, ORG_B].map(
      (org) => `INSERT INTO memberships
  (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(u.id)}, ${sqlLit(org)}, 'owner', ${sqlLit(access(u))}, 1, 'operator');`,
    ),
  ).join("\n");

  // USER_1's org-A default has every content column at its default, so DRAFT_IS_EMPTY_SQL
  // holds and claimDefault archives it when the acting org moves to B.
  const projects = `INSERT INTO project_contexts
  (id, tenant_id, user_id, name, org_id, is_default)
VALUES
  (${sqlLit(U1_ORGA_DEFAULT)}, ${sqlLit(TENANT)}, ${sqlLit(USER_1.id)},
   ${sqlLit(DEFAULT_NAME)}, ${sqlLit(ORG_A)}, 1),
  (${sqlLit(PROJECT_A)}, ${sqlLit(TENANT)}, ${sqlLit(USER_2.id)},
   'RA 926 Org A project', ${sqlLit(ORG_A)}, 0),
  (${sqlLit(PROJECT_B)}, ${sqlLit(TENANT)}, ${sqlLit(USER_2.id)},
   'RA 926 Org B project', ${sqlLit(ORG_B)}, 0);`;

  const threads = `INSERT INTO ai_threads
  (id, tenant_id, user_id, project_context_id, status, total_turns, last_message_at, created_at)
VALUES
  (${sqlLit(THREAD_A)}, ${sqlLit(TENANT)}, ${sqlLit(USER_2.id)}, ${sqlLit(PROJECT_A)},
   'active', 2, unixepoch() - 60, unixepoch() - 120),
  (${sqlLit(THREAD_B)}, ${sqlLit(TENANT)}, ${sqlLit(USER_2.id)}, ${sqlLit(PROJECT_B)},
   'active', 2, unixepoch(), unixepoch() - 60);`;

  const content = (text: string): string =>
    sqlLit(JSON.stringify([{ type: "text", text }]));
  const messages = `INSERT INTO ai_messages
  (id, thread_id, turn_index, role, content_json, model_id)
VALUES
  (${sqlLit(MSG_A_USER)}, ${sqlLit(THREAD_A)}, ${sqlInt(0)}, 'user', ${content("Org A question")}, NULL),
  (${sqlLit(MSG_A_ASSIST)}, ${sqlLit(THREAD_A)}, ${sqlInt(1)}, 'assistant', ${content("Org A answer")}, ${sqlLit(MODEL_ID)}),
  (${sqlLit(MSG_B_USER)}, ${sqlLit(THREAD_B)}, ${sqlInt(0)}, 'user', ${content("Org B question")}, NULL),
  (${sqlLit(MSG_B_ASSIST)}, ${sqlLit(THREAD_B)}, ${sqlInt(1)}, 'assistant', ${content("Org B answer")}, ${sqlLit(MODEL_ID)});`;

  runSqlite(`${orgs}\n${users}\n${sessions}\n${memberships}\n${projects}\n${threads}\n${messages}`);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["organisations", 2, `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${orgIds()})`],
    ["users", 2, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 2, `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()}) AND acting_org_id = ${sqlLit(ORG_B)}`],
    ["memberships", 4, `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["projects", 3, `SELECT COUNT(*) AS n FROM project_contexts WHERE user_id IN (${userIds()})`],
    ["threads", 2, `SELECT COUNT(*) AS n FROM ai_threads WHERE user_id IN (${userIds()})`],
    ["messages", 4, `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  const statements = [
    `SELECT COUNT(*) AS n FROM organisations WHERE id IN (${orgIds()})`,
    `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM user_sessions WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM project_contexts WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM ai_threads WHERE user_id IN (${userIds()})`,
    `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`,
    `SELECT COUNT(*) AS n FROM ai_message_feedback WHERE user_id IN (${userIds()})`,
  ];
  return statements.reduce((sum, sql) => sum + count(sql), 0);
}

/** Deleting in a finally must never mask the leg's own failure. */
function safeCleanup(): void {
  if (!seeded) return;
  try {
    cleanup();
    seeded = false;
  } catch (err) {
    console.error(`EBATT-926 cleanup failed: ${errorText(err)}`);
  }
}

async function legEnsureDefault(): Promise<LegVerdict> {
  const res = await call("POST", "/api/v1/project-context/ensure-default", {
    session: USER_1.sessionId,
  });
  if (res.status !== 200) {
    return `POST ensure-default as USER_1 status ${res.status}: ${res.raw.slice(0, 200)}`;
  }
  const id = resultOf(res).id;
  if (typeof id !== "string" || id.length === 0) {
    return `ensure-default result.id ${JSON.stringify(id)}`;
  }
  ensuredProjectId = id;

  const created = runSqlite(
    `SELECT org_id, is_default FROM project_contexts WHERE id = ${sqlLit(id)}`,
  );
  if (created.length !== 1) return `ensure-default id ${id} is not in local D1`;
  if (created[0].org_id !== ORG_B) {
    return `ensure-default row org ${String(created[0].org_id)}, expected ${ORG_B}`;
  }
  if (created[0].is_default !== 1) {
    return `ensure-default row is_default ${String(created[0].is_default)}, expected 1`;
  }

  const old = runSqlite(
    `SELECT is_default, archived_at FROM project_contexts WHERE id = ${sqlLit(U1_ORGA_DEFAULT)}`,
  );
  if (old.length !== 1) return `seeded org-A default ${U1_ORGA_DEFAULT} is missing`;
  if (old[0].is_default !== 0) {
    return `org-A default is_default ${String(old[0].is_default)}, expected 0`;
  }
  if (old[0].archived_at === null) return "the empty org-A default was not archived";
  return null;
}

async function legOrgScopedRecent(): Promise<LegVerdict> {
  const recent = await call("GET", "/api/v1/ai/threads/recent", { session: USER_2.sessionId });
  if (recent.status !== 200) {
    return `GET threads/recent as USER_2 status ${recent.status}: ${recent.raw.slice(0, 200)}`;
  }
  const ids = asRecords(resultOf(recent).threads).map((t) => t.threadId);
  if (ids.length !== 1 || ids[0] !== THREAD_B) {
    return `recent threads ${JSON.stringify(ids)}, expected only ${THREAD_B}`;
  }

  const foreign = await call("GET", `/api/v1/projects/${encodeURIComponent(PROJECT_A)}`, {
    session: USER_2.sessionId,
  });
  if (foreign.status !== 404) {
    return `GET the org-A project as an org-B actor status ${foreign.status}, expected 404`;
  }
  return null;
}

async function legVote(): Promise<LegVerdict> {
  const active = await call(
    "GET",
    `/api/v1/ai/threads/active?projectId=${encodeURIComponent(PROJECT_B)}`,
    { session: USER_2.sessionId },
  );
  if (active.status !== 200) {
    return `GET threads/active status ${active.status}: ${active.raw.slice(0, 200)}`;
  }
  const thread = resultOf(active).thread;
  const threadId = typeof thread === "object" && thread !== null
    ? (thread as Record<string, unknown>).id
    : undefined;
  if (threadId !== THREAD_B) return `active thread ${String(threadId)}, expected ${THREAD_B}`;

  const post = await call(
    "POST",
    `/api/v1/ai/messages/${encodeURIComponent(MSG_B_ASSIST)}/feedback`,
    { session: USER_2.sessionId, body: { vote: 1, qualifier: "other" } },
  );
  if (post.status < 200 || post.status >= 300) {
    return `POST feedback status ${post.status}: ${post.raw.slice(0, 200)}`;
  }

  const polled = await pollFor(
    `SELECT qualifier FROM ai_message_feedback
      WHERE message_id = ${sqlLit(MSG_B_ASSIST)} AND user_id = ${sqlLit(USER_2.id)}`,
    (rows) => rows.length === 1 && rows[0].qualifier === "other",
    `qualifier 'other' for ${MSG_B_ASSIST}`,
  );
  if (polled) return polled;

  const read = await call(
    "GET",
    `/api/v1/ai/threads/${encodeURIComponent(THREAD_B)}/feedback`,
    { session: USER_2.sessionId },
  );
  if (read.status !== 200) {
    return `GET thread feedback status ${read.status}: ${read.raw.slice(0, 200)}`;
  }
  const hit = asRecords(resultOf(read).feedback).find(
    (f) => f.messageId === MSG_B_ASSIST && f.qualifier === "other",
  );
  return hit ? null : `thread feedback omits ${MSG_B_ASSIST} qualifier 'other': ${read.raw.slice(0, 200)}`;
}

async function legHiddenDraft(): Promise<LegVerdict> {
  if (!ensuredProjectId) return "RA-926a produced no ensure-default project id";

  const before = await call("GET", "/api/v1/projects", { session: USER_1.sessionId });
  if (before.status !== 200) {
    return `GET projects before content status ${before.status}: ${before.raw.slice(0, 200)}`;
  }
  const beforeRow = projectsOf(before).find((p) => p.id === ensuredProjectId);
  if (!beforeRow) return "the empty org-B default was not listed before it held content";
  if (beforeRow.isDefault !== true) return `project isDefault ${String(beforeRow.isDefault)}, expected true`;
  if (beforeRow.isDraft !== true) return `project isDraft ${String(beforeRow.isDraft)}, expected true`;
  if (resultOf(before).total !== 1) return `project total ${String(resultOf(before).total)} before content, expected 1`;

  runSqlite(
    `UPDATE project_contexts SET system_voltage_v = 48 WHERE id = ${sqlLit(ensuredProjectId)}`,
  );

  const after = await call("GET", "/api/v1/projects", { session: USER_1.sessionId });
  if (after.status !== 200) {
    return `GET projects after content status ${after.status}: ${after.raw.slice(0, 200)}`;
  }
  const row = projectsOf(after).find((p) => p.id === ensuredProjectId);
  if (!row) return "the org-B default disappeared after system_voltage_v was set";
  if (row.isDefault !== true) return `project isDefault ${String(row.isDefault)}, expected true`;
  if (row.isDraft !== false) return `project isDraft ${String(row.isDraft)}, expected false`;
  if (resultOf(after).total !== 1) return `project total ${String(resultOf(after).total)} after content, expected 1`;
  return null;
}

// ---- Opt-in Chromium legs (RA-926B1–B5) ----------------------------------

const BROWSER_LEGS: ReadonlyArray<[string, string]> = [
  ["926B1", "signed-in user with no URL project: composer visible, no resume surface"],
  ["926B2", "resume toggle shows the resume surface; New chat returns to the composer"],
  ["926B3", "Helpful answer then the 'other' chip stores qualifier 'other' in local D1"],
  ["926B4", "an unreadable ?projectId= shows project-load-failure and no composer"],
  ["926B5", "an anonymous visit shows the notice and no thumb"],
];

function noteBrowserLegs(): void {
  for (const [id, purpose] of BROWSER_LEGS) {
    console.log(`NOTE  RA-${id} needs RA926_BROWSER=1 (Chromium on the preview): ${purpose}`);
  }
}

type Browser = import("@playwright/test").Browser;
type BrowserContext = import("@playwright/test").BrowserContext;
type Page = import("@playwright/test").Page;

const COMPOSER = 'textarea[aria-label="Message Battery Assistant"]';
const RESUME_SURFACE = '[data-testid="resume-surface"]';
const RESUMED_TOGGLE = '[data-testid="resume-projects-toggle"]';
const NEW_CHAT_TOGGLE = '[data-testid="new-chat-toggle"]';
const LOAD_FAILURE = '[data-testid="project-load-failure"]';
const ANON_NOTICE = '[data-testid="anonymous-chat-notice"]';
const HELPFUL = '[aria-label="Helpful answer"]';
const OTHER_CHIP = '[data-qualifier="other"]';

async function openPage(
  browser: Browser,
  session: string | null,
): Promise<{ context: BrowserContext; page: Page }> {
  const context = await browser.newContext({ baseURL: BASE_URL });
  const cookies: Array<{ name: string; value: string; url: string }> = [
    { name: "ui", value: "cosmic", url: BASE_URL },
  ];
  if (session) cookies.push({ name: SESSION_COOKIE, value: session, url: BASE_URL });
  await context.addCookies(cookies);
  const page = await context.newPage();
  return { context, page };
}

async function visible(page: Page, selector: string): Promise<boolean> {
  try {
    await page.locator(selector).first().waitFor({ state: "visible", timeout: BROWSER_TIMEOUT_MS });
    return true;
  } catch {
    return false;
  }
}

async function legB1(browser: Browser): Promise<LegVerdict> {
  const { context, page } = await openPage(browser, USER_1.sessionId);
  try {
    await page.goto(`${BASE_URL}/ai-assistant`, { waitUntil: "domcontentloaded" });
    if (!(await visible(page, COMPOSER))) return `composer not visible after ${BROWSER_TIMEOUT_MS} ms`;
    const resume = await page.locator(RESUME_SURFACE).count();
    return resume === 0 ? null : `resume surface present (${resume}) without a URL project`;
  } finally {
    await context.close();
  }
}

async function legB2(browser: Browser): Promise<LegVerdict> {
  const { context, page } = await openPage(browser, USER_1.sessionId);
  try {
    await page.goto(`${BASE_URL}/ai-assistant`, { waitUntil: "domcontentloaded" });
    if (!(await visible(page, COMPOSER))) return `composer not visible after ${BROWSER_TIMEOUT_MS} ms`;
    await page.locator(RESUMED_TOGGLE).click();
    if (!(await visible(page, RESUME_SURFACE))) return "resume surface did not appear after Resume a project";
    await page.locator(NEW_CHAT_TOGGLE).click();
    return (await visible(page, COMPOSER)) ? null : "composer did not return after New chat";
  } finally {
    await context.close();
  }
}

async function legB3(browser: Browser): Promise<LegVerdict> {
  // RA-926c already stored a qualifier; clear it so a passing poll proves this leg's click wrote it.
  runSqlite(
    `DELETE FROM ai_message_feedback
      WHERE message_id = ${sqlLit(MSG_B_ASSIST)} AND user_id = ${sqlLit(USER_2.id)}`,
  );
  const cleared = Number(
    runSqlite(
      `SELECT COUNT(*) AS n FROM ai_message_feedback
        WHERE message_id = ${sqlLit(MSG_B_ASSIST)} AND user_id = ${sqlLit(USER_2.id)}`,
    )[0]?.n ?? 0,
  );
  if (cleared !== 0) return "could not clear the RA-926c feedback row before the browser click";

  const { context, page } = await openPage(browser, USER_2.sessionId);
  try {
    await page.goto(
      `${BASE_URL}/ai-assistant?projectId=${encodeURIComponent(PROJECT_B)}`,
      { waitUntil: "domcontentloaded" },
    );
    if (!(await visible(page, HELPFUL))) return "Helpful answer control not visible on the seeded turn";
    await page.locator(HELPFUL).first().click();
    if (!(await visible(page, OTHER_CHIP))) return "the 'other' chip did not appear after the up-vote";
    await page.locator(OTHER_CHIP).first().click();
    return pollFor(
      `SELECT qualifier FROM ai_message_feedback
        WHERE message_id = ${sqlLit(MSG_B_ASSIST)} AND user_id = ${sqlLit(USER_2.id)}`,
      (rows) => rows.length === 1 && rows[0].qualifier === "other",
      `browser-written qualifier 'other' for ${MSG_B_ASSIST}`,
    );
  } finally {
    await context.close();
  }
}

async function legB4(browser: Browser): Promise<LegVerdict> {
  const { context, page } = await openPage(browser, USER_2.sessionId);
  try {
    await page.goto(
      `${BASE_URL}/ai-assistant?projectId=${encodeURIComponent(PROJECT_A)}`,
      { waitUntil: "domcontentloaded" },
    );
    if (!(await visible(page, LOAD_FAILURE))) return "project-load-failure did not appear";
    const composers = await page.locator(COMPOSER).count();
    return composers === 0 ? null : `composer count ${composers}, expected 0`;
  } finally {
    await context.close();
  }
}

async function legB5(browser: Browser): Promise<LegVerdict> {
  const { context, page } = await openPage(browser, null);
  try {
    await page.goto(`${BASE_URL}/ai-assistant`, { waitUntil: "domcontentloaded" });
    if (!(await visible(page, ANON_NOTICE))) return "anonymous-chat-notice did not appear";
    const thumbs = await page.locator(HELPFUL).count();
    return thumbs === 0 ? null : `anonymous page rendered ${thumbs} thumb(s)`;
  } finally {
    await context.close();
  }
}

function failEveryBrowserLeg(reason: string): void {
  for (const [id] of BROWSER_LEGS) probe.fail(id, reason);
}

async function runBrowserLegs(): Promise<void> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (err) {
    failEveryBrowserLeg(`@playwright/test unavailable: ${errorText(err)}`);
    return;
  }
  let browser: Browser;
  try {
    browser = await chromium.launch(
      process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
    );
  } catch (err) {
    failEveryBrowserLeg(`Chromium launch failed: ${errorText(err)}`);
    return;
  }
  try {
    await probe.leg("926B1", () => legB1(browser));
    await probe.leg("926B2", () => legB2(browser));
    await probe.leg("926B3", () => legB3(browser));
    await probe.leg("926B4", () => legB4(browser));
    await probe.leg("926B5", () => legB5(browser));
  } finally {
    await browser.close();
  }
}

// ---- Entry points --------------------------------------------------------

async function seedOnly(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("926seed", host);
    probe.finish();
    return;
  }
  const pre = localD1Problem();
  if (pre) {
    probe.fail("926seed", pre);
    probe.finish();
    return;
  }
  try {
    seed();
    seeded = true;
    readBack();
    probe.pass(
      "926seed",
      "seeded 2 orgs, 2 users, 2 sessions, 4 memberships, 3 projects, 2 threads, 4 messages",
    );
  } catch (err) {
    probe.fail("926seed", errorText(err));
  } finally {
    safeCleanup();
  }
  const leftover = leftoverRows();
  probe.check("926z", leftover === 0, `${leftover} of the probe's rows remain`);
  probe.finish();
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    await seedOnly();
    return;
  }

  const host = localHostProblem();
  if (host) {
    probe.fail("926-pre", host);
    probe.finish();
    return;
  }

  let problem = localD1Problem();
  if (!problem) {
    // Prove the guarded route set is reachable: a credential-free GET answers 401.
    // This one request needs no Host override, so it goes through the bounded helper.
    try {
      const anon = await probeFetch(
        `${BASE_URL}/api/v1/projects`,
        { method: "GET" },
        { retries: 0, label: "EBATT-926 preflight (hostless)" },
      );
      if (anon.status !== 401) {
        problem = `GET /api/v1/projects without credentials answered ${anon.status}, expected 401 — is the preview running?`;
      }
    } catch (err) {
      problem = `preview unreachable: ${errorText(err)}`;
    }
  }
  if (problem) {
    probe.fail("926-pre", problem);
    probe.finish();
    return;
  }

  const seededOk = await probe.leg("926seed", async () => {
    seed();
    seeded = true;
    readBack();
    return null;
  });
  if (!seededOk) {
    safeCleanup();
    probe.finish();
    return;
  }

  try {
    await probe.leg("926a", legEnsureDefault);
    await probe.leg("926b", legOrgScopedRecent);
    await probe.leg("926c", legVote);
    await probe.leg("926d", legHiddenDraft);
    if (BROWSER) await runBrowserLegs();
    else noteBrowserLegs();
    await probe.leg("926z", async () => {
      cleanup();
      seeded = false;
      const leftover = leftoverRows();
      return leftover === 0 ? null : `${leftover} of the probe's rows remain`;
    });
  } finally {
    safeCleanup();
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-926 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
