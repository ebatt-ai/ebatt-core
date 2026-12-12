/**
 * EBATT-888 §8.A Runtime Acceptance — every accepted vendor verdict keeps a history row.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx tsx scripts/verify-tu-verdict-history.ts
 *   npx tsx scripts/verify-tu-verdict-history.ts --seed-only   # preflight + seed + cleanup, no preview
 *
 * The probe starts its own short-lived switch-on `wrangler dev` instance on 8797 (inspector 9246),
 * POSTs a confirm and then a challenge through the real route, and reads local D1 while that
 * instance is still running: one current row (`challenged`) and two history rows, in rowid order
 * `confirmed` then `challenged`, both pointing at the current row's id with a zero fee. It seeds
 * only its own tu888 rows through scripts/lib/local-d1-sqlite.ts and deletes them in a `finally`.
 * A missing preview config, migration or fixture is a FAIL; nothing self-skips and nothing sends
 * `pkill`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { MFR_SESSION_CONFIG } from "../src/lib/manufacturer-auth/session";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const PROBE_PORT = 8797;
const PROBE_BASE = `http://localhost:${PROBE_PORT}`;
const INSPECTOR_PORT = "9246";
const TEMP_CONFIG = "wrangler.dev.tu888.jsonc";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_UNAUTHORIZED = 401;
const FUTURE = 4_102_444_800; // 2100-01-01 in unix seconds
const REASON = "Wrong quantity";

const ORG = "org_tu888";
const MFR = 98888;
const MFR_USER = "mu_tu888";
const MFR_SESSION = "msess_tu888";
const MFR_EMAIL = "vendor@tu888.invalid";
const QUOTE = "q_tu888";
const FIXTURE_LABEL = "TU888 Fixture Vendor";
const FIXTURE_SLUG = "tu888-fixture";

const probe = createProbe("EBATT-888");

/** The last complete UTC month at run time, the month the accepted quote belongs to. */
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

async function call(path: string, init: RequestInit = {}, cookie?: string): Promise<Resp> {
  const res = await probeFetch(
    `${PROBE_BASE}${path}`,
    {
      ...init,
      headers: {
        ...(cookie === undefined ? {} : { cookie, accept: "application/json" }),
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...(init.headers as Record<string, string> | undefined),
      },
    },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-888 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

const mfrCookie = `${MFR_SESSION_CONFIG.COOKIE_NAME}=${MFR_SESSION}`;

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM statement_line_verdict_history WHERE quote_ref = ${sqlLit(QUOTE)} OR vendor_ref = ${sqlLit(ORG)};
DELETE FROM statement_line_verdicts WHERE quote_ref = ${sqlLit(QUOTE)} OR vendor_ref = ${sqlLit(ORG)};
DELETE FROM quotes WHERE id = ${sqlLit(QUOTE)};
DELETE FROM manufacturer_sessions WHERE id = ${sqlLit(MFR_SESSION)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(MFR_USER)};
DELETE FROM manufacturers WHERE id = ${sqlInt(MFR)};
DELETE FROM organisations WHERE id = ${sqlLit(ORG)};`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG)}, ${sqlLit(FIXTURE_SLUG)}, 'business', ${sqlLit(FIXTURE_LABEL)}, NULL);
INSERT INTO manufacturers (id, name, country, org_id)
VALUES (${sqlInt(MFR)}, ${sqlLit(FIXTURE_LABEL)}, 'AU', ${sqlLit(ORG)});
INSERT INTO manufacturer_users
  (id, manufacturer_id, email, first_name, role, email_verified, account_status)
VALUES (${sqlLit(MFR_USER)}, ${sqlInt(MFR)}, ${sqlLit(MFR_EMAIL)}, 'TU', 'admin', 1, 'active');
INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(MFR_SESSION)}, ${sqlLit(MFR_USER)}, ${sqlInt(FUTURE)},
        ${sqlInt(epoch("2026-01-01T00:00:00Z"))}, 1);
INSERT INTO quotes
  (id, seller_org_id, version, status, firmness, valid_until, currency, market_id, tax_name,
   tax_rate_bp, tax_resolved, subtotal_minor, tax_minor, total_minor, disclose_supplier)
VALUES (${sqlLit(QUOTE)}, ${sqlLit(ORG)}, 1, 'accepted', 'firm', '2099-12-31', 'AUD', 'AU',
        'GST', 1000, 1, 12000, 1200, 13200, 1);
UPDATE quotes SET updated_at = ${sqlLit(`${period}-15 10:00:00`)} WHERE id = ${sqlLit(QUOTE)};`);
}

/** Null when local D1 has every table the seed and legs use, else the detail. */
function preflight(): string | null {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only";
  }
  try {
    const tables = [
      "quotes", "manufacturers", "manufacturer_users", "manufacturer_sessions", "organisations",
      "statement_line_verdicts", "statement_line_verdict_history",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("statement_line_verdict_history")) {
      return "statement_line_verdict_history is absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  const ids = [
    ["organisations", `id = ${sqlLit(ORG)}`],
    ["manufacturers", `id = ${sqlInt(MFR)}`],
    ["manufacturer_users", `id = ${sqlLit(MFR_USER)}`],
    ["manufacturer_sessions", `id = ${sqlLit(MFR_SESSION)}`],
    ["quotes", `id = ${sqlLit(QUOTE)}`],
    ["statement_line_verdicts", `quote_ref = ${sqlLit(QUOTE)}`],
    ["statement_line_verdict_history", `quote_ref = ${sqlLit(QUOTE)}`],
  ] as const;
  return ids.reduce((sum, [table, where]) => sum + count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`), 0);
}

// --- Legs ---

async function setupLeg(): Promise<LegVerdict> {
  const seeded = count(
    `SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(QUOTE)} AND seller_org_id = ${sqlLit(ORG)} AND status = 'accepted' AND substr(updated_at, 1, 7) = ${sqlLit(period)}`,
  );
  return seeded === 1 ? null : `${seeded} seeded accepted quote(s), expected 1`;
}

async function confirmLeg(): Promise<LegVerdict> {
  const res = await call(
    "/api/v1/vendor/statements/verdict",
    { method: "POST", body: JSON.stringify({ quoteKind: "generic", quoteRef: QUOTE, verdict: "confirmed" }) },
    mfrCookie,
  );
  if (res.status !== HTTP_OK) return `confirm status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result ?? {};
  if (result.verdict !== "confirmed") return `verdict ${JSON.stringify(result.verdict)}`;
  return result.quoteRef === QUOTE ? null : `quoteRef ${JSON.stringify(result.quoteRef)}`;
}

