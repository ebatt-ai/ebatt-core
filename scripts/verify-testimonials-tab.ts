/**
 * EBATT-970 §8.A Runtime Acceptance (Sprint 5, final) — the Testimonial tab on a real Workers
 * preview: the off panel has two tabs, the on panel has three, and a seeded eligible author can
 * send words and then see the pending status after a reload.
 *
 * Browser-free legs run in CI against the shared preview on BASE_URL and a second `wrangler dev`
 * instance that shares `.wrangler/state` and starts with the switch on. The Chromium legs run only
 * with TESTIMONIALS_TAB_BROWSER=1 (the required runtime job has no Chromium; see SPEC §8.A) and
 * are the Tester's final gate:
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   TESTIMONIALS_TAB_BROWSER=1 BASE_URL=http://localhost:8788 TESTIMONIALS_TAB_PORT=8821 \
 *     npx tsx scripts/verify-testimonials-tab.ts
 *   npx tsx scripts/verify-testimonials-tab.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-970…` / `FAIL  RA-970…`; exit 1 on any FAIL or zero legs):
 *   RA-970a  off (shared): A's GET …/mine → 200 `{enabled:false}`; GET / → 200.
 *   RA-970b  on: B's GET …/mine → enabled, eligible, usedFeatures has ieee485, the exact prefill,
 *                live null.
 *   RA-970c  on: B's clean POST → 201; B's mine shows the submitted row, ieee485, showing false.
 *   RA-970d  on, Chromium: three tabs, a legible claim highlight, drafts kept across a tab switch,
 *                a clean send, and "Waiting for review." after a reload and reopen (A12).
 *   RA-970e  off, Chromium: exactly two tabs.
 *   RA-970clean  after the finally, no `ra970-` fixture row is left.
 *
 * Never self-skips: a missing preview, table or fixture is a FAIL. With BROWSER unset the two
 * Chromium legs print one NOTE and record no PASS. It seeds only its own `ra970-` rows and deletes
 * them in a `finally`, before and after seeding.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const ON_PORT = Number(process.env.TESTIMONIALS_TAB_PORT ?? "8821");
const ON_BASE_URL = `http://localhost:${ON_PORT}`;
const INSPECTOR_PORT = "9271";
const TEMP_CONFIG = "wrangler.dev.ebatt970.jsonc";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const BROWSER = process.env.TESTIMONIALS_TAB_BROWSER === "1";
const SEED_ONLY = process.argv.includes("--seed-only");
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const NAV_TIMEOUT_MS = 30_000;
const UI_TIMEOUT_MS = 30_000;

const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_UNAUTHORIZED = 401;

const USER_A = "ra970-a";
const USER_B = "ra970-b";
const SESSION_A = "ra970-sess-a";
const SESSION_B = "ra970-sess-b";
const USERS = [USER_A, USER_B];
const SESSION_USERS = [USER_A, USER_B];
const USAGE_USERS = [USER_A, USER_B];

const CLEAN_BODY = "The IEEE 485 sizing walked me through every factor.";
const CLAIM_BODY = "the design passed inspection first time";
const SENT = "Thank you. We'll read it before anything goes on the site.";
const SUBMITTED = "Waiting for review.";

const probe = createProbe("EBATT-970");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string; details?: Record<string, unknown> };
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

function inList(column: string, values: readonly string[]): string {
  return `${column} IN (${values.map((value) => sqlLit(value)).join(", ")})`;
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`DELETE FROM testimonials WHERE ${inList("user_id", USERS)};
DELETE FROM usage_events WHERE ${inList("user_id", USERS)};
DELETE FROM user_sessions WHERE ${inList("user_id", USERS)};
DELETE FROM users WHERE ${inList("id", USERS)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_A)}, 'ra970-a@ra970.invalid', 1, 'ra970.invalid', 'business', 'Sarah', 'Khan',
   'Meridian Energy', 'active', 'ebatt', 'user'),
  (${sqlLit(USER_B)}, 'ra970-b@ra970.invalid', 1, 'ra970.invalid', 'business', 'Ben', 'Ortiz',
   'Ortiz Co', 'active', 'ebatt', 'user');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_A)}, ${sqlLit(USER_A)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL),
  (${sqlLit(SESSION_B)}, ${sqlLit(USER_B)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL);
INSERT INTO usage_events (id, kind, tenant_id, user_id, segment, synthetic)
VALUES
  ('ra970-evt-a', 'calc.ieee485', 'ebatt', ${sqlLit(USER_A)}, 'test', ${sqlInt(0)}),
  ('ra970-evt-b', 'calc.ieee485', 'ebatt', ${sqlLit(USER_B)}, 'test', ${sqlInt(0)});`);
}

/** Null when local D1 has every table the seed and legs use, else a detail naming what to apply. */
function preflight(): string | null {
  try {
    const tables = ["testimonials", "usage_events", "users", "user_sessions"];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.length > 0) {
      return `local D1 lacks tables: ${missing.join(", ")} — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`;
    }
    if (runSqlite("SELECT id FROM tenants WHERE id = 'ebatt'").length === 0) return "tenant ebatt is absent";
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
    count(`SELECT COUNT(*) AS n FROM users WHERE ${inList("id", USERS)}`)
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

async function post(base: string, session: string | null, body: Record<string, unknown>): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/testimonials`,
    { method: "POST", headers: headers(session), body: JSON.stringify(body) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-970 POST ${base}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

async function mine(base: string, session: string | null): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/testimonials/mine`,
    { method: "GET", headers: headers(session) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-970 mine ${base}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

function cleanBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return { body: CLEAN_BODY, nameStyle: "initial", featuresTicked: ["ieee485"], consent: true, ...overrides };
}

function guard(conflict: string | null, fn: () => Promise<LegVerdict>): Promise<LegVerdict> {
  return conflict === null ? fn() : Promise.resolve(conflict);
}

// --- Browser-free legs ---

async function offMine(): Promise<LegVerdict> {
  const shown = await mine(BASE_URL, SESSION_A);
  if (shown.status !== HTTP_OK) return `mine status ${shown.status}: ${shown.text.slice(0, 160)}`;
  const result = JSON.stringify(shown.json?.result);
  if (result !== JSON.stringify({ enabled: false })) return `mine result ${result}`;
  const home = await probeFetch(`${BASE_URL}/`, { method: "GET" }, {
    retries: 0, timeoutMs: TIMEOUT_MS, label: "EBATT-970 home",
  });
  return home.status === HTTP_OK ? null : `GET / status ${home.status}`;
}

async function onMine(): Promise<LegVerdict> {
  const shown = await mine(ON_BASE_URL, SESSION_B);
  if (shown.status !== HTTP_OK) return `mine status ${shown.status}: ${shown.text.slice(0, 160)}`;
  const result = shown.json?.result as Record<string, unknown> | undefined;
  if (result?.enabled !== true) return `enabled ${JSON.stringify(result?.enabled)}`;
  if (result?.eligible !== true) return `eligible ${JSON.stringify(result?.eligible)}`;
  const used = result?.usedFeatures;
  if (!Array.isArray(used) || !used.includes("ieee485")) return `usedFeatures ${JSON.stringify(used)}`;
  const prefill = JSON.stringify(result?.prefill);
  const expected = JSON.stringify({ firstName: "Ben", lastInitial: "O", company: "Ortiz Co" });
  if (prefill !== expected) return `prefill ${prefill}`;
  return result?.live === null ? null : `live ${JSON.stringify(result?.live)}`;
}

interface LiveShape {
  status?: unknown;
  features?: unknown;
  showing?: unknown;
}

async function onSubmit(): Promise<LegVerdict> {
  const posted = await post(ON_BASE_URL, SESSION_B, cleanBody());
  if (posted.status !== HTTP_CREATED) return `status ${posted.status}: ${posted.text.slice(0, 200)}`;
  const shown = await mine(ON_BASE_URL, SESSION_B);
  if (shown.status !== HTTP_OK) return `mine status ${shown.status}: ${shown.text.slice(0, 160)}`;
  const live = (shown.json?.result as { live?: LiveShape } | undefined)?.live;
  if (live?.status !== "submitted") return `live.status ${JSON.stringify(live?.status)}`;
  const features = live?.features;
  if (!Array.isArray(features) || !features.includes("ieee485")) {
    return `live.features ${JSON.stringify(features)}`;
  }
  return live?.showing === false ? null : `live.showing ${JSON.stringify(live?.showing)}`;
}

// --- Second instance ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect({ port, host: "127.0.0.1" });
    socket.once("connect", () => {
      socket.destroy();
      resolve(true);
    });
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
    if (await portOpen(ON_PORT)) return true;
    await sleep(READY_POLL_MS);
  }
  return false;
}

