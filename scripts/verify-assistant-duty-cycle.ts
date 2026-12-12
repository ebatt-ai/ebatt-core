/**
 * EBATT-962 §8.A Runtime Acceptance (Sprint 5, the final sprint) — the Assistant sizes from the
 * saved three-step profile, refuses a document-stated load the profile misses, and the prompt
 * carries the event wording. Browser-free, same-origin, local-D1 backed. No Anthropic key and no
 * model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-duty-cycle
 *   npx tsx scripts/verify-assistant-duty-cycle.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra962 fixtures through scripts/lib/local-d1-sqlite.ts and deletes them
 * in a finally gated on a `seeded` flag. It refuses a non-local BASE_URL before any SQL. Every
 * dry-run request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded
 * session resolves to the ebatt tenant.
 *
 * Legs (each prints `PASS  RA-962…` / `FAIL  RA-962…`; exit 1 on any FAIL):
 *   RA-962seed     users, sessions, personal org, projects, uploads and the profile read back.
 *   RA-962profile  the project request sizes from the saved profile (three duty-cycle rows).
 *   RA-962events   scalar events at 0 and 479 min stay at their own minutes.
 *   RA-962missing  an incomplete saved profile refuses, naming the load the document states
 *                  (`documentedLoad`; EBATT-980 changed the key from `momentaryLoadWatts`).
 *   RA-980whatif   a 360-minute what-if sizes and names the document load it leaves out (EBATT-980).
 *   RA-980truncated an 8-hour project whose profile lost its last step still refuses (EBATT-980).
 *   RA-962prompt   the runtime prompt carries the event wording and the source file stays 657.
 *   RA-962auth     a non-operator admin gets 403, no cookie gets 401; neither body has a result.
 *   RA-971confirm  the T1 loadSummary saves three steps; run twice — summary only, then a summary
 *                  beside an unreadable period schedule (the project is reset between passes).
 *   RA-962z        cleanup leaves none of the probe's rows; the shared tenant and org_ebatt survive.
 *
 * RA-962legB is model-dependent and is printed as an explicit SKIP, never a PASS.
 */
import { request } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { buildRequirementsFromExtraction } from "../src/lib/project-documents/extraction-to-requirements";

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

const probe = createProbe("EBATT-962");
let seeded = false;

const OP = {
  id: "ra962-op",
  email: "ra962-op@e2e.invalid",
  sessionId: "ra962-op-session",
  orgId: "org_u_ra962-op",
};
const NONADMIN = { id: "ra962-nonadmin", email: "ra962-nonadmin@e2e.invalid", sessionId: "ra962-nonadmin-session" };
const USERS = [OP, NONADMIN];
const PROJECT_T1 = "ra962-t1";
const PROJECT_MISSING = "ra962-missing";
const UPLOAD_T1 = "ra962-up-t1";
const UPLOAD_MISSING = "ra962-up-missing";
const PROJECT_971 = "ra971-t1";
const UPLOAD_971 = "ra971-up-t1";
const UPLOAD_971B = "ra971-up-t1b";
const PROJECT_WHATIF = "ra980-whatif";
const PROJECT_TRUNCATED = "ra980-truncated";
const UPLOAD_WHATIF = "ra980-up-whatif";
const UPLOAD_TRUNCATED = "ra980-up-truncated";
const PROJECTS = [PROJECT_T1, PROJECT_MISSING, PROJECT_971, PROJECT_WHATIF, PROJECT_TRUNCATED];
const UPLOADS = [UPLOAD_T1, UPLOAD_MISSING, UPLOAD_971, UPLOAD_971B, UPLOAD_WHATIF, UPLOAD_TRUNCATED];

const T1_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
  { durationMinutes: 1, loadKw: 13.3002, label: "479-480min" },
];
const MISSING_STEPS = [{ ...T1_STEPS[0], loadKw: 2.5002 }, T1_STEPS[1], T1_STEPS[2]];
const profileJson = (steps: unknown): string => JSON.stringify({ presetId: null, steps });
const SIZING_INPUTS = JSON.stringify({
  agingFactor: 1.25,
  designMarginFactor: 1.15,
  sizingTemperatureC: 15,
  endOfDischargeVpc: null,
  designLifeYears: null,
});
const EXTRACTED = JSON.stringify({
  systemVoltage: 108,
  totalContinuousLoad: 23.15,
  loadScheduleSummary: "0-1min: 73.15A; 1-479min: 23.15A; 479-480min: 123.15A",
  loadSummary: "CB tripping, momentary, 50A, 1min, 0",
});

