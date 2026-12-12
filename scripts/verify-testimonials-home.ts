/**
 * EBATT-968 §8.A Runtime Acceptance — the home-page "What engineers say" section (TM_S5).
 *
 * Browser-free. The switch-off leg runs on the shared preview at BASE_URL; the switch-on legs run
 * on a second `wrangler dev` this probe starts itself, sharing `.wrangler/state`, on port 8810
 * (inspector 9260) with TESTIMONIALS_ENABLED=true.
 *
 *   node scripts/preview-local.mjs --config-only
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 TESTIMONIALS_HOME_PORT=8810 npm run verify -- testimonials-home
 *
 * Legs (each prints `PASS  RA-968x` / `FAIL  RA-968x`; exit 1 on any FAIL or zero legs):
 *   968a  switch off: seed three approved rows, GET / has no heading and no byline.
 *   968b  switch on: GET / has the heading, the selection line, three bylines and the Happy-with line.
 *   968c  two approved remain: GET / has no heading (the three-row floor).
 *   968d  seven approved: GET / has the six newest bylines and not the oldest (amendment A1).
 *   968e  a branded host never sees the section.
 *   968f  the finally left no ra968- testimonial and no ra968-branded tenant row.
 *
 * Never self-skips: a missing preview, a missing local D1 file or table, a wrong status, a missing
 * heading, a leaked row or a failed cleanup is a recorded FAIL with the observed value.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { connect } from "node:net";
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { runSqlite } from "./lib/local-d1-sqlite";
import { sqlLit } from "./lib/probe-sql";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const ON_PORT = Number(process.env.TESTIMONIALS_HOME_PORT ?? "8810");
const ON_BASE_URL = `http://localhost:${ON_PORT}`;
const INSPECTOR_PORT = "9260";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 1_000;
const TEARDOWN_WAIT_MS = 10_000;
const TAIL_LINES = 40;
const TEMP_CONFIG = "wrangler.dev.ebatt968.jsonc";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const HTTP_OK = 200;

const HEADING = "What engineers say";
const SELECTION = "A selection of what people using eBatt.ai have told us.";
const HAPPY = "Happy with: IEEE 485 battery sizing";

const TENANT_ID = "ebatt";
const USER_ID = "ra968-probe";
const BRANDED_TENANT = "ra968-branded";
const BRANDED_HOST = "ra968-branded.invalid";
const ROW_PREFIX = "ra968-";

interface Fixture {
  id: string;
  body: string;
  byline: string;
  submittedAt: string;
  decidedAt: string;
}

/** Distinct bytes for two governors: a distinct body and byline per row, no date/star/rating. */
const A: Fixture = {
  id: "ra968-a",
  body: "Sized a substation string from the duty cycle in one sitting.",
  byline: "RA 968 Alpha",
  submittedAt: "2026-11-20 00:00:00",
  decidedAt: "2026-12-01 00:00:00",
};
const B: Fixture = {
  id: "ra968-b",
  body: "The temperature correction was already handled, which saved a spreadsheet.",
  byline: "RA 968 Bravo",
  submittedAt: "2026-11-21 00:00:00",
  decidedAt: "2026-12-02 00:00:00",
};
const C: Fixture = {
  id: "ra968-c",
  body: "Our venting calculation came out the same as the consultant's.",
  byline: "RA 968 Charlie",
  submittedAt: "2026-11-22 00:00:00",
  decidedAt: "2026-12-03 00:00:00",
};
const D: Fixture = {
  id: "ra968-d",
  body: "Picked a battery that fits the rack without a second round of quotes.",
  byline: "RA 968 Delta",
  submittedAt: "2026-11-23 00:00:00",
  decidedAt: "2026-12-04 00:00:00",
};
const E: Fixture = {
  id: "ra968-e",
  body: "The report dropped straight into our submittal pack.",
  byline: "RA 968 Echo",
  submittedAt: "2026-11-24 00:00:00",
  decidedAt: "2026-12-05 00:00:00",
};
const F: Fixture = {
  id: "ra968-f",
  body: "Put the load profile in and the string size came out in minutes.",
  byline: "RA 968 Foxtrot",
  submittedAt: "2026-11-25 00:00:00",
  decidedAt: "2026-12-06 00:00:00",
};
const G: Fixture = {
  id: "ra968-g",
  body: "One workspace for the sizing and the layout, which is what we needed.",
  byline: "RA 968 Golf",
  submittedAt: "2026-11-26 00:00:00",
  decidedAt: "2026-12-07 00:00:00",
};

