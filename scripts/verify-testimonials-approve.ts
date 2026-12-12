/**
 * EBATT-967 §8.A Runtime Acceptance (Sprint 2) — testimonial approval in the admin console.
 *
 * Browser-free. The off-state leg runs on the shared preview at BASE_URL; the on-state legs run on
 * a second `wrangler dev` this probe starts itself, sharing `.wrangler/state`, on port 8820
 * (inspector 9264) with TESTIMONIALS_ENABLED=true.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 TESTIMONIALS_APPROVE_PORT=8820 npm run verify -- testimonials-approve
 *   npx tsx scripts/verify-testimonials-approve.ts --seed-only   # seed/read-back/cleanup
 *
 * Legs (each prints `PASS  RA-967x` / `FAIL  RA-967x`; exit 1 on any FAIL or zero legs):
 *   967a  off: GET ?probe=1 with no cookie → 404; the gate answers before auth.
 *   967b  on: operator ?probe=1 → 200 enabled; the list has A and B, not C or D, A before B.
 *   967c  on: operator approves A → 200 approved; D1 A approved with decided_at and decided_by.
 *   967d  on: operator takes A down → 200 declined; D1 A declined.
 *   967e  on: a non-operator admin approves B → 403; B stays submitted.
 *   967f  on: operator approves B (changed body) → 409 with the PRD line; B stays submitted.
 *   967g  on: a branded Host with the operator cookie → 404 before auth.
 *   967clean: after the finally, no ra967- fixture row and no ra967-branded tenant remains.
 *
 * Never self-skips: a missing preview, table, fixture or row shape is a FAIL. It seeds only its
 * own `ra967-` rows and deletes them in a `finally`, before and after seeding.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { canonicalContent } from "../src/lib/testimonials/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ON_PORT = Number(process.env.TESTIMONIALS_APPROVE_PORT ?? "8820");
const ON_BASE_URL = `http://localhost:${ON_PORT}`;
const INSPECTOR_PORT = "9264";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt967.jsonc";

const HTTP_OK = 200;
const HTTP_FORBIDDEN = 403;
const HTTP_NOT_FOUND = 404;
const HTTP_CONFLICT = 409;
const HTTP_UNAUTHORIZED = 401;

const TENANT_ID = "ebatt";
const PREFIX = "ra967-";
const USER_OP = "ra967-op";
const USER_ADMIN = "ra967-admin";
const USER_AUTHOR = "ra967-author";
const SESSION_OP = "ra967-op-session";
const SESSION_ADMIN = "ra967-admin-session";
const USERS = [USER_OP, USER_ADMIN, USER_AUTHOR];
const PERSONAL_ORG = "org_u_ra967-admin";
const BRANDED_TENANT = "ra967-branded";
const BRANDED_HOST = "ra967-branded.invalid";

const BODY_A = "A clean testimonial body long enough.";
const BYLINE_A = "Sarah K.";
const BODY_B = "A clean testimonial body long enough. Changed.";
const BODY_C = "The venting result showed me exactly where the extract fan goes.";
const BYLINE_C = "Ben O.";
const PRD_MISMATCH = "These words changed after they were sent. Not approved.";
const PINNED_HASH = "c20465d715e7452e272a9ab12878e477fd8fcb40c92d1da5abfcfd8ce0968f77";
const HASH_A = createHash("sha256").update(canonicalContent(BODY_A, BYLINE_A, ["ieee485"])).digest("hex");
const HASH_C = createHash("sha256").update(canonicalContent(BODY_C, BYLINE_C, ["h2venting"])).digest("hex");

const probe = createProbe("EBATT-967");

interface Json {
  result?: Record<string, unknown>;
  error?: { message?: string };
}
interface Resp { status: number; text: string; json: Json | null }

function parse(text: string): Json | null {
  try {
    return JSON.parse(text) as Json;
  } catch {
    return null;
  }
}

function litOrNull(value: string | null): string {
  return value === null ? "NULL" : sqlLit(value);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

// --- Fixtures ---

function cleanup(): void {
  runSqlite(`DELETE FROM memberships WHERE user_id LIKE ${sqlLit(`${PREFIX}%`)};
DELETE FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)};
DELETE FROM user_sessions WHERE id LIKE ${sqlLit(`${PREFIX}%`)} OR user_id LIKE ${sqlLit(`${PREFIX}%`)};
DELETE FROM testimonials WHERE id LIKE ${sqlLit(`${PREFIX}%`)};
DELETE FROM users WHERE id LIKE ${sqlLit(`${PREFIX}%`)};
DELETE FROM tenant_domains WHERE tenant_id = ${sqlLit(BRANDED_TENANT)};
DELETE FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)};`);
}

interface TestimonialFixture {
  id: string;
  status: string;
  submittedAt: string;
  body: string | null;
  byline: string | null;
  features: string | null;
  hash: string | null;
}

function testimonialInsert(row: TestimonialFixture): string {
  return `INSERT INTO testimonials
  (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
   features_proven, content_sha256, consent_version, status, submitted_at, decided_at,
   decided_by, withdrawn_at, github_issue_number)
VALUES (${sqlLit(row.id)}, ${sqlLit(TENANT_ID)}, ${sqlLit(USER_AUTHOR)}, ${litOrNull(row.body)},
  ${litOrNull(row.byline)}, ${sqlLit("initial")}, ${sqlInt(0)}, ${litOrNull(row.features)},
  ${litOrNull(row.features)}, ${litOrNull(row.hash)}, ${sqlLit("testimonial-consent@1")},
  ${sqlLit(row.status)}, ${sqlLit(row.submittedAt)}, NULL, NULL, NULL, NULL);`;
}

function seed(): void {
  cleanup();
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_OP)}, 'ra967-op@ra967.invalid', 1, 'ra967.invalid', 'business', 'Owen', 'Park',
   'eBatt', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER_ADMIN)}, 'ra967-admin@ra967.invalid', 1, 'ra967.invalid', 'business', 'Ada', 'Nolan',
   'Nolan Co', 'active', 'ebatt', 'admin'),
  (${sqlLit(USER_AUTHOR)}, 'ra967-author@ra967.invalid', 1, 'ra967.invalid', 'business', 'Sarah', 'Khan',
   'Meridian Energy', 'active', 'ebatt', 'user');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_OP)}, ${sqlLit(USER_OP)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL),
  (${sqlLit(SESSION_ADMIN)}, ${sqlLit(USER_ADMIN)}, 'ebatt', '2099-01-01T00:00:00.000Z',
   '2026-01-01 00:00:00', ${sqlInt(1)}, NULL);
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(PERSONAL_ORG)}, 'u-ra967-admin', 'personal', 'Personal workspace', ${sqlLit(USER_ADMIN)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(USER_OP)}, 'org_ebatt', 'admin', 'all', ${sqlInt(1)}, 'operator'),
  (${sqlLit(USER_ADMIN)}, ${sqlLit(PERSONAL_ORG)}, 'owner', 'all', ${sqlInt(1)}, 'signup');
${[
  { id: "ra967-a", status: "submitted", submittedAt: "2026-12-11 09:00:00", body: BODY_A, byline: BYLINE_A, features: '["ieee485"]', hash: HASH_A },
  { id: "ra967-b", status: "submitted", submittedAt: "2026-12-11 09:05:00", body: BODY_B, byline: BYLINE_A, features: '["ieee485"]', hash: HASH_A },
  { id: "ra967-c", status: "declined", submittedAt: "2026-12-10 09:00:00", body: BODY_C, byline: BYLINE_C, features: '["h2venting"]', hash: HASH_C },
  { id: "ra967-d", status: "withdrawn", submittedAt: "2026-12-10 09:10:00", body: null, byline: null, features: null, hash: null },
].map(testimonialInsert).join("\n")}
INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(BRANDED_TENANT)}, 'RA 967 Branded', ${sqlLit(BRANDED_HOST)},
  'RA 967 Branded', ${sqlLit(`RA 967 <ra@${BRANDED_HOST}>`)}, ${sqlLit(`ra@${BRANDED_HOST}`)},
  ${sqlLit(`https://${BRANDED_HOST}`)}, ${sqlLit(BRANDED_HOST)}, 'RA 967 Branded',
  ${sqlLit(BRANDED_HOST)}, ${sqlInt(1)}, 'RA 967 Product', '{"brandedHome":false}');`);
}

/** Null when local D1 has every table and the operator org, else a detail naming what to apply. */
function preflight(): string | null {
  try {
    const tables = ["testimonials", "users", "user_sessions", "memberships", "organisations", "tenants"];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.length > 0) {
      return `local D1 lacks tables: ${missing.join(", ")} — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc`;
    }
    if (count(`SELECT COUNT(*) AS n FROM tenants WHERE id = 'ebatt'`) !== 1) return "tenant ebatt is absent";
    if (count(`SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'`) !== 1) {
      return "the org_ebatt operator organisation is absent";
    }
    if (HASH_A !== PINNED_HASH) return `fixture hash ${HASH_A} does not match the pinned constant`;
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function leftoverFixtures(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM testimonials WHERE id LIKE ${sqlLit(`${PREFIX}%`)}`) +
    count(`SELECT COUNT(*) AS n FROM users WHERE id LIKE ${sqlLit(`${PREFIX}%`)}`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE user_id LIKE ${sqlLit(`${PREFIX}%`)}`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id LIKE ${sqlLit(`${PREFIX}%`)}`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(PERSONAL_ORG)}`) +
    count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)}`)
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

async function get(base: string, path: string, session: string | null): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    { method: "GET", headers: headers(session) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-967 GET ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

async function decide(base: string, id: string, session: string | null, action: string): Promise<Resp> {
  const res = await probeFetch(
    `${base}/api/v1/admin/testimonials/${encodeURIComponent(id)}/decision`,
    { method: "POST", headers: headers(session), body: JSON.stringify({ action }) },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-967 POST ${id}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

interface HostResponse { status: number; text: string }

/** One GET with an explicit Host and Cookie (WHATWG fetch forbids a Host header). */
function getWithHost(base: string, path: string, host: string, cookie: string): Promise<HostResponse> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname,
        port: url.port,
        path,
        method: "GET",
        headers: { host, cookie, "accept-encoding": "identity", connection: "close" },
      },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`RA-967 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

