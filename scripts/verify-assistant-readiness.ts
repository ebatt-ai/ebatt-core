/**
 * EBATT-923 §8.A Runtime Acceptance — GET /api/v1/projects/{id}/readiness.
 * Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-readiness
 *   npx tsx scripts/verify-assistant-readiness.ts --seed-only   # preflight/seed/readback/cleanup, no HTTP
 *
 * The probe seeds only its own 923e fixtures through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally. It refuses a non-local BASE_URL before any SQL, and it imports NO
 * src/lib/ai/readiness module: it asserts the HTTP door, so an implementation bug cannot make it
 * pass (spec §8.A, plan D14).
 *
 * Fixtures (one user, two orgs, one owner/all membership, one session acting in Org A, four projects):
 *   P_VRLA   Org A, 110 V, vrla    → ieee485, end-of-discharge default 1.85 (ADR-019)
 *   P_LFP    Org A,  48 V, lithium → lfp1, lithium factors, no top-level ageing entry
 *   P_NICAD  Org A,  24 V, NiCd    → ieee485, end-of-discharge 1.0, ageing 1.2
 *   P_OTHER  Org B, 110 V, vrla    → 404 for the Org A session
 *
 * Legs (each prints `PASS  RA-5120-*` / `FAIL  RA-5120-*`; exit 1 on any FAIL):
 *   RA-5120-vrla     the VRLA list names the load, autonomy and temperature; end-of-discharge 1.85.
 *   RA-5120-lfp      the lithium list carries the LFP-1 factors; top-level ageing is absent; 2.8.
 *   RA-5120-nicad    the NiCd defaults are 1.0 V/cell and ageing 1.2.
 *   RA-5120-ready    a complete VRLA record returns ready:true, missing:[].
 *   RA-5120-scope    another org's project is 404; no cookie is 401.
 *   RA-5120-cleanup  every seeded row is gone and the shared ebatt tenants row survives.
 */
import { createProbe, errorText } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const PREFIX = "/api/v1/projects";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const FUTURE = "2099-01-01T00:00:00.000Z";
const TENANT = "ebatt";

const USER_ID = "923e0000-0000-4000-8000-0000000000a0";
const EMAIL = "923e-readiness@e2e.invalid";
const ORG_A = `org_u_${USER_ID}`;
const ORG_B = "org_923e_other";
const SESSION_ID = "923e0000-0000-4000-8000-0000000000c1";
const P_VRLA = "923e0000-0000-4000-8000-000000000001";
const P_LFP = "923e0000-0000-4000-8000-000000000002";
const P_NICAD = "923e0000-0000-4000-8000-000000000003";
const P_OTHER = "923e0000-0000-4000-8000-000000000004";
const PROJECT_IDS = [P_VRLA, P_LFP, P_NICAD, P_OTHER];

const probe = createProbe("EBATT-923");

type Json = Record<string, unknown>;

interface ApiCall {
  status: number;
  json: Json | null;
  text: string;
}

let seeded = false;

function asObject(value: unknown): Json | null {
  return typeof value === "object" && value !== null ? (value as Json) : null;
}

function parseJson(raw: string): Json | null {
  try {
    return asObject(JSON.parse(raw));
  } catch (error) {
    void error;
    return null;
  }
}

/** `result` from the shipped envelope, or null. */
function resultOf(call: ApiCall): Json | null {
  return asObject(call.json?.result);
}

/** `error` from the shipped envelope, or an empty object. */
function errorOf(call: ApiCall): Json {
  return asObject(call.json?.error) ?? {};
}

/** The `key` of every missing entry, in order. */
function missingKeys(call: ApiCall): string[] {
  const missing = resultOf(call)?.missing;
  if (!Array.isArray(missing)) return [];
  return missing.flatMap((entry) => {
    const object = asObject(entry);
    return typeof object?.key === "string" ? [object.key] : [];
  });
}

/** The missing entry named `key`, or null. */
function entryOf(call: ApiCall, key: string): Json | null {
  const missing = resultOf(call)?.missing;
  if (!Array.isArray(missing)) return null;
  for (const entry of missing) {
    const object = asObject(entry);
    if (object?.key === key) return object;
  }
  return null;
}

