/**
 * EBATT-979 §8.A Runtime Acceptance — the proposal comes from the ONE builder, two different
 * schedules return different step rows, and an unplaceable schedule proposes nothing. Browser-free,
 * same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- proposal-load-steps
 *   npx tsx scripts/verify-proposal-load-steps.ts --seed-only   # seed/read-back/cleanup, no HTTP
 *
 * The probe seeds only its ra979 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them in
 * a finally gated on a `seeded` flag. It refuses a non-local BASE_URL before any SQL. Every dry-run
 * request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded session
 * resolves to the ebatt tenant.
 *
 * Legs (each prints `PASS  RA-979…` / `FAIL  RA-979…`; exit 1 on any FAIL):
 *   RA-979seed     user, session, personal org, memberships read back; a credential-less POST is 401.
 *   RA-979summary  the T1 summary proposes the flattened 1 / 478 / 1 profile at 7.90 / 2.50 / 13.30 kW.
 *   RA-979period   a two-step period schedule proposes different rows; two schedules differ.
 *   RA-979gap      an unplaceable schedule proposes nothing; an amps-only one returns needsVoltage.
 *   RA-979z        cleanup leaves none of the probe's rows; the shared tenant and org_ebatt survive.
 */
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const DRY_RUN_PATH = "/api/v1/admin/ai/tool-dry-run";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-979");
let seeded = false;
/** The T1 rows captured by RA-979summary, compared against the period fixture. */
let summaryRows: Array<Record<string, unknown>> = [];

const OP = {
  id: "ra979-op",
  email: "ra979-op@e2e.invalid",
  sessionId: "ra979-op-session",
  orgId: "org_u_ra979-op",
};
const USERS = [OP];

const T1_SUMMARY =
  "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";
const T1_EXPECTED: ReadonlyArray<readonly [number, number, string]> = [
  [1, 7.9, "Standing load + Breaker trip"],
  [478, 2.5, "Standing load"],
  [1, 13.3, "Standing load + Breaker close"],
];
const CONTRAST_SUMMARY = "0-60min: 20A; 60-120min: 10A";
const CONTRAST_EXPECTED: ReadonlyArray<readonly [number, string]> = [
  [2.2, "0-60min"],
  [1.1, "60-120min"],
];
const TOLERANCE_KW = 1e-6;
const STEP_KEYS = ["durationMinutes", "label", "loadKw"];

const userIds = (): string => USERS.map((f) => sqlLit(f.id)).join(", ");
const sessionIds = (): string => USERS.map((f) => sqlLit(f.sessionId)).join(", ");

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
function localHostProblem(): string | null {
  let hostname: string;
  try {
    hostname = new URL(BASE_URL).hostname;
  } catch {
    return `BASE_URL ${JSON.stringify(BASE_URL)} is not a URL`;
  }
  return LOCAL_HOSTS.has(hostname) ? null : `BASE_URL host ${hostname} is not local; the probe seeds local D1`;
}