const INITIAL = [A, B, C];
const NEWER = [D, E, F, G];
const ALL_BYLINES = [A, B, C, D, E, F, G].map((f) => f.byline);

const probe = createProbe("EBATT-968");

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

const rows = (sql: string): Record<string, unknown>[] => runSqlite(sql);
const count = (sql: string): number => Number(rows(sql)[0]?.n ?? 0);

/** A comment-free, tag-free, whitespace-collapsed text view (React 19 inserts `<!-- -->`). */
function textOf(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function testimonialInsert(fixture: Fixture): string {
  return `INSERT INTO testimonials
  (id, tenant_id, user_id, body, byline, name_style, company_permission, features_ticked,
   features_proven, consent_version, status, submitted_at, decided_at)
VALUES (${sqlLit(fixture.id)}, ${sqlLit(TENANT_ID)}, ${sqlLit(USER_ID)}, ${sqlLit(fixture.body)},
  ${sqlLit(fixture.byline)}, ${sqlLit("initial")}, 0, ${sqlLit('["ieee485"]')},
  ${sqlLit('["ieee485"]')}, ${sqlLit("testimonial-consent@1")}, ${sqlLit("approved")},
  ${sqlLit(fixture.submittedAt)}, ${sqlLit(fixture.decidedAt)});`;
}

function tenantInsert(): string {
  return `INSERT INTO tenants
  (id, name, domain, display_name, from_email, reply_to_email, cors_origin, cookie_domain,
   stripe_product_prefix, source_site, is_active, product_name, site_settings)
VALUES (${sqlLit(BRANDED_TENANT)}, ${sqlLit("RA 968 Branded")}, ${sqlLit(BRANDED_HOST)},
  ${sqlLit("RA 968 Branded")}, ${sqlLit(`RA 968 <ra@${BRANDED_HOST}>`)}, ${sqlLit(`ra@${BRANDED_HOST}`)},
  ${sqlLit(`https://${BRANDED_HOST}`)}, ${sqlLit(BRANDED_HOST)}, ${sqlLit("RA 968 Branded")},
  ${sqlLit(BRANDED_HOST)}, 1, ${sqlLit("RA 968 Product")}, ${sqlLit('{"brandedHome":false}')});`;
}

/** Deletes only this probe's namespace, then seeds the three approved rows and the branded tenant. */
function seed(): void {
  cleanup();
  runSqlite(`${INITIAL.map(testimonialInsert).join("\n")}\n${tenantInsert()}`);
}

function insertNewer(): void {
  runSqlite(NEWER.map(testimonialInsert).join("\n"));
}

function deleteRow(id: string): void {
  runSqlite(`DELETE FROM testimonials WHERE id = ${sqlLit(id)};`);
}

function restoreC(): void {
  deleteRow(C.id);
  runSqlite(testimonialInsert(C));
}

function cleanup(): void {
  runSqlite(
    `DELETE FROM testimonials WHERE id LIKE ${sqlLit(`${ROW_PREFIX}%`)};
DELETE FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)};`,
  );
}

interface HostResponse {
  status: number;
  text: string;
}

/** One GET with an explicit Host (WHATWG fetch forbids a Host header); the base is the target. */
function getWithHost(base: string, path: string, host: string): Promise<HostResponse> {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        hostname: url.hostname,
        port: url.port,
        path,
        method: "GET",
        headers: { host, "accept-encoding": "identity", connection: "close" },
      },
      (res) => {
        res.setEncoding("utf8");
        let text = "";
        res.on("data", (chunk: string) => (text += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
        res.on("error", reject);
      },
    );
    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error(`EBATT-968 GET ${path} Host ${host}: timeout after ${TIMEOUT_MS} ms`)));
    req.on("error", reject);
    req.end();
  });
}

async function getHome(base: string, label: string): Promise<HostResponse> {
  const res = await probeFetch(`${base}/`, { method: "GET" }, { retries: 0, timeoutMs: TIMEOUT_MS, label });
  return { status: res.status, text: res.text };
}

// --- Off leg (shared preview) ---

async function offLeg(): Promise<LegVerdict> {
  const home = await getHome(BASE_URL, "EBATT-968 off GET /");
  if (home.status !== HTTP_OK) return `GET / returned HTTP ${home.status}`;
  const text = textOf(home.text);
  if (text.includes(HEADING)) return "the switch is off but the heading is present (a leaked TESTIMONIALS_ENABLED?)";
  const leaked = INITIAL.map((f) => f.byline).filter((byline) => text.includes(byline));
  return leaked.length === 0 ? null : `the switch is off but byline(s) present: ${leaked.join(", ")}`;
}

// --- On legs (second instance) ---

async function onPresent(): Promise<LegVerdict> {
  const home = await getHome(ON_BASE_URL, "EBATT-968 on GET /");
  if (home.status !== HTTP_OK) return `GET / returned HTTP ${home.status}`;
  const text = textOf(home.text);
  const missing = [HEADING, SELECTION, ...INITIAL.map((f) => f.byline), HAPPY].filter(
    (needle) => !text.includes(needle),
  );
  if (missing.length > 0) return `missing: ${missing.join(" | ")}`;
  if (/AggregateRating|ratingValue/.test(home.text)) return "the served HTML carries rating JSON-LD";
  return null;
}

async function onBelowFloor(): Promise<LegVerdict> {
  deleteRow(C.id);
  const home = await getHome(ON_BASE_URL, "EBATT-968 on GET / (two approved)");
  if (home.status !== HTTP_OK) return `GET / returned HTTP ${home.status}`;
  return textOf(home.text).includes(HEADING) ? "two approved rows still render the heading" : null;
}

async function onSixOfSeven(): Promise<LegVerdict> {
  restoreC();
  insertNewer();
  const home = await getHome(ON_BASE_URL, "EBATT-968 on GET / (seven approved)");
  if (home.status !== HTTP_OK) return `GET / returned HTTP ${home.status}`;
  const text = textOf(home.text);
  const missing = [B, C, D, E, F, G].map((f) => f.byline).filter((byline) => !text.includes(byline));
  if (missing.length > 0) return `the six newest bylines are missing: ${missing.join(", ")}`;
  return text.includes(A.byline) ? `the oldest byline (${A.byline}) is present in a seven-row set` : null;
}

async function onBrandedHost(): Promise<LegVerdict> {
  const home = await getWithHost(ON_BASE_URL, "/", BRANDED_HOST);
  if (home.status !== HTTP_OK) return `GET / returned HTTP ${home.status}`;
  const text = textOf(home.text);
  if (text.includes(HEADING)) return `the branded host renders ${JSON.stringify(HEADING)}`;
  const leaked = ALL_BYLINES.filter((byline) => text.includes(byline));
  return leaked.length === 0 ? null : `the branded host renders byline(s): ${leaked.join(", ")}`;
}

// --- Second instance ---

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

/** The section is visible on the instance, so the switch and the seed both took. */
async function sectionVisible(): Promise<boolean> {
  try {
    const home = await getHome(ON_BASE_URL, "EBATT-968 start probe");
    return home.status === HTTP_OK && textOf(home.text).includes(HEADING);
  } catch {
    return false;
  }
}

async function waitReady(child: ChildProcess): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null) return false;
    if (await portOpen(ON_PORT)) {
      if (await sectionVisible()) return true;
    }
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

/** The generated dev config with TESTIMONIALS_ENABLED as a plain var; deleted by the caller. */
function writeTempConfig(): string {
  const source = readFileSync(join(process.cwd(), "wrangler.dev.jsonc"), "utf8");
  const json = source
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("//"))
    .join("\n");
  const config = JSON.parse(json) as { vars?: Record<string, string> };
  config.vars = { ...(config.vars ?? {}), TESTIMONIALS_ENABLED: "true" };
  writeFileSync(join(process.cwd(), TEMP_CONFIG), `${JSON.stringify(config, null, 2)}\n`);
  return TEMP_CONFIG;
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
  if (useVar) args.push("--var", "TESTIMONIALS_ENABLED:true");
  const buf = new OutputBuffer();
  console.log(`[§8.A EBATT-968] spawning: npx ${args.join(" ")}`);
  const child = spawn("npx", args, {
    cwd: process.cwd(),
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.stderr?.on("data", (chunk: Buffer) => buf.append(chunk));
  child.on("error", (err) => buf.append(Buffer.from(`\n[spawn error] ${err.message}\n`)));
  if (!(await waitReady(child))) {
    const tail = buf.tail();
    await teardown(child);
    return {
      ok: false,
      error: `the switch-on preview did not serve the section on :${ON_PORT} within ${READY_TIMEOUT_MS / 1000}s (exit=${child.exitCode}):\n${tail}`,
    };
  }
  await sleep(1_000);
  return { ok: true, child };
}

async function startOnInstance(): Promise<StartResult> {
  try {
    const withVar = await attemptInstance(true);
    if (withVar.ok) return withVar;
    const withConfig = await attemptInstance(false);
    if (withConfig.ok) return withConfig;
    return {
      ok: false,
      error: `--var attempt:\n${withVar.error}\n--- temp-config fallback ---\n${withConfig.error}`,
    };
  } catch (err) {
    return { ok: false, error: `could not start the second instance: ${errorText(err)}` };
  }
}

// --- Probe ---

const ON_LEGS = ["968b", "968c", "968d", "968e"];

async function runProbe(): Promise<void> {
  let seedError: string | null = null;
  let cleanupError: string | null = null;
  try {
    await probe.leg("968a", async () => {
      try {
        seed();
      } catch (err) {
        seedError = errorText(err);
        return `seed failed: ${seedError}`;
      }
      return offLeg();
    });

    if (seedError !== null) {
      for (const id of ON_LEGS) probe.fail(id, `seed failed: ${seedError}`);
    } else {
      const result = await startOnInstance();
      if (!result.ok) {
        for (const id of ON_LEGS) probe.fail(id, result.error);
      } else {
        try {
          await probe.leg("968b", onPresent);
          await probe.leg("968c", onBelowFloor);
          await probe.leg("968d", onSixOfSeven);
          await probe.leg("968e", onBrandedHost);
        } finally {
          await teardown(result.child);
        }
      }
    }
  } finally {
    try {
      cleanup();
    } catch (err) {
      cleanupError = errorText(err);
      console.error(`[EBATT-968] cleanup failed: ${cleanupError}`);
    }
    try {
      rmSync(join(process.cwd(), TEMP_CONFIG), { force: true });
    } catch {
      /* absent */
    }
  }

  await probe.leg("968f", async () => {
    if (cleanupError !== null) return `cleanup failed: ${cleanupError}`;
    const leftoverRows = count(`SELECT COUNT(*) AS n FROM testimonials WHERE id LIKE ${sqlLit(`${ROW_PREFIX}%`)}`);
    if (leftoverRows !== 0) return `${leftoverRows} ra968- testimonial row(s) remain`;
    const leftoverTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE id = ${sqlLit(BRANDED_TENANT)}`);
    return leftoverTenant === 0 ? null : `${leftoverTenant} ${BRANDED_TENANT} tenant row(s) remain`;
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-968 testimonials home against ${BASE_URL} (switch-on instance :${ON_PORT})`);
  await runProbe();
}

if (process.argv[1] && /verify-testimonials-home(\.ts)?$/.test(process.argv[1])) {
  main()
    .catch((err: unknown) => probe.fail("968main", `probe aborted: ${errorText(err)}`))
    .finally(() => probe.finish());
}
