/**
 * EBATT-957 §8.A Runtime Acceptance — the reply-check key map and the sentence drop.
 * Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npm run preview:local -- --port 8788            # in its own shell
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-reply-sources
 *   npx tsx scripts/verify-assistant-reply-sources.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra957 users and sessions through scripts/lib/local-d1-sqlite.ts
 * and deletes them in a finally. It refuses a non-local BASE_URL before any SQL. Every
 * request sends `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded
 * session resolves to the ebatt tenant.
 *
 *   OP        role admin, org_ebatt member  → operator staff
 *   PLAIN     role user,  no membership     → creator scope (RA-957d in Sprint 3)
 *   NONADMIN  role user,  no membership     → below the role floor
 *
 * Legs (each prints `PASS  RA-957…` / `FAIL  RA-957…`; exit 1 on any FAIL):
 *   RA-957seed  the three users/sessions and the one operator membership read back;
 *               a credential-free POST answers 401; the NONADMIN session answers 403.
 *   RA-957a     operator dry run of T1's `8 h, 15–30 °C, 23.15 A, 1.85 V/cell` → zero violations.
 *   RA-957b     dry run with one invented 319 Ah and a sourced 15 °C → exactly one
 *               unsourced_number, and the shipped replaceOffendingParagraphs returns
 *               `The room is 15 °C.` with no fallback sentence.
 *   RA-957d     a bare create (no application) stores NULL, and the read-back and the
 *               project_contexts row both carry no application.
 *   RA-957z     cleanup leaves none of the probe's rows (including the created project) behind.
 */
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { replaceOffendingParagraphs } from "../src/lib/ai/reply-check/transform";
import { REPLY_FALLBACK_SENTENCES, type ReplyViolation } from "../src/lib/ai/reply-check/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const PATH = "/api/v1/admin/ai/reply-check";
const PROJECTS_PATH = "/api/v1/projects";
const PROJECT_NAME = "RA-957 no application";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-957");
let seeded = false;
let createdProjectId: string | null = null;

interface Fixture {
  readonly id: string;
  readonly email: string;
  readonly role: "user" | "admin";
  readonly sessionId: string;
}

const OP: Fixture = { id: "ra957-op", email: "ra957-op@e2e.invalid", role: "admin", sessionId: "ra957-op-session" };
const PLAIN: Fixture = { id: "ra957-plain", email: "ra957-plain@e2e.invalid", role: "user", sessionId: "ra957-plain-session" };
const NONADMIN: Fixture = { id: "ra957-nonadmin", email: "ra957-nonadmin@e2e.invalid", role: "user", sessionId: "ra957-nonadmin-session" };
const USERS = [OP, PLAIN, NONADMIN];

/** T1's documented extraction (PRD §W5): 108 V, 8 h, 23.15 A, 15–30 °C, 1.85 V/cell. */
const T1_PARAMS = {
  systemVoltage: 108,
  backupDuration: 8,
  totalContinuousLoad: 23.15,
  ambientTemperature: 15,
  ambientTemperatureMin: 15,
  ambientTemperatureMax: 30,
  endOfDischargeVpc: 1.85,
  designMarginPercent: 15,
};
const T1_TOOL_RESULTS = [
  { toolName: "interpretProjectDocument", input: { uploadId: "ra957-t1" }, output: { status: "ready", params: T1_PARAMS } },
  { toolName: "calculateIEEE485", input: { systemVoltage: 108 }, output: { requiredCapacityAh: 319, avgCurrentA: 23.15, totalDurationHours: 8 } },
];
const T1_TEXT = "8 h, 15–30 °C, 23.15 A, 1.85 V/cell";
const MIXED_TEXT = "The bank is 319 Ah. The room is 15 °C.";
const MIXED_TOOL_RESULTS = [{ toolName: "calculateIEEE485", input: {}, output: { temperature: 15 } }];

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