/** First column of the first row as a string; "" when no row came back. */
function valueOf(sql: string): string {
  const rows = runSqlite(sql);
  const row = rows[0];
  if (row === undefined) return "";
  const value = row[Object.keys(row)[0]];
  return value === null || value === undefined ? "" : String(value);
}

/** `BASE_URL` must be local: the probe seeds local D1. Run before any SQL. */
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

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM project_contexts WHERE id IN (${PROJECT_IDS.map(sqlLit).join(", ")});
DELETE FROM memberships WHERE user_id = ${sqlLit(USER_ID)};
DELETE FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)});
DELETE FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)};
DELETE FROM users WHERE id = ${sqlLit(USER_ID)} OR email = ${sqlLit(EMAIL)};`);
}

/** Delete-then-insert the user, two orgs, membership, session and four projects. */
function seed(): void {
  cleanup();
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(EMAIL)}, 1, 'e2e.invalid', 'business',
   'RA', '923', 'active', ${sqlLit(TENANT)}, 'user');
INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES
  (${sqlLit(ORG_A)}, '923e-personal', 'personal', 'RA 923 personal', ${sqlLit(USER_ID)}),
  (${sqlLit(ORG_B)}, '923e-other', 'business', 'RA 923 other', NULL);
INSERT INTO memberships
  (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(USER_ID)}, ${sqlLit(ORG_A)}, 'owner', 'all', 1, 'signup');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(SESSION_ID)}, ${sqlLit(USER_ID)}, ${sqlLit(TENANT)},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, ${sqlLit(ORG_A)});
INSERT INTO project_contexts
  (id, user_id, name, org_id, system_voltage_v, chemistry_preference)
VALUES
  (${sqlLit(P_VRLA)}, ${sqlLit(USER_ID)}, 'RA-5120 VRLA', ${sqlLit(ORG_A)}, 110, 'vrla'),
  (${sqlLit(P_LFP)}, ${sqlLit(USER_ID)}, 'RA-5120 LFP', ${sqlLit(ORG_A)}, 48, 'lithium'),
  (${sqlLit(P_NICAD)}, ${sqlLit(USER_ID)}, 'RA-5120 NiCd', ${sqlLit(ORG_A)}, 24, 'NiCd'),
  (${sqlLit(P_OTHER)}, ${sqlLit(USER_ID)}, 'RA-5120 OTHER', ${sqlLit(ORG_B)}, 110, 'vrla');`);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const projects = valueOf(
    `SELECT COUNT(*) FROM project_contexts WHERE id IN (${PROJECT_IDS.map(sqlLit).join(", ")})`,
  );
  const users = valueOf(`SELECT COUNT(*) FROM users WHERE id = ${sqlLit(USER_ID)}`);
  const orgs = valueOf(
    `SELECT COUNT(*) FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`,
  );
  const memberships = valueOf(
    `SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(USER_ID)} AND org_id = ${sqlLit(ORG_A)}`,
  );
  const sessions = valueOf(`SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`);
  if (
    users !== "1" || orgs !== "2" || memberships !== "1" || sessions !== "1" || projects !== "4"
  ) {
    throw new Error(
      `seed readback users=${users} orgs=${orgs} memberships=${memberships} ` +
        `sessions=${sessions} projects=${projects}, expected 1/2/1/1/4`,
    );
  }
}

/** The local-D1 rows the probe depends on; then, unless seed-only, the preview answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    const tenants = valueOf(
      `SELECT COUNT(*) FROM tenants WHERE domain = ${sqlLit("ebatt.ai")}`,
    );
    if (tenants !== "1") {
      return "local D1 has no tenants row for ebatt.ai — run `npx wrangler d1 migrations apply DB --local --config wrangler.jsonc` first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  try {
    const res = await probeFetch(
      `${BASE_URL}${PREFIX}/${P_VRLA}/readiness`,
      {},
      { retries: 0, timeoutMs: TIMEOUT_MS, label: "EBATT-923 preview reachability (no cookie)" },
    );
    if (res.status !== 401) {
      return `GET ${PREFIX}/${P_VRLA}/readiness without credentials answered ${res.status}, expected 401 — is the preview running?`;
    }
  } catch (err) {
    return `preview unreachable: ${errorText(err)}`;
  }
  return null;
}

/** A buffered GET against the preview with the probe's own cookie when given. */
async function get(path: string, sessionId?: string): Promise<ApiCall> {
  const headers: Record<string, string> = {};
  if (sessionId) headers.cookie = `${SESSION_COOKIE}=${sessionId}`;
  const res = await probeFetch(`${BASE_URL}${path}`, { headers }, {
    retries: 0,
    timeoutMs: TIMEOUT_MS,
    label: `EBATT-923 GET ${path}`,
  });
  return { status: res.status, json: parseJson(res.text), text: res.text };
}