async function teardown(child: ChildProcess): Promise<void> {
  if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
  const signal = (sig: NodeJS.Signals): void => {
    try {
      process.kill(-child.pid!, sig);
    } catch {
      /* process group already gone */
    }
  };
  signal("SIGTERM");
  const deadline = Date.now() + TEARDOWN_WAIT_MS;
  while (Date.now() < deadline && child.exitCode === null && child.signalCode === null) {
    await sleep(READY_POLL_MS);
  }
  signal("SIGKILL");
}

/** The generated dev config with the switch and a non-existent feedback repo as plain vars. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = {
    ...(config.vars ?? {}),
    TESTIMONIALS_ENABLED: "true",
    GITHUB_FEEDBACK_OWNER: "ra970-invalid",
    GITHUB_FEEDBACK_REPO: "ra970-invalid",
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

interface Started {
  ok: true;
  child: ChildProcess;
}
type StartResult = Started | { ok: false; error: string };

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (await portOpen(ON_PORT)) {
    return { ok: false, error: `port ${ON_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(ON_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) {
    args.push(
      "--var", "TESTIMONIALS_ENABLED:true",
      "--var", "GITHUB_FEEDBACK_OWNER:ra970-invalid",
      "--var", "GITHUB_FEEDBACK_REPO:ra970-invalid",
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-970] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return {
      ok: false,
      error: `wrangler dev did not bind :${ON_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}`,
    };
  }
  await sleep(1_000);
  const status = await switchReadsTrue();
  if (status === HTTP_UNAUTHORIZED) return { ok: true, child };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return {
    ok: false,
    error: `the switch did not read true (unauth POST status ${status}, expected ${HTTP_UNAUTHORIZED}):\n${tail}`,
  };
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

// --- Chromium legs ---

async function onSubmitTab(page: Page): Promise<LegVerdict> {
  await page.goto(`${ON_BASE_URL}/`, { timeout: NAV_TIMEOUT_MS });
  await page.getByRole("button", { name: "Report a bug or suggest a feature" }).click();
  await page.getByRole("button", { name: "Bug Report", exact: true }).waitFor();
  // The third tab appears only after the `mine` fetch answers (A13.3); wait for it itself.
  await page.getByRole("button", { name: "Testimonial", exact: true }).waitFor();
  for (const name of ["Bug Report", "Suggestion", "Testimonial"]) {
    if (!(await page.getByRole("button", { name, exact: true }).isVisible())) return `the ${name} tab is not visible`;
  }

  await page.getByRole("button", { name: "Testimonial", exact: true }).click();
  const words = page.getByLabel("Your words");
  await words.waitFor();
  await words.fill(CLAIM_BODY);

  const mark = page.locator('[data-testid="claim-highlights"] mark').first();
  await mark.waitFor();
  if (!(await mark.isVisible())) return "the highlighted claim is not visible";
  const color = await mark.evaluate((el) => getComputedStyle(el).color);
  if (color === "transparent" || color === "rgba(0, 0, 0, 0)") {
    return `the claim highlight text colour is ${color}`;
  }

  await page.getByRole("button", { name: "Suggestion", exact: true }).click();
  await page.getByRole("button", { name: "Testimonial", exact: true }).click();
  const kept = await words.evaluate((el) => (el as HTMLTextAreaElement).value);
  if (!kept.includes("passed inspection")) return `the words were lost on a tab switch: ${JSON.stringify(kept)}`;

  await words.fill(CLEAN_BODY);
  await page.getByRole("checkbox", { name: /IEEE 485 battery sizing/ }).check();
  if (!(await page.getByText("You've used this").first().isVisible())) {
    return "\"You've used this\" is not visible beside the feature";
  }
  await page.getByRole("radio", { name: /Role and country/ }).check();
  await page.getByRole("textbox", { name: "Role", exact: true }).fill("Electrical engineer");
  await page.getByRole("textbox", { name: "Country", exact: true }).fill("Australia");
  await page.getByRole("checkbox", { name: /may publish these words/ }).check();
  await page.getByRole("button", { name: "Send for review" }).click();
  await page.getByText(SENT).waitFor();

  await page.reload({ timeout: NAV_TIMEOUT_MS });
  await page.getByRole("button", { name: "Report a bug or suggest a feature" }).click();
  await page.getByRole("button", { name: "Testimonial", exact: true }).click();
  await page.getByText(SUBMITTED).waitFor();
  return null;
}

async function onOffTabs(page: Page): Promise<LegVerdict> {
  await page.goto(`${BASE_URL}/`, { timeout: NAV_TIMEOUT_MS });
  // Register before the click that opens the panel: the tab decision follows this answer, so
  // counting before it lands would pass even if the off panel showed the tab a moment later
  // (A13.4).
  const mineAnswered = page.waitForResponse((response) =>
    response.url().includes("/api/v1/testimonials/mine"),
  );
  await page.getByRole("button", { name: "Report a bug or suggest a feature" }).click();
  const mine = await mineAnswered;
  if (mine.status() !== HTTP_OK) {
    return `the mine request answered ${mine.status()} with the switch off`;
  }
  await mine.finished();
  await page.getByRole("button", { name: "Bug Report", exact: true }).waitFor();
  if (!(await page.getByRole("button", { name: "Suggestion", exact: true }).isVisible())) {
    return "Suggestion tab is not visible with the switch off";
  }
  const count = await page.getByRole("button", { name: "Testimonial", exact: true }).count();
  return count === 0 ? null : `${count} Testimonial tab(s) with the switch off`;
}

async function runBrowserLegs(onError: string | null): Promise<void> {
  if (!BROWSER) {
    console.log(
      "NOTE  RA-970d/e skipped: set TESTIMONIALS_TAB_BROWSER=1 and BASE_URL to a local preview to run them",
    );
    return;
  }
  const host = new URL(BASE_URL).hostname;
  if (!LOCAL_HOSTS.has(host)) {
    probe.fail("970-setup", `browser legs need a local preview; BASE_URL host is ${JSON.stringify(host)}`);
    return;
  }
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    if (onError !== null) {
      probe.fail("970d", onError);
    } else {
      await probe.leg("970d", async (): Promise<LegVerdict> => {
        const context = await browser.newContext();
        try {
          await context.addCookies([
            { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_A, url: ON_BASE_URL },
          ]);
          const page = await context.newPage();
          page.setDefaultTimeout(UI_TIMEOUT_MS);
          return await onSubmitTab(page);
        } finally {
          await context.close();
        }
      });
    }
    await probe.leg("970e", async (): Promise<LegVerdict> => {
      const context = await browser.newContext();
      try {
        await context.addCookies([
          { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_A, url: BASE_URL },
        ]);
        const page = await context.newPage();
        page.setDefaultTimeout(UI_TIMEOUT_MS);
        return await onOffTabs(page);
      } finally {
        await context.close();
      }
    });
  } finally {
    await browser.close();
  }
}

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("970seed", async () => {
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
      return null;
    } finally {
      cleanup();
    }
  });
  try {
    const leftovers = leftoverFixtures();
    probe.check("970clean", leftovers === 0, `${leftovers} leftover fixture row(s)`);
  } catch (err) {
    probe.fail("970clean", `could not count leftover fixtures: ${errorText(err)}`);
  }
  console.log("[§8.A EBATT-970] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try {
      seed();
    } catch (err) {
      seedError = errorText(err);
    }
  }
  try {
    await probe.leg("970a", () => guard(seedError, offMine));
    if (seedError !== null) {
      for (const id of ["970b", "970c", "970d", "970e"]) probe.fail(id, seedError);
      return;
    }
    const started = await startOnInstance();
    if (!started.ok) {
      probe.fail("970b", started.error);
      probe.fail("970c", started.error);
      await runBrowserLegs(started.error);
      return;
    }
    try {
      await probe.leg("970b", onMine);
      await probe.leg("970c", onSubmit);
      await runBrowserLegs(null);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[EBATT-970] cleanup failed: ${errorText(err)}`);
    }
    try {
      const leftovers = leftoverFixtures();
      probe.check("970clean", leftovers === 0, `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("970clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try {
      rmSync(join(process.cwd(), TEMP_CONFIG), { force: true });
    } catch {
      /* absent */
    }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-970 testimonials tab against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-testimonials-tab(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("970main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