// --- Legs ---

async function offNotFound(): Promise<LegVerdict> {
  const res = await get(BASE_URL, "/api/v1/admin/testimonials?probe=1", null);
  return res.status === HTTP_NOT_FOUND ? null : `status ${res.status}: ${res.text.slice(0, 160)}`;
}

async function onList(): Promise<LegVerdict> {
  const probeRes = await get(ON_BASE_URL, "/api/v1/admin/testimonials?probe=1", SESSION_OP);
  if (probeRes.status !== HTTP_OK) return `probe status ${probeRes.status}: ${probeRes.text.slice(0, 160)}`;
  if (probeRes.json?.result?.enabled !== true) return `probe result ${JSON.stringify(probeRes.json?.result)}`;

  const listRes = await get(ON_BASE_URL, "/api/v1/admin/testimonials", SESSION_OP);
  if (listRes.status !== HTTP_OK) return `list status ${listRes.status}: ${listRes.text.slice(0, 160)}`;
  const rows = listRes.json?.result?.testimonials;
  if (!Array.isArray(rows)) return `list result ${JSON.stringify(listRes.json?.result)}`;
  const ids = rows.map((row) => String((row as { id?: unknown }).id));
  const missing = ["ra967-a", "ra967-b"].filter((id) => !ids.includes(id));
  if (missing.length > 0) return `list lacks ${missing.join(", ")}: ${ids.join(", ")}`;
  const leaked = ["ra967-c", "ra967-d"].filter((id) => ids.includes(id));
  if (leaked.length > 0) return `list leaked ${leaked.join(", ")}`;
  return ids.indexOf("ra967-a") < ids.indexOf("ra967-b") ? null : `A does not precede B: ${ids.join(", ")}`;
}

