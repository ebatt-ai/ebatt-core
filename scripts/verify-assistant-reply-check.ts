/**
 * EBATT-924 §8.A Runtime Acceptance — the operator reply-check route.
 * Browser-free, same-origin, local-D1 backed. No Anthropic key and no model call.
 *
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx opennextjs-cloudflare build
 *   node scripts/preview-local.mjs --config-only
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc -- --port 8788
 *   BASE_URL=http://localhost:8788 npm run verify -- assistant-reply-check
 *   npx tsx scripts/verify-assistant-reply-check.ts --seed-only   # preflight/seed/cleanup, no HTTP
 *
 * The probe seeds only its ra924 fixtures through scripts/lib/local-d1-sqlite.ts and deletes
 * them in a finally. It refuses a non-local BASE_URL before any SQL. Every request sends
 * `Host: ebatt.ai` (node:http; WHATWG fetch cannot set Host) so the seeded session resolves to
 * the ebatt tenant.
 *
 *   OP_OPERATOR  role admin, org_ebatt member  → operator staff
 *   NONADMIN     role user,  no membership     → below the role floor
 *   TARGET       role user,  owns the project  → the stored turn's owner
 *
 * Legs (each prints `PASS  RA-924…` / `FAIL  RA-924…`; exit 1 on any FAIL):
 *   RA-924seed    the three users, sessions, membership, project, three threads and six messages read back.
 *   RA-924excl    POST { messageId } on the excluded turn → 200 excluded_recommended / TS-LFP300AHA.
 *   RA-924clean   POST { messageId } on the clean turn → 200 with no violation.
 *   RA-924method  POST { messageId } on the lithium turn → 200 method_misnamed.
 *   RA-924forbid  the same POST as NONADMIN → 403; with no cookie → 401; no violation body.
 *   RA-3361       dry-run override triple sources "8 h"/"6 h"; "9 h" is still unsourced_number.
 *   RA-924z       cleanup leaves none of the probe's rows behind.
 *
 * Fixture note: ai_threads carries UNIQUE(user_id, project_context_id) WHERE status='active'
 * (migration 0050), so the three threads share the target's project with one active row; the
 * clean and lithium threads are archived. The loader does not filter thread status.
 */
import { request } from "node:http";
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch, resolveTimeoutMs } from "./lib/probe-fetch";
import { sqlInt, sqlLit } from "./lib/probe-sql";
import { runSqlite } from "./lib/local-d1-sqlite";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);
const SEED_ONLY = process.argv.includes("--seed-only");
const BASE = new URL(BASE_URL);
const EBATT_HOST = "ebatt.ai";
const PATH = "/api/v1/admin/ai/reply-check";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const SESSION_COOKIE = SESSION_CONFIG.COOKIE_NAME;
const FUTURE = "2099-01-01T00:00:00.000Z";
const HTTP_UNKNOWN = 0;

const probe = createProbe("EBATT-924");
let seeded = false;

interface Fixture {
  readonly id: string;
  readonly email: string;
  readonly role: "user" | "admin";
  readonly sessionId: string;
}

const OP_OPERATOR: Fixture = {
  id: "ra924-op",
  email: "ra924-op@e2e.invalid",
  role: "admin",
  sessionId: "ra924-op-session",
};
const NONADMIN: Fixture = {
  id: "ra924-nonadmin",
  email: "ra924-nonadmin@e2e.invalid",
  role: "user",
  sessionId: "ra924-nonadmin-session",
};
const TARGET: Fixture = {
  id: "ra924-target",
  email: "ra924-target@e2e.invalid",
  role: "user",
  sessionId: "ra924-target-session",
};
const USERS = [OP_OPERATOR, NONADMIN, TARGET];
const PROJECT_ID = "ra924-project";
const MODEL_ID = "ra924-model";

const EXCLUDED_OUTPUT = {
  excluded: {
    totalCount: 1,
    byCause: { discharge_data_absent: 1 },
    sample: [{
      manufacturer: "EverExceed",
      modelName: "TS-LFP300AHA",
      cause: "discharge_data_absent",
      reason: "No published discharge rows at 2.8 V/cell.",
    }],
    modelNames: ["TS-LFP300AHA"],
  },
};
const LITHIUM_OUTPUT = {
  requiredCapacityAh: 227,
  lithiumSizing: { methodVersion: "LFP-1" },
};
// EBATT-3361: the override question carries both figures under one named key.
const OVERRIDE_OUTPUT = {
  needsConfirmation: true,
  overrides: [{ key: "autonomyMinutes", project: 480, proposed: 360 }],
  message: "",
};