/** The local-D1 rows the probe depends on; then, unless seed-only, the route is reachable. */
async function preflightProblem(): Promise<string | null> {
  try {
    const tenant = runSqlite(`SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`);
    if (tenant.length !== 1) {
      return `local D1 has no tenants row for domain ${EBATT_HOST} — run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` first`;
    }
    const operatorOrg = runSqlite(
      `SELECT id FROM organisations WHERE id = ${sqlLit("org_ebatt")} AND kind = ${sqlLit("operator")}`,
    );
    if (operatorOrg.length !== 1) {
      return "local D1 has no operator organisation org_ebatt — run the local migrations first";
    }
  } catch (err) {
    return `local D1 unavailable: ${errorText(err)}`;
  }
  if (SEED_ONLY) return null;
  const res = await probeFetch(`${BASE_URL}${PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-957 preview reachability (hostless)" });
  if (res.status !== 401) {
    return `POST ${BASE_URL}${PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
  }
  return null;
}

/** Deletes only the rows this probe seeds/creates, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM project_contexts WHERE user_id = ${sqlLit(PLAIN.id)} AND name = ${sqlLit(PROJECT_NAME)};
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM users WHERE id IN (${userIds()});`);
  createdProjectId = null;
}

/** Delete-then-insert the three users, their sessions and the one operator membership. */
function seed(): void {
  cleanup();
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '957', 'active', ${sqlLit("ebatt")}, ${sqlLit(f.role)});`).join("\n");
  const sessions = USERS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(f.sessionId)}, ${sqlLit(f.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);`).join("\n");
  const membership = `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES (${sqlLit(OP.id)}, ${sqlLit("org_ebatt")}, 'admin', 'operator');`;
  runSqlite(`${users}\n${sessions}\n${membership}`);
}

/** Rows matching `sql`'s single `n` column. */
function count(sql: string): number {
  const rows = runSqlite(sql);
  return Number(rows[0]?.n ?? 0);
}

/** Reads the seeded rows back; throws with the mismatch on a failed seed. */
function readBack(): void {
  const expected: Array<[string, number, string]> = [
    ["users", 3, `SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`],
    ["sessions", 3, `SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`],
    ["operator memberships", 1, `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP.id)} AND org_id = ${sqlLit("org_ebatt")} AND role = 'admin'`],
    ["non-operator memberships", 0, `SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${sqlLit(PLAIN.id)}, ${sqlLit(NONADMIN.id)})`],
    ["operator-org facts", 1, `SELECT COUNT(*) AS n FROM memberships m JOIN organisations o ON o.id = m.org_id WHERE m.user_id = ${sqlLit(OP.id)} AND o.kind = 'operator'`],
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
function call(body: unknown, cookie?: string): Promise<HostResponse> {
  const payload = JSON.stringify(body);
  const headers: Record<string, string> = {
    host: EBATT_HOST,
    connection: "close",
    "accept-encoding": "identity",
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
    "user-agent": "ebatt-ra-957-probe",
  };
  if (cookie) headers.cookie = `${SESSION_COOKIE}=${cookie}`;

  return new Promise((resolve, reject) => {
    const req = request(
      { hostname: BASE.hostname, port: BASE.port, path: PATH, method: "POST", headers },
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
      req.destroy(new Error(`EBATT-957 POST ${PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function errorBody(res: HostResponse): Record<string, unknown> {
  return (res.json?.error ?? {}) as Record<string, unknown>;
}

function rawViolations(res: HostResponse): Array<Record<string, unknown>> {
  const result = res.json?.result;
  if (typeof result !== "object" || result === null) return [];
  const violations = (result as Record<string, unknown>).violations;
  return Array.isArray(violations)
    ? violations.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
}

function toViolations(raw: Array<Record<string, unknown>>): ReplyViolation[] {
  return raw.map((v) => ({
    kind: v.kind as ReplyViolation["kind"],
    match: String(v.match),
    sentence: String(v.sentence),
  }));
}

/** The credential-free 401 and the non-admin 403 (the operator gate). */
async function operatorGateProblem(): Promise<string | null> {
  const anonymous = await call({});
  if (anonymous.status !== 401) return `credential-free POST status ${anonymous.status}`;
  if (errorBody(anonymous).type !== "authentication_error") return `anonymous error.type ${String(errorBody(anonymous).type)}`;
  if (anonymous.raw.includes('"violations"')) return "anonymous body contains violations";

  const nonadmin = await call({ text: T1_TEXT, toolResults: T1_TOOL_RESULTS }, NONADMIN.sessionId);
  if (nonadmin.status !== 403) return `NONADMIN POST status ${nonadmin.status}`;
  if (errorBody(nonadmin).type !== "authorization_error") return `NONADMIN error.type ${String(errorBody(nonadmin).type)}`;
  if (nonadmin.raw.includes('"violations"')) return "NONADMIN body contains violations";
  return null;
}

async function legT1(): Promise<LegVerdict> {
  const res = await call({ text: T1_TEXT, toolResults: T1_TOOL_RESULTS }, OP.sessionId);
  if (res.status !== 200) return `POST as OP status ${res.status}: ${res.raw.slice(0, 200)}`;
  const violations = rawViolations(res);
  return violations.length === 0 ? null : `violations ${JSON.stringify(violations)}`;
}

async function legSentenceDrop(): Promise<LegVerdict> {
  const res = await call({ text: MIXED_TEXT, toolResults: MIXED_TOOL_RESULTS }, OP.sessionId);
  if (res.status !== 200) return `POST as OP status ${res.status}: ${res.raw.slice(0, 200)}`;
  const raw = rawViolations(res);
  const unsourced = raw.filter((v) => v.kind === "unsourced_number");
  if (unsourced.length !== 1) return `unsourced_number count ${unsourced.length}: ${JSON.stringify(raw)}`;
  if (unsourced[0]?.match !== "319 Ah") return `unsourced match ${String(unsourced[0]?.match)}`;
  const released = replaceOffendingParagraphs(MIXED_TEXT, toViolations(raw));
  if (released !== "The room is 15 °C.") return `released ${JSON.stringify(released)}`;
  if (released.includes(REPLY_FALLBACK_SENTENCES.unsourced_number)) return "released text carries the unsourced fallback";
  return null;
}

/** `result` from an envelope `{ success, result, … }`, or null when it is not an object. */
function resultRecord(raw: string): Record<string, unknown> | null {
  const result = parseJson(raw)?.result;
  return typeof result === "object" && result !== null ? (result as Record<string, unknown>) : null;
}

/**
 * RA-957d: a bare create from `/projects/new` sends no `application`; the row and the
 * project record must carry NULL. The plain user is creator scope (no membership).
 * `call()` hardcodes the admin PATH, so this leg uses `probeFetch` with the seeded cookie.
 */
async function legProjectCreate(): Promise<LegVerdict> {
  const cookie = `${SESSION_COOKIE}=${PLAIN.sessionId}`;
  const create = await probeFetch(
    `${BASE_URL}${PROJECTS_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify({ name: PROJECT_NAME }),
    },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-957 RA-957d create" },
  );
  if (create.status !== 201) return `POST ${PROJECTS_PATH} as PLAIN status ${create.status}: ${create.text.slice(0, 200)}`;
  const created = resultRecord(create.text)?.project;
  if (typeof created !== "object" || created === null) return `POST ${PROJECTS_PATH} result.project is not an object: ${create.text.slice(0, 200)}`;
  const project = created as Record<string, unknown>;
  if (project.application !== null) return `created application ${JSON.stringify(project.application)}, expected null`;
  if (typeof project.id !== "string" || project.id.length === 0) return `created project id ${JSON.stringify(project.id)} is not a non-empty string`;
  createdProjectId = project.id;

  const path = `${PROJECTS_PATH}/${encodeURIComponent(project.id)}`;
  const read = await probeFetch(
    `${BASE_URL}${path}`,
    { headers: { cookie } },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-957 RA-957d read" },
  );
  if (read.status !== 200) return `GET ${path} as PLAIN status ${read.status}: ${read.text.slice(0, 200)}`;
  const readBack = resultRecord(read.text)?.project;
  if (typeof readBack !== "object" || readBack === null) return `GET ${path} result.project is not an object: ${read.text.slice(0, 200)}`;
  const application = (readBack as Record<string, unknown>).application;
  if (application !== null) return `read-back application ${JSON.stringify(application)}, expected null`;

  const rows = runSqlite(`SELECT application FROM project_contexts WHERE id = ${sqlLit(createdProjectId)}`);
  if (rows.length !== 1) return `project_contexts rows for the created id: ${rows.length}, expected 1`;
  if (rows[0]?.application !== null) return `stored application ${JSON.stringify(rows[0]?.application)}, expected null`;
  return null;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM project_contexts WHERE user_id = ${sqlLit(PLAIN.id)} AND name = ${sqlLit(PROJECT_NAME)}`)
  );
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("957-pre", host);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("957seed", problem);
      probe.finish();
      return;
    }
    try {
      seed();
      seeded = true;
      readBack();
      probe.pass("957seed", "seeded 3 users, 3 sessions, 1 operator membership");
    } catch (err) {
      probe.fail("957seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
          seeded = false;
        } catch (err) {
          console.error(`EBATT-957 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    const leftover = leftoverRows();
    probe.check("957z", leftover === 0, `${leftover} of the probe's rows remain`);
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("957-pre", problem);
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("957seed", async () => {
    seed();
    seeded = true;
    readBack();
    return operatorGateProblem();
  });
  if (!seedOk) {
    // §8.A: the HTTP legs are not run when the seed failed; cleanup still tries.
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-957 cleanup failed: ${errorText(err)}`);
    }
    probe.finish();
    return;
  }

  try {
    await probe.leg("957a", legT1);
    await probe.leg("957b", legSentenceDrop);
    await probe.leg("957d", legProjectCreate);
  } finally {
    if (seeded) {
      try {
        cleanup();
        seeded = false;
      } catch (err) {
        console.error(`EBATT-957 cleanup failed: ${errorText(err)}`);
      }
    }
  }
  const leftover = leftoverRows();
  probe.check("957z", leftover === 0, `${leftover} of the probe's rows remain`);
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-957 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