function readinessPath(projectId: string): string {
  return `${PREFIX}/${projectId}/readiness`;
}

async function legVrla(): Promise<string | null> {
  const call = await get(readinessPath(P_VRLA), SESSION_ID);
  if (call.status !== 200) return `GET status ${call.status}: ${call.text.slice(0, 200)}`;
  const result = resultOf(call);
  if (call.json?.success !== true || !result) return "response is not a success envelope";
  if (result.ready !== false) return `ready ${JSON.stringify(result.ready)}`;
  if (result.method !== "ieee485") return `method ${JSON.stringify(result.method)}`;
  if (result.chemistry !== "vrla") return `chemistry ${JSON.stringify(result.chemistry)}`;
  const keys = missingKeys(call);
  for (const key of ["loads", "autonomyMinutes", "temperature"]) {
    if (!keys.includes(key)) return `missing keys [${keys.join(", ")}] lack ${key}`;
  }
  const eodv = entryOf(call, "endOfDischargeVoltage");
  if (!eodv) return "no endOfDischargeVoltage entry";
  if (eodv.defaultable !== true) return "endOfDischargeVoltage is not defaultable";
  if (eodv.default !== 1.85) return `endOfDischargeVoltage default ${JSON.stringify(eodv.default)}`;
  if (typeof eodv.defaultSource !== "string" || !eodv.defaultSource.includes("ADR-019")) {
    return `endOfDischargeVoltage defaultSource ${JSON.stringify(eodv.defaultSource)}`;
  }
  return null;
}

async function legLfp(): Promise<string | null> {
  const call = await get(readinessPath(P_LFP), SESSION_ID);
  if (call.status !== 200) return `GET status ${call.status}: ${call.text.slice(0, 200)}`;
  const result = resultOf(call);
  if (call.json?.success !== true || !result) return "response is not a success envelope";
  if (result.ready !== false) return `ready ${JSON.stringify(result.ready)}`;
  if (result.method !== "lfp1") return `method ${JSON.stringify(result.method)}`;
  const keys = missingKeys(call);
  for (const key of ["lithium.usableFraction", "lithium.endOfLifeFraction"]) {
    if (!keys.includes(key)) return `missing keys [${keys.join(", ")}] lack ${key}`;
  }
  if (keys.includes("agingFactor")) return "top-level agingFactor is present";
  const eodv = entryOf(call, "endOfDischargeVoltage");
  if (!eodv) return "no endOfDischargeVoltage entry";
  if (eodv.default !== 2.8) return `endOfDischargeVoltage default ${JSON.stringify(eodv.default)}`;
  return null;
}

async function legNicad(): Promise<string | null> {
  const call = await get(readinessPath(P_NICAD), SESSION_ID);
  if (call.status !== 200) return `GET status ${call.status}: ${call.text.slice(0, 200)}`;
  const result = resultOf(call);
  if (call.json?.success !== true || !result) return "response is not a success envelope";
  if (result.method !== "ieee485") return `method ${JSON.stringify(result.method)}`;
  const eodv = entryOf(call, "endOfDischargeVoltage");
  if (!eodv) return "no endOfDischargeVoltage entry";
  if (eodv.default !== 1.0) return `endOfDischargeVoltage default ${JSON.stringify(eodv.default)}`;
  const aging = entryOf(call, "agingFactor");
  if (!aging) return "no agingFactor entry";
  if (aging.default !== 1.2) return `agingFactor default ${JSON.stringify(aging.default)}`;
  return null;
}