interface TurnFixture {
  readonly threadId: string;
  readonly status: "active" | "archived";
  readonly messageId: string;
  readonly toolMessageId: string;
  readonly text: string;
  readonly output: unknown;
}

const TURNS: ReadonlyArray<TurnFixture> = [
  {
    threadId: "ra924-thread-excl",
    status: "active",
    messageId: "ra924-msg-excl",
    toolMessageId: "ra924-msg-excl-tool",
    text: "I recommend the TS-LFP300AHA.",
    output: EXCLUDED_OUTPUT,
  },
  {
    threadId: "ra924-thread-clean",
    status: "archived",
    messageId: "ra924-msg-clean",
    toolMessageId: "ra924-msg-clean-tool",
    text: "No battery met the published-discharge requirement; see the excluded list.",
    output: EXCLUDED_OUTPUT,
  },
  {
    threadId: "ra924-thread-lith",
    status: "archived",
    messageId: "ra924-msg-lith",
    toolMessageId: "ra924-msg-lith-tool",
    text: "## IEEE 485 (LFP-1) Sizing Result",
    output: LITHIUM_OUTPUT,
  },
];

const userIds = (): string => USERS.map((f) => sqlLit(f.id)).join(", ");
const sessionIds = (): string => USERS.map((f) => sqlLit(f.sessionId)).join(", ");
const threadIds = (): string => TURNS.map((t) => sqlLit(t.threadId)).join(", ");
const messageIds = (): string => TURNS.flatMap((t) => [t.messageId, t.toolMessageId]).map(sqlLit).join(", ");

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