async function onApprove(): Promise<LegVerdict> {
  const res = await decide(ON_BASE_URL, "ra967-a", SESSION_OP, "approve");
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const testimonial = res.json?.result?.testimonial as { id?: unknown; status?: unknown } | undefined;
  if (testimonial?.status !== "approved") return `result ${JSON.stringify(testimonial)}`;
  const stored = runSqlite(`SELECT status, decided_at, decided_by FROM testimonials WHERE id = 'ra967-a'`)[0];
  if (stored?.status !== "approved") return `D1 status ${JSON.stringify(stored?.status)}`;
  if (stored.decided_at === null || stored.decided_at === undefined) return "D1 decided_at is NULL";
  return stored.decided_by === USER_OP ? null : `D1 decided_by ${JSON.stringify(stored.decided_by)}`;
}

async function onTakeDown(): Promise<LegVerdict> {
  const res = await decide(ON_BASE_URL, "ra967-a", SESSION_OP, "take_down");
  if (res.status !== HTTP_OK) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const testimonial = res.json?.result?.testimonial as { status?: unknown } | undefined;
  if (testimonial?.status !== "declined") return `result ${JSON.stringify(testimonial)}`;
  const stored = runSqlite(`SELECT status FROM testimonials WHERE id = 'ra967-a'`)[0];
  return stored?.status === "declined" ? null : `D1 status ${JSON.stringify(stored?.status)}`;
}

