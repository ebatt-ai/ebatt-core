/**
 * EBATT-902 §8.A Runtime Acceptance — the account-deletion operator console.
 * Browser-free, same-origin, local-D1 backed.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- ad-console
 *   npx tsx scripts/verify-ad-console.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only `adprobe4470` rows through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally. It refuses a non-local BASE_URL before any SQL. The browser-free legs a–f
 * prove the panel's module graph, the preview/execute/sweep/log routes and the operator-staff
 * gate; the opt-in Chromium leg B1 drives the panel itself when AD_CONSOLE_BROWSER=1.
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
const EXECUTE_TIMEOUT_MS = 120_000; // execute includes the bounded R2 sweep
const SEED_ONLY = process.argv.includes("--seed-only");
const BROWSER = process.env.AD_CONSOLE_BROWSER === "1";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";

const OP = "adprobe4470-op";
const OP_EMAIL = "adprobe4470-op@example.test";
const OP_SESSION = "adprobe4470-opsess";
const ADMIN = "adprobe4470-admin";
const ADMIN_EMAIL = "adprobe4470-admin@example.test";
const ADMIN_SESSION = "adprobe4470-adminsess";
const TARGET = "adprobe4470-a";
const TARGET_EMAIL = "adprobe4470-a@example.test";
const TARGET_SESSION = "adprobe4470-asess";
const UI_TARGET = "adprobe4470-ui";
const UI_EMAIL = "adprobe4470-ui@example.test";
const UI_SESSION = "adprobe4470-uisess";
const WRONG_EMAIL = "adprobe4470-wrong@example.test";

const ORG_TARGET = `org_u_${TARGET}`;
const ORG_UI = `org_u_${UI_TARGET}`;
const KEY_TARGET = "key_adprobe4470_a"; // gitleaks:allow
const KEY_UI = "key_adprobe4470_ui"; // gitleaks:allow
const KEY_HASH_TARGET = "adprobe4470-a-key"; // gitleaks:allow
const KEY_HASH_UI = "adprobe4470-ui-key"; // gitleaks:allow

const ADMIN_PATH = "/admin-13";
const PREVIEW_PATH = "/api/v1/admin/account-deletions/preview";
const LOG_PATH = "/api/v1/admin/account-deletions";
const EXECUTE_PATH = (id: string): string => `/api/v1/admin/account-deletions/${id}/execute`;

interface CountRow { table: string; outcome: string; rows: number }
interface Refusal { code: string; overridable: boolean; detail: string }
interface ChecklistItem { key: string; label: string; action: string }
interface PreviewResult {
  deletionId: string;
  token: string | null;
  expiresAt: string | null;
  refusals: Refusal[];
  counts: { delete: number; scrub: number; keep: number };
  tables: CountRow[];
  r2: PreviewR2 | null;
  checklist: ChecklistItem[];
}
interface PreviewR2 {
  files: number;
  bytes: number;
  sharedKept: number;
  refused: number;
  complete: boolean;
  buckets: Array<{ bucket: string; files: number; bytes: number; complete: boolean }>;
}

/** null is the pre-EBATT-908 shape; a present summary must be well formed. */
function r2Problem(r2: PreviewR2 | null): string | null {
  if (r2 === null) return null;
  if (!Number.isInteger(r2.files) || r2.files < 0) return `r2.files=${String(r2.files)}`;
  if (!Number.isInteger(r2.bytes) || r2.bytes < 0) return `r2.bytes=${String(r2.bytes)}`;
  if (!Number.isInteger(r2.sharedKept) || !Number.isInteger(r2.refused)) {
    return "r2 counts are not integers";
  }
  if (typeof r2.complete !== "boolean") return `r2.complete=${String(r2.complete)}`;
  if (!Array.isArray(r2.buckets)) return "r2.buckets is not an array";
  return null;
}
interface ExecuteResult {
  deletionId: string;
  status: string;
  counts: { delete: number; scrub: number; keep: number };
  r2Pending: number;
  alreadyExecuted: boolean;
}
interface DeletionLogRow { id: string; status: string }
interface LogResult { deletions: DeletionLogRow[] }
interface Envelope<T> {
  success?: boolean;
  result?: T;
  error?: { type?: string; message?: string; details?: Record<string, unknown> } | string;
}
interface Resp { status: number; text: string; json: Envelope<unknown> | null }