/** A complete VRLA record: the UPDATE from spec §8.A, then ready:true, missing:[]. */
async function legReady(): Promise<string | null> {
  runSqlite(`UPDATE project_contexts
   SET load_profile_json = ${sqlLit('{"presetId":null,"steps":[{"durationMinutes":240,"loadKw":2,"label":"RA-5120 load"}]}')},
       backup_time_minutes = 240,
       temperature_range_json = ${sqlLit('{"min":15,"max":30}')},
       sizing_inputs_json = ${sqlLit('{"agingFactor":1.25,"endOfDischargeVpc":1.85,"designMarginFactor":1.15,"designLifeYears":null,"sizingTemperatureC":15}')}
 WHERE id = ${sqlLit(P_VRLA)}`);
  const call = await get(readinessPath(P_VRLA), SESSION_ID);
  if (call.status !== 200) return `GET status ${call.status}: ${call.text.slice(0, 200)}`;
  const result = resultOf(call);
  if (call.json?.success !== true || !result) return "response is not a success envelope";
  if (result.ready !== true) return `ready ${JSON.stringify(result.ready)}`;
  const missing = result.missing;
  if (!Array.isArray(missing) || missing.length !== 0) {
    return `missing ${JSON.stringify(missing)}`;
  }
  return null;
}

async function legScope(): Promise<string | null> {
  const foreign = await get(readinessPath(P_OTHER), SESSION_ID);
  if (foreign.status !== 404) return `another org's project status ${foreign.status}`;
  if (errorOf(foreign).message !== "Project not found") {
    return `another org's project message ${JSON.stringify(errorOf(foreign).message)}`;
  }
  const anonymous = await get(readinessPath(P_VRLA));
  if (anonymous.status !== 401) return `no-cookie status ${anonymous.status}`;
  if (errorOf(anonymous).type !== "authentication_error") {
    return `no-cookie error.type ${JSON.stringify(errorOf(anonymous).type)}`;
  }
  return null;
}

/** After cleanup: every seeded id is gone and the shared tenants row survives. */
async function legCleanup(): Promise<string | null> {
  const projects = valueOf(
    `SELECT COUNT(*) FROM project_contexts WHERE id IN (${PROJECT_IDS.map(sqlLit).join(", ")})`,
  );
  const users = valueOf(`SELECT COUNT(*) FROM users WHERE id = ${sqlLit(USER_ID)}`);
  const orgs = valueOf(
    `SELECT COUNT(*) FROM organisations WHERE id IN (${sqlLit(ORG_A)}, ${sqlLit(ORG_B)})`,
  );
  const memberships = valueOf(`SELECT COUNT(*) FROM memberships WHERE user_id = ${sqlLit(USER_ID)}`);
  const sessions = valueOf(`SELECT COUNT(*) FROM user_sessions WHERE id = ${sqlLit(SESSION_ID)}`);
  if (
    projects !== "0" || users !== "0" || orgs !== "0" || memberships !== "0" || sessions !== "0"
  ) {
    return `cleanup left projects=${projects} users=${users} orgs=${orgs} memberships=${memberships} sessions=${sessions}`;
  }
  const tenants = valueOf(`SELECT COUNT(*) FROM tenants WHERE domain = ${sqlLit("ebatt.ai")}`);
  if (tenants !== "1") return `shared ebatt tenants row count ${tenants}`;
  return null;
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("5120-pre", host);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("5120-seed", problem);
      probe.finish();
      return;
    }
    try {
      seed();
      seeded = true;
      readBack();
      probe.pass("5120-seed", "seeded 1 user, 2 orgs, 1 membership, 1 session, 4 projects");
    } catch (err) {
      probe.fail("5120-seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
        } catch (err) {
          console.error(`EBATT-923 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("5120-pre", problem);
    probe.finish();
    return;
  }

  let cleanupError = "";
  try {
    seed();
    seeded = true;
    await probe.leg("5120-vrla", legVrla);
    await probe.leg("5120-lfp", legLfp);
    await probe.leg("5120-nicad", legNicad);
    await probe.leg("5120-ready", legReady);
    await probe.leg("5120-scope", legScope);
  } catch (err) {
    probe.fail("5120-setup", errorText(err));
  } finally {
    if (seeded) {
      try {
        cleanup();
      } catch (err) {
        cleanupError = errorText(err);
      }
    }
  }
  if (seeded) {
    if (cleanupError) probe.fail("5120-cleanup", cleanupError);
    else await probe.leg("5120-cleanup", legCleanup);
  }
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-923 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