async function onNonOperator(): Promise<LegVerdict> {
  const res = await decide(ON_BASE_URL, "ra967-b", SESSION_ADMIN, "approve");
  if (res.status !== HTTP_FORBIDDEN) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  const stored = runSqlite(`SELECT status FROM testimonials WHERE id = 'ra967-b'`)[0];
  return stored?.status === "submitted" ? null : `D1 status ${JSON.stringify(stored?.status)}`;
}

async function onHashMismatch(): Promise<LegVerdict> {
  const res = await decide(ON_BASE_URL, "ra967-b", SESSION_OP, "approve");
  if (res.status !== HTTP_CONFLICT) return `status ${res.status}: ${res.text.slice(0, 200)}`;
  if (res.json?.error?.message !== PRD_MISMATCH) {
    return `message ${JSON.stringify(res.json?.error?.message)}`;
  }
  const stored = runSqlite(`SELECT status, decided_at FROM testimonials WHERE id = 'ra967-b'`)[0];
  if (stored?.status !== "submitted") return `D1 status ${JSON.stringify(stored?.status)}`;
  return stored.decided_at === null ? null : `D1 decided_at ${JSON.stringify(stored.decided_at)}`;
}

async function onBrandedHost(): Promise<LegVerdict> {
  const res = await getWithHost(
    ON_BASE_URL,
    "/api/v1/admin/testimonials?probe=1",
    BRANDED_HOST,
    `${SESSION_CONFIG.COOKIE_NAME}=${SESSION_OP}`,
  );
  return res.status === HTTP_NOT_FOUND ? null : `status ${res.status}: ${res.text.slice(0, 160)}`;
}

// --- Second instance ---

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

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
    if (await portOpen(ON_PORT)) return true;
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

/** The generated dev config with the switch on as a plain var. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = { ...(config.vars ?? {}), TESTIMONIALS_ENABLED: "true" };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

/** The switch is on when an unauthenticated decision POST answers 401 rather than the off 404. */
async function switchReadsTrue(): Promise<number> {
  const res = await decide(ON_BASE_URL, "ra967-a", null, "approve").catch(() => ({ status: -1 }));
  return res.status;
}

interface Started { ok: true; child: ChildProcess; buf: OutputBuffer }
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
  if (useVar) args.push("--var", "TESTIMONIALS_ENABLED:true");
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-967] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${ON_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  const status = await switchReadsTrue();
  if (status === HTTP_UNAUTHORIZED) return { ok: true, child, buf };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the switch did not read true (unauth status ${status}, expected ${HTTP_UNAUTHORIZED}):\n${tail}` };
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

// --- Modes ---

async function runSeedOnly(): Promise<void> {
  await probe.leg("967seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      for (const user of USERS) {
        if (count(`SELECT COUNT(*) AS n FROM users WHERE id = ${sqlLit(user)}`) !== 1) {
          return `user ${user} was not seeded`;
        }
      }
      for (const session of [SESSION_OP, SESSION_ADMIN]) {
        if (count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id = ${sqlLit(session)}`) !== 1) {
          return `session ${session} was not seeded`;
        }
      }
      if (count(`SELECT COUNT(*) AS n FROM testimonials WHERE id LIKE ${sqlLit(`${PREFIX}%`)}`) !== 4) {
        return "the four testimonial fixtures were not seeded";
      }
      if (count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(USER_OP)} AND org_id = 'org_ebatt'`) !== 1) {
        return "the operator membership was not seeded";
      }
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("967clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-967] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("967a", async () => (seedError === null ? offNotFound() : seedError));
    const onLegs: Array<[string, () => Promise<LegVerdict>]> = [
      ["967b", onList],
      ["967c", onApprove],
      ["967d", onTakeDown],
      ["967e", onNonOperator],
      ["967f", onHashMismatch],
      ["967g", onBrandedHost],
    ];
    if (seedError !== null) {
      for (const [id] of onLegs) probe.fail(id, seedError);
      return;
    }
    const started = await startOnInstance();
    if (!started.ok) {
      for (const [id] of onLegs) probe.fail(id, started.error);
      return;
    }
    try {
      for (const [id, leg] of onLegs) await probe.leg(id, leg);
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-967] cleanup failed: ${errorText(err)}`); }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("967clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("967clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-967 testimonials approve against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-testimonials-approve(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("967main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