const RA971_URL = `/api/v1/projects/${PROJECT_971}/requirements`;
const RA971_BEFORE_STEPS = [{ durationMinutes: 480, loadKw: 2.5002, label: "Total continuous load" }];
const RA971_SUMMARY =
  "Standing load, continuous, 2500W, 8h; Breaker trip, momentary, 50A, 1min, 0; Breaker close, momentary, 100A, 1min, 479";
const RA971_WRAPPED_SCHEDULE =
  "0-1min: 2500W standing + 50A (10x5A) trip; 1-479min: 2500W standing; 479-480min: 2500W standing + 100A (10x10A) close";
const RA971_PARAMS = { systemVoltage: 108, backupDuration: 8, totalContinuousLoad: 23.15, loadSummary: RA971_SUMMARY };
const RA971_PARAMS_WITH_SCHEDULE = { ...RA971_PARAMS, loadScheduleSummary: RA971_WRAPPED_SCHEDULE };
const RA971_EXPECTED: ReadonlyArray<readonly [number, number]> = [[1, 7.9], [478, 2.5], [1, 13.3]];

/** EBATT-980: a 360-minute what-if profile; its document places the close at 479. */
const WHATIF_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 359, loadKw: 2.5002, label: "1-360min" },
];
/** EBATT-980: an 8-hour project whose saved profile lost the final step (479 minutes). */
const TRUNCATED_STEPS = [
  { durationMinutes: 1, loadKw: 7.9002, label: "0-1min" },
  { durationMinutes: 478, loadKw: 2.5002, label: "1-479min" },
];
const EXTRACTED_WHATIF = JSON.stringify({
  systemVoltage: 108, backupDuration: 8, totalContinuousLoad: 23.15, loadSummary: RA971_SUMMARY,
});

const userIds = (): string => USERS.map((f) => sqlLit(f.id)).join(", ");
const sessionIds = (): string => USERS.map((f) => sqlLit(f.sessionId)).join(", ");
const projectIds = (): string => PROJECTS.map(sqlLit).join(", ");
const uploadIds = (): string => UPLOADS.map(sqlLit).join(", ");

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
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-962 preview reachability (hostless)" },
  );
  return res.status === 401 ? null : `POST ${BASE_URL}${DRY_RUN_PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM project_document_uploads WHERE id IN (${uploadIds()});
DELETE FROM project_contexts WHERE id IN (${projectIds()});
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM organisations WHERE id = ${sqlLit(OP.orgId)};
DELETE FROM users WHERE id IN (${userIds()});`);
}

function projectRow(id: string, name: string, profile: string, backupMinutes = 480): string {
  return `INSERT INTO project_contexts
  (id, tenant_id, user_id, name, stage, project_type, system_voltage_v, load_profile_json,
   backup_time_minutes, temperature_range_json, chemistry_preference, sizing_inputs_json, org_id)
VALUES
  (${sqlLit(id)}, ${sqlLit("ebatt")}, ${sqlLit(OP.id)}, ${sqlLit(name)}, 9, 'battery', 108,
   ${sqlLit(profile)}, ${sqlInt(backupMinutes)}, ${sqlLit('{"min":15,"max":30}')}, 'VRLA', ${sqlLit(SIZING_INPUTS)}, ${sqlLit(OP.orgId)});`;
}

function uploadRow(id: string, projectId: string, extracted: string = EXTRACTED): string {
  return `INSERT INTO project_document_uploads
  (id, user_id, project_id, org_id, filename, file_type, r2_key, file_size_bytes, status, extracted_params)
VALUES
  (${sqlLit(id)}, ${sqlLit(OP.id)}, ${sqlLit(projectId)}, ${sqlLit(OP.orgId)},
   ${sqlLit(`${id}.pdf`)}, 'pdf', ${sqlLit(`ra962/${id}.pdf`)}, ${sqlInt(1)}, 'review', ${sqlLit(extracted)});`;
}