async function challengeLeg(): Promise<LegVerdict> {
  const res = await call(
    "/api/v1/vendor/statements/verdict",
    {
      method: "POST",
      body: JSON.stringify({ quoteKind: "generic", quoteRef: QUOTE, verdict: "challenged", reason: REASON }),
    },
    mfrCookie,
  );
  if (res.status !== HTTP_OK) return `challenge status ${res.status}: ${res.text.slice(0, 200)}`;
  const result = res.json?.result ?? {};
  if (result.verdict !== "challenged") return `verdict ${JSON.stringify(result.verdict)}`;
  return result.reason === REASON ? null : `reason ${JSON.stringify(result.reason)}`;
}

async function historyLeg(): Promise<LegVerdict> {
  const current = runSqlite(
    `SELECT id, verdict FROM statement_line_verdicts WHERE quote_kind = 'generic' AND quote_ref = ${sqlLit(QUOTE)}`,
  );
  if (current.length !== 1) return `${current.length} current row(s), expected 1`;
  if (String(current[0].verdict) !== "challenged") return `current verdict ${String(current[0].verdict)}`;
  const currentId = String(current[0].id);

  const history = runSqlite(
    `SELECT verdict_id, verdict, fee_minor FROM statement_line_verdict_history
      WHERE quote_kind = 'generic' AND quote_ref = ${sqlLit(QUOTE)} ORDER BY rowid`,
  );
  if (history.length !== 2) return `${history.length} history row(s), expected 2`;
  if (String(history[0].verdict) !== "confirmed" || String(history[1].verdict) !== "challenged") {
    return `history verdicts ${history.map((row) => String(row.verdict)).join(",")}`;
  }
  for (const row of history) {
    if (Number(row.fee_minor) !== 0) return `fee_minor ${String(row.fee_minor)}`;
    if (String(row.verdict_id) !== currentId) return `verdict_id ${String(row.verdict_id)} != ${currentId}`;
  }
  return null;
}

async function cleanupLeg(): Promise<LegVerdict> {
  const leftover = leftoverFixtures();
  return leftover === 0 ? null : `${leftover} leftover fixture row(s)`;
}

// --- The switch-on `wrangler dev` instance ---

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

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (await portOpen(PROBE_PORT)) {
    return { ok: false, error: `port ${PROBE_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(PROBE_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) {
    args.push(
      "--var", "VENDOR_STATEMENTS_ENABLED:true",
      "--var", "RESEND_API_BASE:http://127.0.0.1:9",
    );
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-888] spawning: npx ${args.join(" ")}`);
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
  const status = await call("/api/v1/vendor/statements").catch(() => null);
  if (status?.status === HTTP_UNAUTHORIZED) return { ok: true, child };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch-on instance was not ready (GET answered ${status?.status ?? "no response"}):\n${tail}` };
}

async function startInstance(): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false);
    if (withConfig.ok) return withConfig;
    return { ok: false, error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}` };
  } catch (err) {
    return { ok: false, error: `could not start the switch-on instance: ${errorText(err)}` };
  }
}

// --- Modes ---

const ALL_LEGS = ["tuh1", "tuh2", "tuh3", "tuh4", "tuh5"];

async function runSeedOnly(): Promise<void> {
  await probe.leg("tuh1", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const seeded = count(`SELECT COUNT(*) AS n FROM quotes WHERE id = ${sqlLit(QUOTE)}`);
      return seeded === 1 ? null : `${seeded} seeded quote(s), expected 1`;
    } finally {
      cleanup();
    }
  });
  await probe.leg("tuh5", cleanupLeg);
  console.log("[§8.A EBATT-888] seed-only: seeded, read back and cleaned up");
}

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
    try { cleanup(); } catch { /* the seed may not have started */ }
    return;
  }

  try {
    const setupOk = await probe.leg("tuh1", setupLeg);
    if (!setupOk) {
      for (const id of ["tuh2", "tuh3", "tuh4"]) probe.fail(id, "the setup leg failed");
    } else {
      const started = await startInstance();
      if (!started.ok) {
        for (const id of ["tuh2", "tuh3", "tuh4"]) probe.fail(id, started.error);
      } else {
        const child = started.child;
        try {
          await probe.leg("tuh2", confirmLeg);
          await probe.leg("tuh3", challengeLeg);
          await probe.leg("tuh4", historyLeg);
        } finally {
          await teardown(child);
          await waitPortClosed(PROBE_PORT);
        }
      }
    }
  } finally {
    try {
      cleanup();
    } catch (err) {
      console.error(`[EBATT-888] cleanup failed: ${errorText(err)}`);
    }
    await probe.leg("tuh5", cleanupLeg);
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-888 verdict history on ${PROBE_BASE}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-tu-verdict-history(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("tu888main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