const probe = createProbe("EBATT-902");
let previewId = "";
let previewToken = "";
let snapshotBefore = new Map<string, number>();

function parse(text: string): Envelope<unknown> | null {
  try {
    return JSON.parse(text) as Envelope<unknown>;
  } catch {
    return null;
  }
}

async function request(
  path: string,
  init: RequestInit = {},
  timeoutMs: number = TIMEOUT_MS,
): Promise<Resp> {
  const res = await probeFetch(`${BASE_URL}${path}`, init, {
    retries: 0,
    timeoutMs,
    label: `EBATT-902 ${init.method ?? "GET"} ${path}`,
  });
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function cookie(session: string): string {
  return `${SESSION_COOKIE}=${session}`;
}

function postJson(path: string, session: string, body: unknown, timeoutMs?: number): Promise<Resp> {
  return request(
    path,
    {
      method: "POST",
      headers: { cookie: cookie(session), "content-type": "application/json" },
      body: JSON.stringify(body),
    },
    timeoutMs,
  );
}

function postPreview(session: string, email: string): Promise<Resp> {
  return postJson(PREVIEW_PATH, session, { email });
}

function getLog(session: string): Promise<Resp> {
  return request(LOG_PATH, { headers: { cookie: cookie(session) } });
}

function errorReason(res: Resp): string {
  const error = res.json?.error;
  if (typeof error === "string" || error === undefined) return "";
  const details = error.details;
  return typeof details?.reason === "string" ? details.reason : "";
}

function rows(sql: string): Array<Record<string, unknown>> {
  return runSqlite(sql);
}

function scalar(sql: string): unknown {
  return rows(sql)[0]?.n;
}

function tableExists(name: string): boolean {
  return Number(
    scalar(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table' AND name = ${sqlLit(name)}`),
  ) === 1;
}

function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname)
    ? null
    : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

function preflight(): string | null {
  try {
    const required = [
      "account_deletions", "account_deletion_r2_pending", "users", "user_sessions",
      "api_keys", "memberships", "organisations",
    ];
    const missing = required.filter((name) => !tableExists(name));
    if (missing.length > 0) {
      return `local D1 lacks ${missing.join(", ")} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (rows("SELECT name FROM tenants WHERE id = 'ebatt'").length === 0) {
      return "local D1 lacks the ebatt tenant";
    }
    const operator = rows("SELECT kind FROM organisations WHERE id = 'org_ebatt'");
    if (String(operator[0]?.kind ?? "") !== "operator") {
      return "local D1 lacks the org_ebatt operator organisation";
    }
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM account_deletion_r2_pending WHERE deletion_id IN (
  SELECT id FROM account_deletions WHERE subject_id IN (${sqlLit(TARGET)}, ${sqlLit(UI_TARGET)}));
DELETE FROM account_deletions WHERE subject_id IN (${sqlLit(TARGET)}, ${sqlLit(UI_TARGET)});
DELETE FROM api_keys WHERE id IN (${sqlLit(KEY_TARGET)}, ${sqlLit(KEY_UI)});
DELETE FROM user_sessions WHERE user_id IN (
  ${sqlLit(OP)}, ${sqlLit(ADMIN)}, ${sqlLit(TARGET)}, ${sqlLit(UI_TARGET)});
DELETE FROM memberships WHERE user_id IN (
  ${sqlLit(OP)}, ${sqlLit(ADMIN)}, ${sqlLit(TARGET)}, ${sqlLit(UI_TARGET)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG_TARGET)}, ${sqlLit(ORG_UI)});
DELETE FROM users WHERE id IN (
  ${sqlLit(OP)}, ${sqlLit(ADMIN)}, ${sqlLit(TARGET)}, ${sqlLit(UI_TARGET)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users (id, email, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP)}, ${sqlLit(OP_EMAIL)}, 'example.test', 'personal', 'RA', '902', 'active', 'ebatt', 'admin'),
  (${sqlLit(ADMIN)}, ${sqlLit(ADMIN_EMAIL)}, 'example.test', 'personal', 'RA', '902', 'active', 'ebatt', 'admin'),
  (${sqlLit(TARGET)}, ${sqlLit(TARGET_EMAIL)}, 'example.test', 'personal', 'RA', '902', 'active', 'ebatt', 'user'),
  (${sqlLit(UI_TARGET)}, ${sqlLit(UI_EMAIL)}, 'example.test', 'personal', 'RA', '902', 'active', 'ebatt', 'user');

INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES
  (${sqlLit(ORG_TARGET)}, ${sqlLit(`u-${TARGET}`)}, 'personal', 'Personal workspace', ${sqlLit(TARGET)}),
  (${sqlLit(ORG_UI)}, ${sqlLit(`u-${UI_TARGET}`)}, 'personal', 'Personal workspace', ${sqlLit(UI_TARGET)});

INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(OP)}, 'org_ebatt', 'admin', 'all', 1, 'operator'),
  (${sqlLit(TARGET)}, ${sqlLit(ORG_TARGET)}, 'owner', 'all', 1, 'signup'),
  (${sqlLit(UI_TARGET)}, ${sqlLit(ORG_UI)}, 'owner', 'all', 1, 'signup');

INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(OP_SESSION)}, ${sqlLit(OP)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(ADMIN_SESSION)}, ${sqlLit(ADMIN)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(TARGET_SESSION)}, ${sqlLit(TARGET)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1),
  (${sqlLit(UI_SESSION)}, ${sqlLit(UI_TARGET)}, 'ebatt', ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);

INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name)
VALUES
  (${sqlLit(KEY_TARGET)}, ${sqlLit(KEY_HASH_TARGET)}, 'ra4470a', 'ebatt', ${sqlLit(TARGET)}, 'RA 902 a'),
  (${sqlLit(KEY_UI)}, ${sqlLit(KEY_HASH_UI)}, 'ra4470ui', 'ebatt', ${sqlLit(UI_TARGET)}, 'RA 902 ui');`);
}

function snapshotCounts(): Map<string, number> {
  const names = rows(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
  ).map((row) => String(row.name));
  const counts = new Map<string, number>();
  for (const name of names) {
    if (name === "account_deletions" || name === "account_deletion_r2_pending") continue;
    const quoted = `"${name.replace(/"/g, '""')}"`;
    counts.set(name, Number(scalar(`SELECT COUNT(*) AS n FROM ${quoted}`) ?? 0));
  }
  return counts;
}

function changedTables(before: Map<string, number>, after: Map<string, number>): string[] {
  const changed: string[] = [];
  for (const [table, count] of before) {
    const now = after.get(table);
    if (now !== count) changed.push(`${table} ${count}->${String(now)}`);
  }
  for (const [table, count] of after) {
    if (!before.has(table)) changed.push(`${table} new table with ${count} rows`);
  }
  return changed;
}

async function setupLeg(): Promise<LegVerdict> {
  const host = localHostProblem();
  if (host) return host;
  const missing = preflight();
  if (missing) return missing;
  seed();
  snapshotBefore = snapshotCounts();
  return null;
}

async function legA(): Promise<LegVerdict> {
  const res = await request(ADMIN_PATH, {
    headers: { cookie: cookie(OP_SESSION) },
    redirect: "manual",
  });
  if (res.status !== 200) return `GET ${ADMIN_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  if (!res.text.includes("Admin Dashboard | eBatt.ai")) return "the admin shell title is absent";
  return res.text.includes("Loading...") ? null : "the client marker Loading... is absent";
}

async function legB(): Promise<LegVerdict> {
  const res = await postPreview(OP_SESSION, TARGET_EMAIL);
  if (res.status !== 200) return `POST ${PREVIEW_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as PreviewResult | undefined;
  if (!result) return "response has no result";
  if (typeof result.token !== "string" || result.token.length === 0) {
    return `token=${String(result.token)}`;
  }
  if (result.expiresAt === null) return "expiresAt is null";
  if (result.refusals.length !== 0) {
    return `refusals=${result.refusals.map((refusal) => refusal.code).join(",")}`;
  }
  if (!(result.counts.delete > 0)) return `counts.delete=${String(result.counts.delete)}`;
  const problem = r2Problem(result.r2);
  if (problem) return problem;
  if (result.r2 !== null) {
    if (!result.r2.complete) return `r2.complete=${String(result.r2.complete)}`;
    if (result.r2.files !== 0) return `r2.files=${String(result.r2.files)}`;
  }
  if (result.checklist.length !== 11) {
    return `checklist.length=${result.checklist.length}, expected 11`;
  }
  if (res.text.includes(TARGET_EMAIL)) return "the preview response contains the target email";
  const changed = changedTables(snapshotBefore, snapshotCounts());
  if (changed.length > 0) return `preview wrote rows: ${changed.join(", ")}`;
  previewId = result.deletionId;
  previewToken = result.token;
  return null;
}

async function legC(): Promise<LegVerdict> {
  if (previewId === "" || previewToken === "") return "no 4470b preview to execute";
  const res = await postJson(
    EXECUTE_PATH(previewId),
    OP_SESSION,
    { token: previewToken, emailTyped: WRONG_EMAIL, override: { openOrder: false, unspentCredits: false } },
    EXECUTE_TIMEOUT_MS,
  );
  if (res.status !== 422) return `wrong-email status ${res.status}, expected 422`;
  if (errorReason(res) !== "email_mismatch") {
    return `wrong-email reason=${JSON.stringify(errorReason(res))}`;
  }
  const state = rows(`SELECT account_status AS s FROM users WHERE id = ${sqlLit(TARGET)}`);
  if (String(state[0]?.s) !== "active") return `target status=${String(state[0]?.s)}`;
  const deletion = rows(`SELECT status FROM account_deletions WHERE id = ${sqlLit(previewId)}`);
  return String(deletion[0]?.status) === "previewed"
    ? null
    : `deletion status=${String(deletion[0]?.status)}`;
}

async function legD(): Promise<LegVerdict> {
  if (previewId === "" || previewToken === "") return "no 4470b preview to execute";
  const res = await postJson(
    EXECUTE_PATH(previewId),
    OP_SESSION,
    { token: previewToken, emailTyped: TARGET_EMAIL, override: { openOrder: false, unspentCredits: false } },
    EXECUTE_TIMEOUT_MS,
  );
  if (res.status !== 200) return `execute status ${res.status}: ${res.text.slice(0, 300)}`;
  const result = res.json?.result as ExecuteResult | undefined;
  if (!result) return "execute response has no result";
  if (result.status !== "complete") return `result.status=${result.status}`;
  if (result.r2Pending !== 0) return `result.r2Pending=${String(result.r2Pending)}`;
  if (res.text.includes(TARGET_EMAIL)) return "the execute response contains the typed email";

  const user = rows(`SELECT email, account_status FROM users WHERE id = ${sqlLit(TARGET)}`)[0];
  if (!/^deleted-.*@deleted\.invalid$/.test(String(user?.email ?? ""))) {
    return `tombstone email=${String(user?.email)}`;
  }
  if (String(user?.account_status) !== "deleted") {
    return `account_status=${String(user?.account_status)}`;
  }
  const sessions = Number(scalar(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id = ${sqlLit(TARGET)}`));
  if (sessions !== 0) return `user_sessions still has ${sessions} row(s)`;
  const keys = Number(scalar(`SELECT COUNT(*) AS n FROM api_keys WHERE user_id = ${sqlLit(TARGET)}`));
  if (keys !== 0) return `api_keys still has ${keys} row(s)`;
  return null;
}

async function legE(): Promise<LegVerdict> {
  if (previewId === "") return "no 4470b preview deletion id";
  const res = await getLog(OP_SESSION);
  if (res.status !== 200) return `GET ${LOG_PATH} status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result as LogResult | undefined;
  if (!result) return "response has no result";
  const row = result.deletions.find((entry) => entry.id === previewId);
  if (!row) return `log does not contain ${previewId}`;
  if (row.status !== "complete") return `log status=${row.status}`;
  if (res.text.includes(TARGET_EMAIL)) return "the log response contains the target email";
  const dump = rows(`SELECT * FROM account_deletions WHERE id = ${sqlLit(previewId)}`);
  return JSON.stringify(dump).includes(TARGET_EMAIL)
    ? "the stored deletion row contains the target email"
    : null;
}

async function legF(): Promise<LegVerdict> {
  const preview = await postPreview(ADMIN_SESSION, TARGET_EMAIL);
  if (preview.status !== 403) return `non-operator admin preview status ${preview.status}, expected 403`;
  const log = await getLog(ADMIN_SESSION);
  if (log.status !== 403) return `non-operator admin log status ${log.status}, expected 403`;
  const anon = await request(PREVIEW_PATH, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: TARGET_EMAIL }),
  });
  return anon.status === 401 ? null : `cookie-free preview status ${anon.status}, expected 401`;
}

async function legB1(): Promise<LegVerdict> {
  let browser: Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>> | null = null;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(
      process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {},
    );
    const context = await browser.newContext();
    await context.addCookies([{ name: SESSION_COOKIE, value: OP_SESSION, url: BASE_URL }]);
    const page = await context.newPage();

    await page.goto(`${BASE_URL}${ADMIN_PATH}`, { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: "Delete account" }).click();
    await page.getByLabel("Account email").fill(UI_EMAIL);
    await page.getByRole("button", { name: "Preview" }).click();
    await page.getByTestId("deletion-id").waitFor();
    await page.getByTestId("deletion-totals").waitFor();
    await page.getByLabel("Stripe").waitFor();
    const deletionId = (await page.getByTestId("deletion-id").innerText()).trim();
    if (deletionId === "") return "the deletion id is empty";

    const confirm = page.getByLabel("Type the account email to confirm");
    const execute = page.getByRole("button", { name: "Execute deletion" });
    await confirm.fill(WRONG_EMAIL);
    if (await execute.isEnabled()) return "Execute deletion is enabled on a mismatched email";
    await confirm.fill(UI_EMAIL);
    if (!(await execute.isEnabled())) return "Execute deletion stayed disabled on the matching email";
    await execute.click();
    await page.waitForFunction(
      () =>
        (document.querySelector('[data-testid="deletion-status"]')?.textContent ?? "").includes(
          "complete",
        ),
      undefined,
      { timeout: EXECUTE_TIMEOUT_MS },
    );
    await page.waitForFunction(
      (id) =>
        (document.querySelector('[data-testid="account-deletion-log"]')?.textContent ?? "").includes(
          id,
        ),
      deletionId,
      { timeout: 30_000 },
    );
    const logText = await page.getByTestId("account-deletion-log").innerText();
    return logText.includes(UI_EMAIL) ? "the log region shows the target email" : null;
  } catch (err) {
    return `Chromium leg failed: ${errorText(err)}`;
  } finally {
    if (browser !== null) await browser.close().catch(() => undefined);
  }
}

function usage(): string {
  return "usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-ad-console.ts [--seed-only]";
}

async function main(): Promise<void> {
  if (SEED_ONLY) {
    const host = localHostProblem();
    if (host) {
      console.error(`EBATT-902 seed check failed: ${host}`);
      process.exit(1);
    }
    const missing = preflight();
    if (missing) {
      console.error(`EBATT-902 seed check failed: ${missing}`);
      process.exit(1);
    }
    try {
      seed();
      cleanup();
      console.log("EBATT-902 seed check: seeded and cleaned");
      process.exit(0);
    } catch (err) {
      console.error(`EBATT-902 seed check failed: ${errorText(err)}`);
      process.exit(1);
    }
  }

  if (process.argv.includes("--help")) {
    console.log(usage());
    return;
  }

  try {
    await probe.leg("4470setup", setupLeg);
    await probe.leg("4470a", legA);
    await probe.leg("4470b", legB);
    await probe.leg("4470c", legC);
    await probe.leg("4470d", legD);
    await probe.leg("4470e", legE);
    await probe.leg("4470f", legF);
    if (BROWSER) await probe.leg("4470-B1", legB1);
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-902 cleanup failed: ${errorText(err)}`);
    }
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-902 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