/** The shared local-D1 rows the probe depends on; then, unless seed-only, the preview answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    if (runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`).length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    if (runSqlite(`SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`).length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  const res = await probeFetch(
    `${BASE_URL}${DRY_RUN_PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-979 preview reachability (hostless)" },
  );
  return res.status === 401 ? null : `POST ${BASE_URL}${DRY_RUN_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM organisations WHERE id = ${sqlLit(OP.orgId)};
DELETE FROM users WHERE id IN (${userIds()});`);
}

/** Delete-then-insert the user, session, personal org and memberships. */
function seed(): void {
  cleanup();
  const user = `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(OP.id)}, ${sqlLit(OP.email)}, 1, 'e2e.invalid', 'business', 'RA', '979', 'active', ${sqlLit("ebatt")}, 'admin');`;
  const org = `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(OP.orgId)}, ${sqlLit("u-ra979-op")}, 'personal', 'Personal workspace', ${sqlLit(OP.id)});`;
  const memberships = `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(OP.id)}, ${sqlLit("org_ebatt")}, 'admin', 'all', 1, 'operator'),
  (${sqlLit(OP.id)}, ${sqlLit(OP.orgId)}, 'owner', 'all', 1, 'signup');`;
  const session = `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(OP.sessionId)}, ${sqlLit(OP.id)}, ${sqlLit("ebatt")}, ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, ${sqlLit(OP.orgId)});`;
  runSqlite(`${user}\n${org}\n${memberships}\n${session}`);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["users", 1, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 1, `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`],
    ["memberships", 2, `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`],
    ["personal org", 1, `SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)} AND kind = 'personal'`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
}

interface HostResponse {
  status: number;
  raw: string;
  json: Record<string, unknown> | null;
}

function parseJson(raw: string): Record<string, unknown> | null {
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** A POST with an explicit Host header (node:http; WHATWG fetch cannot set Host). */
function call(body: unknown, cookie?: string, path: string = DRY_RUN_PATH): Promise<HostResponse> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    "user-agent": "ebatt-ra-979-probe",
  };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;
  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path, method: "POST", headers },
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
      req.destroy(new Error(`EBATT-979 POST ${path} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

const resultOf = (res: HostResponse): Record<string, unknown> =>
  (res.json?.result ?? {}) as Record<string, unknown>;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null;

/** The proposed step rows of a successful applyExtractedLoads dry-run result. */
function stepsOf(res: HostResponse): Array<Record<string, unknown>> {
  const patch = resultOf(res).proposedPatch as
    | { loadProfile?: { steps?: unknown } }
    | undefined;
  const steps = patch?.loadProfile?.steps;
  return Array.isArray(steps) ? steps.filter(isRecord) : [];
}

/** One dry-run POST as the seeded operator, asserting the envelope before returning its steps. */
async function propose(scheduleText: string, systemVoltageV: number | null): Promise<Array<Record<string, unknown>> | string> {
  const res = await call(
    { tool: "applyExtractedLoads", input: { scheduleText, systemVoltageV } },
    OP.sessionId,
  );
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  if (res.json?.success !== true) return `POST success ${JSON.stringify(res.json?.success)}`;
  return stepsOf(res);
}

/** RA-979summary: the T1 summary flattens to 1 / 478 / 1 min at 7.90 / 2.50 / 13.30 kW. */
async function summaryLeg(): Promise<LegVerdict> {
  const steps = await propose(T1_SUMMARY, 108);
  if (typeof steps === "string") return steps;
  if (steps.length !== T1_EXPECTED.length) return `got ${steps.length} steps, expected 3`;
  for (let i = 0; i < T1_EXPECTED.length; i += 1) {
    const [duration, loadKw, label] = T1_EXPECTED[i];
    const step = steps[i];
    if (step.durationMinutes !== duration) {
      return `step ${i} duration ${String(step.durationMinutes)}, expected ${duration}`;
    }
    if (typeof step.loadKw !== "number" || Math.abs(step.loadKw - loadKw) > TOLERANCE_KW) {
      return `step ${i} loadKw ${String(step.loadKw)}, expected ${loadKw}`;
    }
    if (step.label !== label) return `step ${i} label ${JSON.stringify(step.label)}, expected ${JSON.stringify(label)}`;
    if (JSON.stringify(Object.keys(step).sort()) !== JSON.stringify(STEP_KEYS)) {
      return `step ${i} own keys ${JSON.stringify(Object.keys(step))}, expected exactly ${JSON.stringify(STEP_KEYS)}`;
    }
  }
  summaryRows = steps;
  return null;
}

/** RA-979period: a different (period) schedule returns different rows. */
async function periodLeg(): Promise<LegVerdict> {
  if (summaryRows.length === 0) return "RA-979summary returned no rows to compare against";
  const steps = await propose(CONTRAST_SUMMARY, 110);
  if (typeof steps === "string") return steps;
  if (steps.length !== CONTRAST_EXPECTED.length) return `got ${steps.length} steps, expected 2`;
  for (let i = 0; i < CONTRAST_EXPECTED.length; i += 1) {
    const [loadKw, label] = CONTRAST_EXPECTED[i];
    const step = steps[i];
    if (typeof step.loadKw !== "number" || Math.abs(step.loadKw - loadKw) > TOLERANCE_KW) {
      return `step ${i} loadKw ${String(step.loadKw)}, expected ${loadKw}`;
    }
    if (step.label !== label) return `step ${i} label ${JSON.stringify(step.label)}, expected ${JSON.stringify(label)}`;
  }
  if (JSON.stringify(steps) === JSON.stringify(summaryRows)) {
    return "the period and summary fixtures returned identical rows";
  }
  return null;
}

/** RA-979gap: an unplaceable schedule proposes nothing; an amps-only one returns needsVoltage. */
async function gapLeg(): Promise<LegVerdict> {
  const unplaceable = await call(
    { tool: "applyExtractedLoads", input: { scheduleText: "Comms, dc, 5kW, 60; broken", systemVoltageV: 480 } },
    OP.sessionId,
  );
  if (unplaceable.status !== 200) return `unplaceable POST status ${unplaceable.status}: ${unplaceable.raw.slice(0, 300)}`;
  const unplaceableResult = resultOf(unplaceable);
  if ("proposedPatch" in unplaceableResult) return "unplaceable schedule still returned a proposedPatch";
  const summary = String(unplaceableResult.summary ?? "");
  if (!summary.includes("Nothing is proposed.")) return `summary does not say nothing is proposed: ${JSON.stringify(summary)}`;
  if (!summary.includes("1 entry could not be read.")) return `summary lost the unreadable-entry count: ${JSON.stringify(summary)}`;
  if (summary.includes("|") || summary.includes("[")) return `summary carries code grammar: ${JSON.stringify(summary)}`;

  const ampsOnly = await call(
    { tool: "applyExtractedLoads", input: { scheduleText: "Comms, dc, 350A, 60", systemVoltageV: null } },
    OP.sessionId,
  );
  if (ampsOnly.status !== 200) return `amps-only POST status ${ampsOnly.status}: ${ampsOnly.raw.slice(0, 300)}`;
  const ampsOnlyResult = resultOf(ampsOnly);
  if (ampsOnlyResult.needsVoltage !== true) return `amps-only needsVoltage ${JSON.stringify(ampsOnlyResult.needsVoltage)}`;
  if ("proposedPatch" in ampsOnlyResult) return "amps-only schedule returned a proposedPatch";
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)}`)
  );
}