/** Delete-then-insert the two users, sessions, orgs/memberships, projects and uploads. */
function seed(): void {
  cleanup();
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business', 'RA', '962', 'active', ${sqlLit("ebatt")}, 'admin');`).join("\n");
  const orgs = `INSERT INTO organisations (id, slug, kind, name, personal_user_id)
VALUES (${sqlLit(OP.orgId)}, ${sqlLit("u-ra962-op")}, 'personal', 'Personal workspace', ${sqlLit(OP.id)});`;
  const memberships = `INSERT INTO memberships (user_id, org_id, role, project_access, can_see_cost, source)
VALUES
  (${sqlLit(OP.id)}, ${sqlLit("org_ebatt")}, 'admin', 'all', 1, 'operator'),
  (${sqlLit(OP.id)}, ${sqlLit(OP.orgId)}, 'owner', 'all', 1, 'signup');`;
  const sessions = `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active, acting_org_id)
VALUES
  (${sqlLit(OP.sessionId)}, ${sqlLit(OP.id)}, ${sqlLit("ebatt")}, ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, ${sqlLit(OP.orgId)}),
  (${sqlLit(NONADMIN.sessionId)}, ${sqlLit(NONADMIN.id)}, ${sqlLit("ebatt")}, ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1, NULL);`;
  const projects = [
    projectRow(PROJECT_T1, "RA962 T1", profileJson(T1_STEPS)),
    projectRow(PROJECT_MISSING, "RA962 missing", profileJson(MISSING_STEPS)),
    projectRow(PROJECT_971, "RA971 T1", profileJson(RA971_BEFORE_STEPS)),
    projectRow(PROJECT_WHATIF, "RA980 what-if", profileJson(WHATIF_STEPS), 360),
    projectRow(PROJECT_TRUNCATED, "RA980 truncated", profileJson(TRUNCATED_STEPS), 480),
  ].join("\n");
  const uploads = [
    uploadRow(UPLOAD_T1, PROJECT_T1),
    uploadRow(UPLOAD_MISSING, PROJECT_MISSING),
    uploadRow(UPLOAD_971, PROJECT_971, JSON.stringify(RA971_PARAMS)),
    uploadRow(UPLOAD_971B, PROJECT_971, JSON.stringify(RA971_PARAMS_WITH_SCHEDULE)),
    uploadRow(UPLOAD_WHATIF, PROJECT_WHATIF, EXTRACTED_WHATIF),
    uploadRow(UPLOAD_TRUNCATED, PROJECT_TRUNCATED, EXTRACTED_WHATIF),
  ].join("\n");
  runSqlite(`${users}\n${orgs}\n${memberships}\n${sessions}\n${projects}\n${uploads}`);
}

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["users", 2, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 2, `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`],
    ["personal org", 1, `SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)} AND kind = 'personal'`],
    ["projects", 5, `SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${projectIds()})`],
    ["uploads", 6, `SELECT COUNT(*) AS n FROM project_document_uploads WHERE id IN (${uploadIds()})`],
  ];
  for (const [label, want, sql] of expected) {
    const got = count(sql);
    if (got !== want) throw new Error(`seeded ${label} read back ${got}, expected ${want}`);
  }
  const profile = runSqlite(`SELECT load_profile_json FROM project_contexts WHERE id = ${sqlLit(PROJECT_T1)}`)[0]
    ?.load_profile_json;
  const steps = (JSON.parse(String(profile)) as { steps?: unknown[] }).steps;
  if (steps?.length !== 3) throw new Error(`seeded profile read back ${steps?.length ?? 0} steps, expected 3`);
  const params = String(runSqlite(`SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(UPLOAD_T1)}`)[0]
    ?.extracted_params);
  if (!params.includes("loadScheduleSummary")) throw new Error("seeded upload lost its loadScheduleSummary");
  const params971 = String(runSqlite(`SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(UPLOAD_971)}`)[0]
    ?.extracted_params);
  if (!params971.includes("loadSummary")) throw new Error("seeded RA971 upload lost its loadSummary");
  if (params971.includes("loadScheduleSummary")) throw new Error("seeded RA971 upload carries a loadScheduleSummary");
  const whatifProfile = runSqlite(`SELECT load_profile_json FROM project_contexts WHERE id = ${sqlLit(PROJECT_WHATIF)}`)[0]
    ?.load_profile_json;
  const whatifSteps = (JSON.parse(String(whatifProfile)) as { steps?: Array<{ durationMinutes?: number }> }).steps ?? [];
  if (whatifSteps.length !== 2) throw new Error(`seeded what-if profile read back ${whatifSteps.length} steps, expected 2`);
  const whatifTotal = whatifSteps.reduce((n, s) => n + Number(s.durationMinutes ?? 0), 0);
  if (whatifTotal !== 360) throw new Error(`seeded what-if profile totals ${whatifTotal} minutes, expected 360`);
  const whatifParams = String(runSqlite(`SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(UPLOAD_WHATIF)}`)[0]
    ?.extracted_params);
  if (!whatifParams.includes("loadSummary")) throw new Error("seeded what-if upload lost its loadSummary");
  if (whatifParams.includes("loadScheduleSummary")) throw new Error("seeded what-if upload carries a loadScheduleSummary");
}

