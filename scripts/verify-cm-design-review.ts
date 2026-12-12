/**
 * EBATT-882 §8.A Runtime Acceptance — the reviewed-design order behind
 * `REVIEWED_DESIGN_ENABLED`. Browser-free.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 DESIGN_REVIEW_PORT=8795 npm run verify -- cm-design-review
 *   npx tsx scripts/verify-cm-design-review.ts --seed-only   # seed/read-back/cleanup
 *
 * Off-state legs run on the shared preview (BASE_URL); the on-state instance is a second
 * `wrangler dev` on the same `.open-next` build (the 870/874/878 pattern), started with the
 * switch on. The on state without a price must fail exactly like the off state; a 201 is only
 * attempted when the owner has approved the terms and supplies REVIEWED_DESIGN_PRICE_MINOR.
 * The probe never contains a reviewed-design price literal (PRD §3 R2, operator amendment 2).
 *
 * Never self-skips: a missing preview, config, migrated table or fixture is a FAIL. It seeds
 * only its own ebatt882 rows and deletes them in a `finally`.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { DESIGN_REVIEW_TERMS, DESIGN_REVIEW_TERMS_VERSION } from "../src/lib/design-review/terms";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const DESIGN_REVIEW_PORT = Number(process.env.DESIGN_REVIEW_PORT ?? "8795");
const DESIGN_REVIEW_BASE = `http://localhost:${DESIGN_REVIEW_PORT}`;
const INSPECTOR_PORT = "9244";
const TEMP_CONFIG = "wrangler.dev.ebatt882.jsonc";
const SEED_ONLY = process.argv.includes("--seed-only");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const HTTP_NOT_FOUND = 404;
const ENV_PRICE = process.env.REVIEWED_DESIGN_PRICE_MINOR ?? "";
const onSaleRunnable =
  !DESIGN_REVIEW_TERMS_VERSION.startsWith("draft") && /^[1-9][0-9]*$/.test(ENV_PRICE);

const USER_A = "u_ebatt882_a";
const USER_A_EMAIL = "a@ebatt882.invalid";
const ORG_A = "org_ebatt882_a";
const SESSION_A = "sess_ebatt882_a";
const USER_B = "u_ebatt882_b";
const USER_B_EMAIL = "b@ebatt882.invalid";
const ORG_B = "org_ebatt882_b";
const SESSION_B = "sess_ebatt882_b";
const USER_OP = "u_ebatt882_op";
const USER_OP_EMAIL = "operator@ebatt882.invalid";
const SESSION_OP = "sess_ebatt882_op";
const ORDER_ID = "dro_ebatt882_seed";
const TERMS_ACCEPTED_AT = "2026-01-01T00:00:00.000Z";

const probe = createProbe("EBATT-882");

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

function authHeaders(session: string): Record<string, string> {
  return {
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}`,
    "content-type": "application/json",
    accept: "application/json",
  };
}

async function request(base: string, session: string, path: string, init: RequestInit = {}): Promise<Resp> {
  const res = await probeFetch(
    `${base}${path}`,
    { ...init, headers: { ...authHeaders(session), ...(init.headers as Record<string, string> | undefined) } },
    { retries: 0, timeoutMs: TIMEOUT_MS, label: `EBATT-882 ${init.method ?? "GET"} ${path}` },
  );
  return { status: res.status, text: res.text, json: parse(res.text) };
}

const post = (base: string, session: string): Promise<Resp> =>
  request(base, session, "/api/v1/design-reviews", {
    method: "POST",
    body: JSON.stringify({ scope: "single_system", termsAccepted: true }),
  });
const getOrders = (base: string, session: string): Promise<Resp> =>
  request(base, session, "/api/v1/design-reviews");
const getAdminOrders = (base: string, session: string): Promise<Resp> =>
  request(base, session, "/api/v1/admin/design-reviews");
const getPage = (base: string, session: string): Promise<Resp> =>
  request(base, session, "/reviewed-design");

// --- Fixtures ---

function userRow(id: string, email: string, role: "user" | "admin"): string {
  return `(${sqlLit(id)}, ${sqlLit(email)}, 1, 'ebatt882.invalid', 'business', 'RA', '882',
    'EBATT-882', 'active', 'ebatt', ${sqlLit(role)})`;
}

function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM design_review_orders WHERE user_id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}, ${sqlLit(USER_OP)})
   OR id = ${sqlLit(ORDER_ID)};
DELETE FROM memberships WHERE user_id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}, ${sqlLit(USER_OP)});
DELETE FROM user_sessions WHERE id IN (${sqlLit(SESSION_A)}, ${sqlLit(SESSION_B)}, ${sqlLit(SESSION_OP)});
DELETE FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM users WHERE id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}, ${sqlLit(USER_OP)});`);
}

function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, company_name,
   account_status, tenant_id, role)
VALUES ${userRow(USER_A, USER_A_EMAIL, "user")},
       ${userRow(USER_B, USER_B_EMAIL, "user")},
       ${userRow(USER_OP, USER_OP_EMAIL, "admin")};
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(ORG_A)}, 'ebatt-882-a', 'personal', 'EBATT-882 A workspace', ${sqlLit(USER_A)}),
       (${sqlLit(ORG_B)}, 'ebatt-882-b', 'personal', 'EBATT-882 B workspace', ${sqlLit(USER_B)});
INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES (${sqlLit(USER_A)}, ${sqlLit(ORG_A)}, 'owner', 'all', 1, 'signup'),
       (${sqlLit(USER_B)}, ${sqlLit(ORG_B)}, 'owner', 'all', 1, 'signup'),
       (${sqlLit(USER_OP)}, 'org_ebatt', 'member', 'all', 1, 'operator');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES (${sqlLit(SESSION_A)}, ${sqlLit(USER_A)}, 'ebatt', '2099-01-01T00:00:00.000Z',
          '2026-01-01 00:00:00', 1, ${sqlLit(ORG_A)}),
       (${sqlLit(SESSION_B)}, ${sqlLit(USER_B)}, 'ebatt', '2099-01-01T00:00:00.000Z',
          '2026-01-01 00:00:00', 1, ${sqlLit(ORG_B)}),
       (${sqlLit(SESSION_OP)}, ${sqlLit(USER_OP)}, 'ebatt', '2099-01-01T00:00:00.000Z',
          '2026-01-01 00:00:00', 1, 'org_ebatt');
INSERT INTO design_review_orders
  (id, user_id, org_id, project_context_id, scope, price_minor, currency, status,
   terms_version, terms_accepted_at, notes)
VALUES (${sqlLit(ORDER_ID)}, ${sqlLit(USER_A)}, ${sqlLit(ORG_A)}, NULL, 'single_system', NULL,
        'USD', 'requested', ${sqlLit(DESIGN_REVIEW_TERMS_VERSION)}, ${sqlLit(TERMS_ACCEPTED_AT)}, NULL);`);
}

function preflight(): string | null {
  try {
    const tables = [
      "design_review_orders", "users", "organisations", "memberships", "user_sessions", "tenants",
    ];
    const present = runSqlite(
      `SELECT name AS name FROM sqlite_master WHERE type='table' AND name IN (${tables.map((t) => sqlLit(t)).join(", ")})`,
    ).map((row) => String(row.name));
    const missing = tables.filter((table) => !present.includes(table));
    if (missing.includes("design_review_orders")) {
      return "design_review_orders is absent — run npx wrangler d1 migrations apply DB --local --config wrangler.jsonc";
    }
    if (missing.length > 0) return `local D1 lacks tables: ${missing.join(", ")}`;
    if (runSqlite(`SELECT id FROM tenants WHERE id = 'ebatt'`).length === 0) return "tenant ebatt is absent";
    return null;
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

function leftoverFixtures(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}, ${sqlLit(USER_OP)})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sqlLit(SESSION_A)}, ${sqlLit(SESSION_B)}, ${sqlLit(SESSION_OP)})`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`) +
    count(`SELECT COUNT(*) AS n FROM design_review_orders WHERE user_id IN (${sqlLit(USER_A)}, ${sqlLit(USER_B)}, ${sqlLit(USER_OP)})`)
  );
}

// --- Legs ---

function errorFields(resp: Resp): string {
  return `${resp.json?.error?.type ?? ""}|${resp.json?.error?.message ?? ""}`;
}

let offError = "";

async function offLeg(): Promise<LegVerdict> {
  const postRes = await post(BASE_URL, SESSION_A);
  offError = errorFields(postRes);
  if (postRes.status !== HTTP_NOT_FOUND) return `POST status ${postRes.status}: ${postRes.text.slice(0, 200)}`;
  const page = await getPage(BASE_URL, SESSION_A);
  if (page.status !== HTTP_NOT_FOUND) return `GET /reviewed-design status ${page.status}`;
  const orders = count(`SELECT COUNT(*) AS n FROM design_review_orders WHERE user_id = ${sqlLit(USER_A)}`);
  if (orders !== 1) return `${orders} order(s) for user A after the refused POST, expected 1`;
  return null;
}

async function ownerListLeg(): Promise<LegVerdict> {
  const a = await getOrders(BASE_URL, SESSION_A);
  if (a.status !== HTTP_OK) return `GET as A status ${a.status}: ${a.text.slice(0, 200)}`;
  const orders = (a.json?.result?.orders ?? []) as any[];
  if (orders.length !== 1) return `A sees ${orders.length} order(s), expected 1`;
  const order = orders[0];
  if (order.id !== ORDER_ID) return `order id ${JSON.stringify(order.id)}`;
  if (order.status !== "requested") return `order status ${JSON.stringify(order.status)}`;
  if (order.termsVersion !== DESIGN_REVIEW_TERMS_VERSION) return `termsVersion ${JSON.stringify(order.termsVersion)}`;
  if (order.priceMinor !== null) return `priceMinor ${JSON.stringify(order.priceMinor)}`;
  const b = await getOrders(BASE_URL, SESSION_B);
  if (b.status !== HTTP_OK) return `GET as B status ${b.status}`;
  const bOrders = (b.json?.result?.orders ?? []) as any[];
  return bOrders.length === 0 ? null : `B sees ${bOrders.length} order(s), expected 0`;
}

async function operatorGuardLeg(): Promise<LegVerdict> {
  const op = await getAdminOrders(BASE_URL, SESSION_OP);
  if (op.status !== HTTP_OK) return `GET as operator status ${op.status}: ${op.text.slice(0, 200)}`;
  const orders = (op.json?.result?.orders ?? []) as any[];
  const seeded = orders.find((order) => order.id === ORDER_ID);
  if (!seeded) return `operator list lacks ${ORDER_ID}`;
  if (seeded.userEmail !== USER_A_EMAIL) return `userEmail ${JSON.stringify(seeded.userEmail)}`;
  const a = await getAdminOrders(BASE_URL, SESSION_A);
  return a.status === 403 ? null : `GET as user A status ${a.status}, expected 403`;
}

function usd(cents: number): string {
  const digits = cents % 100 !== 0 ? 2 : 0;
  const amount = (cents / 100).toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
  return `US$${amount}`;
}

async function onNoPriceLeg(offError: string): Promise<LegVerdict> {
  const postRes = await post(DESIGN_REVIEW_BASE, SESSION_A);
  if (postRes.status !== HTTP_NOT_FOUND) return `POST status ${postRes.status}: ${postRes.text.slice(0, 200)}`;
  if (errorFields(postRes) !== offError) return `error fields ${errorFields(postRes)} differ from off ${offError}`;
  const page = await getPage(DESIGN_REVIEW_BASE, SESSION_A);
  if (page.status !== HTTP_NOT_FOUND) return `GET /reviewed-design status ${page.status}`;
  const heading = DESIGN_REVIEW_TERMS.sections[0].heading;
  return page.text.includes(heading) ? "the 404 page rendered the terms heading" : null;
}

async function createdLeg(): Promise<LegVerdict> {
  const postRes = await post(DESIGN_REVIEW_BASE, SESSION_A);
  if (postRes.status !== HTTP_CREATED) return `POST status ${postRes.status}: ${postRes.text.slice(0, 200)}`;
  const orderId = String(postRes.json?.result?.orderId ?? "");
  if (!orderId.startsWith("dro_")) return `orderId ${JSON.stringify(orderId)}`;
  const rows = runSqlite(
    `SELECT id, status, terms_version, price_minor, currency FROM design_review_orders WHERE id = ${sqlLit(orderId)}`,
  );
  if (rows.length !== 1) return `${rows.length} row(s) for ${orderId}, expected 1`;
  const row = rows[0];
  if (row.status !== "requested") return `status ${JSON.stringify(row.status)}`;
  if (row.terms_version !== DESIGN_REVIEW_TERMS_VERSION) return `terms_version ${JSON.stringify(row.terms_version)}`;
  if (Number(row.price_minor) !== Number(ENV_PRICE)) return `price_minor ${JSON.stringify(row.price_minor)}`;
  if (row.currency !== "USD") return `currency ${JSON.stringify(row.currency)}`;
  const total = count(`SELECT COUNT(*) AS n FROM design_review_orders WHERE user_id = ${sqlLit(USER_A)}`);
  if (total !== 2) return `${total} A order(s) after the 201, expected 2`;
  const page = await getPage(DESIGN_REVIEW_BASE, SESSION_A);
  if (page.status !== HTTP_OK) return `GET /reviewed-design status ${page.status}`;
  if (!page.text.includes(usd(Number(ENV_PRICE)))) return "page lacks the formatted price";
  return page.text.includes(DESIGN_REVIEW_TERMS.sections[0].heading) ? null : "page lacks the terms heading";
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
    if (await portOpen(DESIGN_REVIEW_PORT)) return true;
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

function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source.split("\n").filter((line) => !line.trimStart().startsWith("//")).join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  const vars: Record<string, string> = { REVIEWED_DESIGN_ENABLED: "true" };
  if (onSaleRunnable) vars.REVIEWED_DESIGN_PRICE_MINOR = ENV_PRICE;
  config.vars = { ...(config.vars ?? {}), ...vars };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
}

interface Started { ok: true; child: ChildProcess }
type StartResult = Started | { ok: false; error: string };

async function onReady(): Promise<boolean> {
  const page = onSaleRunnable ? await getPage(DESIGN_REVIEW_BASE, SESSION_A) : await request(DESIGN_REVIEW_BASE, SESSION_A, "/");
  return page.status === HTTP_OK;
}

async function attemptInstance(useVar: boolean): Promise<StartResult> {
  if (!existsSync(join(process.cwd(), "wrangler.dev.jsonc"))) {
    return { ok: false, error: "wrangler.dev.jsonc is absent — run node scripts/preview-local.mjs --config-only" };
  }
  if (await portOpen(DESIGN_REVIEW_PORT)) {
    return { ok: false, error: `port ${DESIGN_REVIEW_PORT} is already in use; refusing to drive a foreign process` };
  }
  const config = useVar ? "wrangler.dev.jsonc" : writeTempConfig();
  const args = [
    "wrangler", "dev", "-c", config, "--persist-to", ".wrangler/state",
    "--port", String(DESIGN_REVIEW_PORT), "--inspector-port", INSPECTOR_PORT,
  ];
  if (useVar) {
    args.push("--var", "REVIEWED_DESIGN_ENABLED:true");
    if (onSaleRunnable) args.push("--var", `REVIEWED_DESIGN_PRICE_MINOR:${ENV_PRICE}`);
  }
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-882] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, { cwd: process.cwd(), detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return { ok: false, error: `wrangler dev did not bind :${DESIGN_REVIEW_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}` };
  }
  await sleep(1_000);
  const ready = await onReady().catch(() => false);
  if (ready) return { ok: true, child };
  const tail = buf.tail();
  await teardown(child);
  await sleep(500);
  return { ok: false, error: `the second instance was not ready (${onSaleRunnable ? "/reviewed-design" : "/"} != 200):\n${tail}` };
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
  await probe.leg("882seed", async () => {
    const problem = preflight();
    if (problem !== null) return problem;
    try {
      seed();
      const orders = runSqlite(
        `SELECT id, status, price_minor FROM design_review_orders WHERE id = ${sqlLit(ORDER_ID)}`,
      );
      if (orders.length !== 1) return `${orders.length} seeded order(s), expected 1`;
      if (orders[0].price_minor !== null) return `seeded price_minor ${JSON.stringify(orders[0].price_minor)}, expected NULL`;
      return null;
    } finally {
      cleanup();
    }
  });
  const leftovers = leftoverFixtures();
  if (leftovers !== 0) probe.fail("882clean", `${leftovers} leftover fixture row(s)`);
  console.log("[§8.A EBATT-882] seed-only: seeded, read back and cleaned up");
}

async function runProbe(): Promise<void> {
  const problem = preflight();
  let seedError = problem;
  if (problem === null) {
    try { seed(); } catch (err) { seedError = errorText(err); }
  }
  try {
    await probe.leg("882a", () => (seedError !== null ? Promise.resolve(seedError) : offLeg()));
    await probe.leg("882c", () => (seedError !== null ? Promise.resolve(seedError) : ownerListLeg()));
    await probe.leg("882d", () => (seedError !== null ? Promise.resolve(seedError) : operatorGuardLeg()));
    if (seedError !== null) {
      probe.fail("882b", seedError);
      if (onSaleRunnable) probe.fail("882e", seedError);
      return;
    }
    const started = await startOnInstance();
    if (!started.ok) {
      probe.fail("882b", started.error);
      if (onSaleRunnable) probe.fail("882e", started.error);
      return;
    }
    try {
      if (onSaleRunnable) {
        console.log("[§8.A EBATT-882] 882b not applicable: the offer is switched on, terms are approved and a price is set");
        await probe.leg("882e", createdLeg);
      } else {
        await probe.leg("882b", () => onNoPriceLeg(offError));
        console.log(`[§8.A EBATT-882] 201 leg deferred: terms=${DESIGN_REVIEW_TERMS_VERSION}, price=${ENV_PRICE ? "set" : "unset"}`);
      }
    } finally {
      await teardown(started.child);
    }
  } finally {
    try { cleanup(); } catch (err) { console.error(`[EBATT-882] cleanup failed: ${errorText(err)}`); }
    try {
      const leftovers = leftoverFixtures();
      if (leftovers !== 0) probe.fail("882clean", `${leftovers} leftover fixture row(s)`);
    } catch (err) {
      probe.fail("882clean", `could not count leftover fixtures: ${errorText(err)}`);
    }
    try { rmSync(join(process.cwd(), TEMP_CONFIG), { force: true }); } catch { /* absent */ }
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-882 reviewed-design order against ${BASE_URL}${SEED_ONLY ? " (seed only)" : ""}`);
  if (SEED_ONLY) await runSeedOnly();
  else await runProbe();
}

if (process.argv[1] && /verify-cm-design-review(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("882main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