function safeCleanup(): void {
  if (!seeded) return;
  try {
    cleanup();
    seeded = false;
  } catch (err) {
    console.error(`EBATT-979 cleanup failed: ${errorText(err)}`);
  }
}

async function seedOnly(): Promise<void> {
  const problem = await preflightProblem();
  if (problem) {
    probe.fail("979seed", problem);
    probe.finish();
    return;
  }
  try {
    seed();
    seeded = true;
    readBack();
    cleanup();
    seeded = false;
    const leftover = leftoverRows();
    probe.check(
      "979seed",
      leftover === 0,
      leftover === 0
        ? "seeded and read back 1 user, 1 session, 1 personal org, 2 memberships; cleanup left 0 rows"
        : `${leftover} of the probe's rows remain`,
    );
  } catch (err) {
    probe.fail("979seed", errorText(err));
  } finally {
    safeCleanup();
  }
  probe.finish();
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("979-pre", host);
    probe.finish();
    return;
  }
  if (SEED_ONLY) return seedOnly();

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("979-pre", problem);
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("979seed", async () => {
    seed();
    seeded = true;
    readBack();
    // Preview reachability: a credential-less POST must be rejected.
    const anonymous = await probeFetch(
      `${BASE_URL}${DRY_RUN_PATH}`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
      { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-979 preview reachability (hostless)" },
    );
    return anonymous.status === 401 ? null : `credential-less POST answered ${anonymous.status}, expected 401`;
  });
  if (!seedOk) {
    safeCleanup();
    probe.finish();
    return;
  }

  try {
    await probe.leg("979summary", summaryLeg);
    await probe.leg("979period", periodLeg);
    await probe.leg("979gap", gapLeg);
  } finally {
    safeCleanup();
  }
  const leftover = leftoverRows();
  const sharedTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  const sharedOrg = count("SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'");
  probe.check(
    "979z",
    leftover === 0 && sharedTenant === 1 && sharedOrg === 1,
    `left ${leftover} seeded row(s); shared tenants ${sharedTenant}, org_ebatt ${sharedOrg}`,
  );
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-979 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