interface HostResponse { status: number; raw: string; json: Record<string, unknown> | null }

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
    "user-agent": "ebatt-ra-962-probe",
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
      req.destroy(new Error(`EBATT-962 POST ${path} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

const resultOf = (res: HostResponse): Record<string, unknown> =>
  (res.json?.result ?? {}) as Record<string, unknown>;
const errorOf = (res: HostResponse): Record<string, unknown> =>
  (res.json?.error ?? {}) as Record<string, unknown>;

const EXPECTED_CURRENT: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 73.15],
  [1, 479, 23.15],
  [479, 480, 123.15],
];

/** RA-962profile: the project request sizes from the saved three-step profile. */
async function profileLeg(): Promise<LegVerdict> {
  const res = await call({ tool: "calculateIEEE485", projectId: PROJECT_T1 }, OP.sessionId);
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.error !== undefined) return `result carries error ${JSON.stringify(result.error)}`;
  if (result.loadSource !== "profile") return `loadSource ${JSON.stringify(result.loadSource)}`;
  const rows = Array.isArray(result.dutyCycle)
    ? result.dutyCycle.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    : [];
  if (rows.length !== 3) return `dutyCycle has ${rows.length} rows, expected 3`;
  for (let i = 0; i < EXPECTED_CURRENT.length; i += 1) {
    const [start, end, amps] = EXPECTED_CURRENT[i];
    const row = rows[i];
    if (row.startTime !== start || row.endTime !== end) {
      return `row ${i} is ${String(row.startTime)}–${String(row.endTime)}, expected ${start}–${end}`;
    }
    if (typeof row.currentA !== "number" || Math.abs(row.currentA - amps) > 0.06) {
      return `row ${i} currentA ${String(row.currentA)}, expected ${amps} ± 0.06`;
    }
  }
  if (typeof result.requiredCapacityAh !== "number" || result.requiredCapacityAh <= 0) {
    return `requiredCapacityAh ${String(result.requiredCapacityAh)} is not positive`;
  }
  return null;
}

/** RA-962events: scalar events at 0 and 479 min keep their own minutes. */
async function eventsLeg(): Promise<LegVerdict> {
  const res = await call({
    tool: "calculateIEEE485",
    input: {
      totalLoadWatts: 2500,
      autonomyMinutes: 480,
      systemVoltage: 108,
      batteryType: "VRLA",
      momentaryEvents: [
        { label: "CB tripping", amps: 50, startMinute: 0, durationSeconds: 60 },
        { label: "CB close", amps: 100, startMinute: 479, durationSeconds: 60 },
      ],
    },
  }, OP.sessionId);
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.loadSource !== "scalar") return `loadSource ${JSON.stringify(result.loadSource)}`;
  const rows = Array.isArray(result.dutyCycle)
    ? result.dutyCycle.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    : [];
  const has = (start: number, end: number): boolean =>
    rows.some((r) => r.startTime === start && r.endTime === end);
  if (!has(0, 1)) return "dutyCycle has no 0–1 min row";
  if (!has(479, 480)) return "dutyCycle has no 479–480 min row";
  const events = Array.isArray(result.momentaryEvents)
    ? result.momentaryEvents.filter((e): e is Record<string, unknown> => typeof e === "object" && e !== null)
    : [];
  const starts = events.map((e) => e.startMinute);
  if (starts.length !== 2 || starts[0] !== 0 || starts[1] !== 479) {
    return `momentaryEvents start minutes ${JSON.stringify(starts)}, expected [0,479]`;
  }
  return null;
}

/** RA-962missing: an incomplete profile refuses, naming the document's load. */
async function missingLeg(): Promise<LegVerdict> {
  const res = await call({ tool: "calculateIEEE485", projectId: PROJECT_MISSING }, OP.sessionId);
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.needsInput !== true) return `needsInput ${JSON.stringify(result.needsInput)}`;
  const missing = Array.isArray(result.missing) ? result.missing : [];
  if (!missing.includes("documentedLoad")) return `missing ${JSON.stringify(missing)}`;
  if (missing.includes("momentaryLoadWatts")) return `missing still carries momentaryLoadWatts: ${JSON.stringify(missing)}`;
  const error = String(result.error ?? "");
  if (!error.includes("CB tripping")) return `error does not name the load: ${JSON.stringify(error)}`;
  if (!error.includes("50.0 A missing")) return `error does not state the missing amps: ${JSON.stringify(error)}`;
  if (!String(result.detail ?? "").includes("CB tripping")) return `detail does not name the load: ${JSON.stringify(result.detail)}`;
  if ("requiredCapacityAh" in result) return "refusal carries requiredCapacityAh";
  return null;
}

/** RA-980whatif: a 360-minute what-if sizes and names the document load beyond its horizon. */
async function whatifLeg(): Promise<LegVerdict> {
  const res = await call({ tool: "calculateIEEE485", projectId: PROJECT_WHATIF }, OP.sessionId);
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.needsInput !== undefined) return `result carries needsInput ${JSON.stringify(result.needsInput)}`;
  if (result.error !== undefined) return `result carries error ${JSON.stringify(result.error)}`;
  if (result.loadSource !== "profile") return `loadSource ${JSON.stringify(result.loadSource)}`;
  if (typeof result.requiredCapacityAh !== "number" || result.requiredCapacityAh <= 0) {
    return `requiredCapacityAh ${String(result.requiredCapacityAh)} is not positive`;
  }
  const rows = Array.isArray(result.dutyCycle)
    ? result.dutyCycle.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    : [];
  const last = rows[rows.length - 1];
  if (!last || last.endTime !== 360) return `last duty-cycle row ends at ${String(last?.endTime)}, expected 360`;
  const excluded = Array.isArray(result.documentedLoadExclusions)
    ? result.documentedLoadExclusions.filter((r): r is Record<string, unknown> => typeof r === "object" && r !== null)
    : [];
  if (excluded.length !== 1) return `documentedLoadExclusions has ${excluded.length} entries, expected 1`;
  const entry = excluded[0];
  if (entry.label !== "Breaker close" || entry.startMinute !== 479 || entry.endMinute !== 480) {
    return `exclusion ${JSON.stringify(entry)}, expected Breaker close 479–480`;
  }
  if (!String(entry.reason).includes("excluded")) return `exclusion reason ${JSON.stringify(entry.reason)}`;
  const note = result.projectBasisNote;
  if (typeof note !== "string" || !note.includes("Breaker close") || !note.includes("Left out of this sizing")) {
    return `projectBasisNote ${JSON.stringify(note)}`;
  }
  if (res.raw.includes("Momentary load is not set")) return "body says Momentary load is not set";
  if (res.raw.includes("momentaryLoadWatts")) return "body carries momentaryLoadWatts";
  return null;
}

/** RA-980truncated: an 8-hour project whose profile lost its last step still refuses. */
async function truncatedLeg(): Promise<LegVerdict> {
  const res = await call({ tool: "calculateIEEE485", projectId: PROJECT_TRUNCATED }, OP.sessionId);
  if (res.status !== 200) return `POST status ${res.status}: ${res.raw.slice(0, 300)}`;
  const result = resultOf(res);
  if (result.needsInput !== true) return `needsInput ${JSON.stringify(result.needsInput)}`;
  const missing = Array.isArray(result.missing) ? result.missing : [];
  if (missing.length !== 1 || missing[0] !== "documentedLoad") return `missing ${JSON.stringify(missing)}`;
  if (!String(result.detail ?? "").includes("Breaker close")) return `detail does not name the close: ${JSON.stringify(result.detail)}`;
  if ("requiredCapacityAh" in result) return "refusal carries requiredCapacityAh";
  if ("documentedLoadExclusions" in result) return "refusal carries documentedLoadExclusions";
  return null;
}

/** RA-962prompt: the runtime prompt carries the event wording; the source file stays 657 lines. */
async function promptLeg(): Promise<LegVerdict> {
  const { BATTERY_ASSISTANT_PROMPT } = await import("../src/lib/ai/system-prompts");
  if (!BATTERY_ASSISTANT_PROMPT.includes("momentaryEvents")) return "prompt lost momentaryEvents";
  if (!BATTERY_ASSISTANT_PROMPT.includes("IEEE 485 does not ignore")) return "prompt lost the event-credit wording";
  if (BATTERY_ASSISTANT_PROMPT.includes("worst-case convention")) return "prompt carries the old worst-case convention";
  if (BATTERY_ASSISTANT_PROMPT.includes("places the momentary load at the END")) return "prompt places the momentary load at the end";
  const source = readFileSync(join(process.cwd(), "src/lib/ai/system-prompts.ts"), "utf-8");
  const lines = (source.endsWith("\n") ? source.slice(0, -1) : source).split("\n").length;
  return lines <= 657 ? null : `src/lib/ai/system-prompts.ts is ${lines} lines (max 657)`;
}

/** RA-962auth: below operator staff is 403; no cookie is 401; neither body has a result. */
async function authLeg(): Promise<LegVerdict> {
  const forbidden = await call({ tool: "calculateIEEE485", projectId: PROJECT_T1 }, NONADMIN.sessionId);
  if (forbidden.status !== 403) return `POST as NONADMIN status ${forbidden.status}`;
  if (errorOf(forbidden).type !== "authorization_error") return `error.type ${String(errorOf(forbidden).type)}`;
  if (forbidden.raw.includes('"result"')) return "refusal body contains a tool result";
  const anonymous = await call({ tool: "calculateIEEE485", projectId: PROJECT_T1 });
  if (anonymous.status !== 401) return `POST with no cookie status ${anonymous.status}`;
  if (errorOf(anonymous).type !== "authentication_error") return `error.type ${String(errorOf(anonymous).type)}`;
  if (anonymous.raw.includes('"result"')) return "anonymous body contains a tool result";
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM organisations WHERE id = ${sqlLit(OP.orgId)}`) +
    count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id IN (${projectIds()})`) +
    count(`SELECT COUNT(*) AS n FROM project_document_uploads WHERE id IN (${uploadIds()})`)
  );
}

/** The model-dependent reply wording is never a CI leg; print it as an explicit SKIP. */
function skipLegB(): void {
  if (!process.env.ANTHROPIC_API_KEY || process.env.RA962_LEG_B !== "1") {
    console.log("SKIP  RA-962legB  (ANTHROPIC_API_KEY or RA962_LEG_B=1 not set)");
    return;
  }
  console.log("SKIP  RA-962legB  (model replay is the programme check; this probe makes no model call)");
}

function storedParams(uploadId: string): Record<string, unknown> {
  const raw = runSqlite(
    `SELECT extracted_params FROM project_document_uploads WHERE id = ${sqlLit(uploadId)}`,
  )[0]?.extracted_params;
  return JSON.parse(String(raw)) as Record<string, unknown>;
}

function reset971Profile(): void {
  runSqlite(
    `UPDATE project_contexts SET load_profile_json = ${sqlLit(profileJson(RA971_BEFORE_STEPS))} WHERE id = ${sqlLit(PROJECT_971)}`,
  );
}

function read971Steps(): Array<Record<string, unknown>> {
  const raw = runSqlite(
    `SELECT load_profile_json FROM project_contexts WHERE id = ${sqlLit(PROJECT_971)}`,
  )[0]?.load_profile_json;
  const parsed = JSON.parse(String(raw)) as { steps?: unknown };
  return Array.isArray(parsed.steps)
    ? parsed.steps.filter((s): s is Record<string, unknown> => typeof s === "object" && s !== null)
    : [];
}

/** One Confirm & Save pass over the seeded project: mapper → POST → the persisted three steps. */
async function confirmPass(uploadId: string, scheduleExpected: boolean): Promise<LegVerdict> {
  const params = storedParams(uploadId);
  if (typeof params.loadSummary !== "string" || params.loadSummary.trim() === "") {
    return `${uploadId} stored no loadSummary`;
  }
  const hasSchedule =
    typeof params.loadScheduleSummary === "string" && params.loadScheduleSummary.trim() !== "";
  if (hasSchedule !== scheduleExpected) {
    return `${uploadId} loadScheduleSummary presence ${hasSchedule}, expected ${scheduleExpected}`;
  }
  const mapped = buildRequirementsFromExtraction({ params, uploadId });
  if (!mapped.body) return `mapper returned no body for ${uploadId}: ${JSON.stringify(mapped.unmapped)}`;
  const keys = mapped.unmapped.map((u) => u.key);
  if (keys.includes("loadSummary") || keys.includes("totalContinuousLoad")) {
    return `unmapped ${JSON.stringify(keys)}`;
  }
  reset971Profile();
  const res = await call(mapped.body, OP.sessionId, RA971_URL);
  if (res.status !== 200) return `POST requirements ${res.status}: ${res.raw.slice(0, 300)}`;
  if (res.json?.success !== true) return `POST success ${JSON.stringify(res.json?.success)}`;
  const saved = resultOf(res).saved;
  if (!Array.isArray(saved) || !saved.includes("loadProfile")) {
    return `saved ${JSON.stringify(saved)} lacks loadProfile`;
  }
  const steps = read971Steps();
  if (steps.length !== RA971_EXPECTED.length) return `saved ${steps.length} steps, expected 3`;
  for (let i = 0; i < RA971_EXPECTED.length; i += 1) {
    const [duration, loadKw] = RA971_EXPECTED[i];
    const step = steps[i];
    if (step.durationMinutes !== duration) {
      return `step ${i} duration ${String(step.durationMinutes)}, expected ${duration}`;
    }
    if (typeof step.loadKw !== "number" || Math.abs(step.loadKw - loadKw) > 1e-6) {
      return `step ${i} loadKw ${String(step.loadKw)}, expected ${loadKw}`;
    }
  }
  if (steps[1].label !== "Standing load") return `step 1 label ${JSON.stringify(steps[1].label)}`;
  if (steps.some((s) => s.label === "Total continuous load")) return "saved the one-step fallback";
  return null;
}

/** RA-971confirm (A6): the summary saves three steps; then the unreadable schedule falls back to it. */
async function confirmLeg(): Promise<LegVerdict> {
  const first = await confirmPass(UPLOAD_971, false);
  if (first !== null) return `first pass: ${first}`;
  const second = await confirmPass(UPLOAD_971B, true);
  return second === null ? null : `second pass (unreadable schedule): ${second}`;
}

function safeCleanup(): void {
  if (!seeded) return;
  try {
    cleanup();
    seeded = false;
  } catch (err) {
    console.error(`EBATT-962 cleanup failed: ${errorText(err)}`);
  }
}

async function seedOnly(): Promise<void> {
  const problem = await preflightProblem();
  if (problem) {
    probe.fail("962seed", problem);
    skipLegB();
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
      "962seed",
      leftover === 0,
      leftover === 0
        ? "seeded and read back 2 users, 2 sessions, 1 personal org, 5 projects, 6 uploads; cleanup left 0 rows"
        : `${leftover} of the probe's rows remain`,
    );
  } catch (err) {
    probe.fail("962seed", errorText(err));
  } finally {
    safeCleanup();
  }
  skipLegB();
  probe.finish();
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("962-pre", host);
    skipLegB();
    probe.finish();
    return;
  }
  if (SEED_ONLY) return seedOnly();

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("962-pre", problem);
    skipLegB();
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("962seed", async () => {
    seed();
    seeded = true;
    readBack();
    return null;
  });
  if (!seedOk) {
    safeCleanup();
    skipLegB();
    probe.finish();
    return;
  }

  try {
    await probe.leg("962profile", profileLeg);
    await probe.leg("962events", eventsLeg);
    await probe.leg("962missing", missingLeg);
    await probe.leg("980whatif", whatifLeg);
    await probe.leg("980truncated", truncatedLeg);
    await probe.leg("962prompt", promptLeg);
    await probe.leg("962auth", authLeg);
    await probe.leg("971confirm", confirmLeg);
  } finally {
    safeCleanup();
  }
  const leftover = leftoverRows();
  const sharedTenant = count(`SELECT COUNT(*) AS n FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
  const sharedOrg = count("SELECT COUNT(*) AS n FROM organisations WHERE id = 'org_ebatt' AND kind = 'operator'");
  probe.check(
    "962z",
    leftover === 0 && sharedTenant === 1 && sharedOrg === 1,
    `left ${leftover} seeded row(s); shared tenants ${sharedTenant}, org_ebatt ${sharedOrg}`,
  );
  skipLegB();
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-962 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