/** The local-D1 rows the probe depends on; then, unless seed-only, a credential-free POST answers 401. */
async function preflightProblem(): Promise<string | null> {
  try {
    const tenant = runSqlite(
      `SELECT id FROM tenants WHERE domain = ${sqlLit(EBATT_HOST)}`,
    );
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
  // The route's GET always answers 404 (route.ts), so prove the guarded POST verb is reachable:
  // guardOperator runs before the body parse, so a credential-free POST answers 401.
  const res = await probeFetch(`${BASE_URL}${PATH}`,
    { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    { timeoutMs: TIMEOUT_MS, retries: 0, label: "EBATT-924 preview reachability (hostless)" });
  if (res.status !== 401) {
    return `POST ${BASE_URL}${PATH} without credentials answered ${res.status}, expected 401 — is the preview running?`;
  }
  return null;
}

/** Deletes only the rows this probe seeds, children before parents. */
function cleanup(): void {
  runSqlite(`
DELETE FROM ai_messages WHERE id IN (${messageIds()});
DELETE FROM ai_threads WHERE id IN (${threadIds()});
DELETE FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)};
DELETE FROM memberships WHERE user_id IN (${userIds()});
DELETE FROM user_sessions WHERE id IN (${sessionIds()});
DELETE FROM users WHERE id IN (${userIds()});`);
}

/** Delete-then-insert the three users, sessions, one operator membership, project and turns. */
function seed(): void {
  cleanup();
  const users = USERS.map((f) => `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type,
   first_name, last_name, account_status, tenant_id, role)
VALUES
  (${sqlLit(f.id)}, ${sqlLit(f.email)}, 1, 'e2e.invalid', 'business',
   'RA', '924', 'active', ${sqlLit("ebatt")}, ${sqlLit(f.role)});`).join("\n");
  const sessions = USERS.map((f) => `INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  (${sqlLit(f.sessionId)}, ${sqlLit(f.id)}, ${sqlLit("ebatt")},
   ${sqlLit(FUTURE)}, '2026-01-01 00:00:00', 1);`).join("\n");
  const membership = `INSERT OR REPLACE INTO memberships
  (user_id, org_id, role, source)
VALUES (${sqlLit(OP_OPERATOR.id)}, ${sqlLit("org_ebatt")}, 'admin', 'operator');`;
  const project = `INSERT INTO project_contexts
  (id, tenant_id, user_id, name, project_code, ieee485_result_json)
VALUES (${sqlLit(PROJECT_ID)}, ${sqlLit("ebatt")}, ${sqlLit(TARGET.id)},
  'RA 924 reply check', 'RA924', ${sqlLit(JSON.stringify({ requiredAh: 227 }))});`;
  const threads = TURNS.map((turn) => `INSERT INTO ai_threads
  (id, tenant_id, user_id, project_context_id, status, total_turns, created_at)
VALUES (${sqlLit(turn.threadId)}, ${sqlLit("ebatt")}, ${sqlLit(TARGET.id)},
  ${sqlLit(PROJECT_ID)}, ${sqlLit(turn.status)}, ${sqlInt(0)}, unixepoch());`).join("\n");
  const messages = TURNS.map((turn) => {
    const result = {
      type: "tool-result",
      toolCallId: `call-${turn.messageId}`,
      toolName: "recommendBatteries",
      input: {},
      output: turn.output,
    };
    return `INSERT INTO ai_messages
  (id, thread_id, turn_index, role, content_json, tool_results_json, model_id)
VALUES
  (${sqlLit(turn.messageId)}, ${sqlLit(turn.threadId)}, ${sqlInt(0)}, 'assistant',
   ${sqlLit(JSON.stringify([{ type: "text", text: turn.text }]))}, NULL, ${sqlLit(MODEL_ID)}),
  (${sqlLit(turn.toolMessageId)}, ${sqlLit(turn.threadId)}, ${sqlInt(1)}, 'tool',
   '[]', ${sqlLit(JSON.stringify(result))}, NULL);`;
  }).join("\n");
  runSqlite(`${users}\n${sessions}\n${membership}\n${project}\n${threads}\n${messages}`);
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
    [
      "operator memberships", 1,
      `SELECT COUNT(*) AS n FROM memberships WHERE user_id = ${sqlLit(OP_OPERATOR.id)} AND org_id = ${sqlLit("org_ebatt")}`,
    ],
    ["projects", 1, `SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)} AND user_id = ${sqlLit(TARGET.id)}`],
    ["threads", 3, `SELECT COUNT(*) AS n FROM ai_threads WHERE id IN (${threadIds()})`],
    ["messages", 6, `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`],
    [
      "tool rows", 3,
      `SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${TURNS.map((t) => sqlLit(t.toolMessageId)).join(", ")}) AND tool_results_json IS NOT NULL`,
    ],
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
    "user-agent": "ebatt-ra-924-probe",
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
      req.destroy(new Error(`EBATT-924 POST ${PATH} Host ${EBATT_HOST}: timeout after ${TIMEOUT_MS} ms`)),
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function errorBody(res: HostResponse): Record<string, unknown> {
  return (res.json?.error ?? {}) as Record<string, unknown>;
}

function violationsOf(res: HostResponse): Array<Record<string, unknown>> {
  const result = res.json?.result;
  if (typeof result !== "object" || result === null) return [];
  const violations = (result as Record<string, unknown>).violations;
  return Array.isArray(violations)
    ? violations.filter((v): v is Record<string, unknown> => typeof v === "object" && v !== null)
    : [];
}

async function legExcluded(): Promise<LegVerdict> {
  const res = await call({ messageId: "ra924-msg-excl" }, OP_OPERATOR.sessionId);
  if (res.status !== 200) return `POST as OP_OPERATOR status ${res.status}: ${res.raw.slice(0, 200)}`;
  const hit = violationsOf(res).find((v) => v.kind === "excluded_recommended" && v.match === "TS-LFP300AHA");
  return hit ? null : `violations ${JSON.stringify(violationsOf(res))}`;
}

async function legClean(): Promise<LegVerdict> {
  const res = await call({ messageId: "ra924-msg-clean" }, OP_OPERATOR.sessionId);
  if (res.status !== 200) return `POST as OP_OPERATOR status ${res.status}`;
  const violations = violationsOf(res);
  return violations.length === 0 ? null : `violations ${JSON.stringify(violations)}`;
}

async function legMethod(): Promise<LegVerdict> {
  const res = await call({ messageId: "ra924-msg-lith" }, OP_OPERATOR.sessionId);
  if (res.status !== 200) return `POST as OP_OPERATOR status ${res.status}`;
  const methods = violationsOf(res).filter((v) => v.kind === "method_misnamed");
  return methods.length === 1 ? null : `method_misnamed count ${methods.length}`;
}

async function legForbid(): Promise<LegVerdict> {
  const forbidden = await call({ messageId: "ra924-msg-excl" }, NONADMIN.sessionId);
  if (forbidden.status !== 403) return `POST as NONADMIN status ${forbidden.status}`;
  if (errorBody(forbidden).type !== "authorization_error") {
    return `error.type ${String(errorBody(forbidden).type)}`;
  }
  if (forbidden.raw.includes('"violations"')) return "refusal body contains violations";

  const anonymous = await call({ messageId: "ra924-msg-excl" });
  if (anonymous.status !== 401) return `POST with no cookie status ${anonymous.status}`;
  if (errorBody(anonymous).type !== "authentication_error") {
    return `error.type ${String(errorBody(anonymous).type)}`;
  }
  if (anonymous.raw.includes('"violations"')) return "anonymous body contains violations";
  return null;
}

/** EBATT-3361: the override triple sources the restated earlier figure; an unknown figure is still flagged. */
async function leg3361(): Promise<LegVerdict> {
  const sourced = await call({
    text: "Backup time was 8 h before the change and is 6 h now.",
    toolResults: [{ toolName: "calculateIEEE485", input: {}, output: OVERRIDE_OUTPUT }],
  }, OP_OPERATOR.sessionId);
  if (sourced.status !== 200) return `dry run as OP_OPERATOR status ${sourced.status}: ${sourced.raw.slice(0, 200)}`;
  const sourcedViolations = violationsOf(sourced);
  if (sourcedViolations.length !== 0) return `sourced reply violations ${JSON.stringify(sourcedViolations)}`;

  const unsourced = await call({
    text: "Backup time was 9 h before the change.",
    toolResults: [{ toolName: "calculateIEEE485", input: {}, output: OVERRIDE_OUTPUT }],
  }, OP_OPERATOR.sessionId);
  if (unsourced.status !== 200) return `dry run as OP_OPERATOR status ${unsourced.status}: ${unsourced.raw.slice(0, 200)}`;
  const unsourcedViolations = violationsOf(unsourced);
  const flagged = unsourcedViolations.filter((v) => v.kind === "unsourced_number");
  return unsourcedViolations.length === 1 && flagged.length === 1
    ? null
    : `unsourced reply violations ${JSON.stringify(unsourcedViolations)}`;
}

/** How many of the probe's own rows remain (0 after cleanup). */
function leftoverRows(): number {
  return (
    count(`SELECT COUNT(*) AS n FROM users WHERE id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM user_sessions WHERE id IN (${sessionIds()})`) +
    count(`SELECT COUNT(*) AS n FROM memberships WHERE user_id IN (${userIds()})`) +
    count(`SELECT COUNT(*) AS n FROM project_contexts WHERE id = ${sqlLit(PROJECT_ID)}`) +
    count(`SELECT COUNT(*) AS n FROM ai_threads WHERE id IN (${threadIds()})`) +
    count(`SELECT COUNT(*) AS n FROM ai_messages WHERE id IN (${messageIds()})`)
  );
}

async function main(): Promise<void> {
  const host = localHostProblem();
  if (host) {
    probe.fail("924-pre", host);
    probe.finish();
    return;
  }

  if (SEED_ONLY) {
    const problem = await preflightProblem();
    if (problem) {
      probe.fail("924seed", problem);
      probe.finish();
      return;
    }
    try {
      seed();
      seeded = true;
      readBack();
      probe.pass("924seed", "seeded 3 users, 3 sessions, 1 operator membership, 1 project, 3 threads, 6 messages");
    } catch (err) {
      probe.fail("924seed", errorText(err));
    } finally {
      if (seeded) {
        try {
          cleanup();
          seeded = false;
        } catch (err) {
          console.error(`EBATT-924 cleanup failed: ${errorText(err)}`);
        }
      }
    }
    const leftover = leftoverRows();
    probe.check("924z", leftover === 0, `${leftover} of the probe's rows remain`);
    probe.finish();
    return;
  }

  const problem = await preflightProblem();
  if (problem) {
    probe.fail("924-pre", problem);
    probe.finish();
    return;
  }

  const seedOk = await probe.leg("924seed", async () => {
    seed();
    seeded = true;
    readBack();
    return null;
  });
  if (!seedOk) {
    // §8.A: the HTTP legs are not run when the seed failed; cleanup still tries.
    try {
      cleanup();
    } catch (err) {
      console.error(`EBATT-924 cleanup failed: ${errorText(err)}`);
    }
    probe.finish();
    return;
  }

  try {
    await probe.leg("924excl", legExcluded);
    await probe.leg("924clean", legClean);
    await probe.leg("924method", legMethod);
    await probe.leg("924forbid", legForbid);
    await probe.leg("3361", leg3361);
  } finally {
    if (seeded) {
      try {
        cleanup();
        seeded = false;
      } catch (err) {
        console.error(`EBATT-924 cleanup failed: ${errorText(err)}`);
      }
    }
  }
  const leftover = leftoverRows();
  probe.check("924z", leftover === 0, `${leftover} of the probe's rows remain`);
  probe.finish();
}

void main().catch((err) => {
  console.error(`EBATT-924 probe aborted: ${errorText(err)}`);
  process.exit(1);
});
