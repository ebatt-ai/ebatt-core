/**
 * EBATT-518 §8.A runtime acceptance. Layer 1 (Sprint 1): D1-level, browser-free.
 * Layer 2 (Sprint 2): opt-in route-level legs against a real Workers preview.
 *
 * WHAT THIS PROVES. That the chat route-lane gate `gateChatLanes`
 * (src/lib/ai/chat-lane-gate.ts), running over the REAL EBATT-499 ownership
 * primitives against REAL local D1 rows:
 *   - authorises the owner's project_contexts id in the projectId lane and the
 *     owner's project_workflows id in the workflowId lane (RA-518a, RA-518e);
 *   - refuses a same-tenant non-owner, a foreign tenant and a nonexistent id, and
 *     the refusal for a nonexistent id is deep-equal to the refusal for an unowned
 *     one, from identical work (RA-518b..d, RA-518f, PRD AC#2);
 *   - never falls back between namespaces: an id from the other table is refused
 *     after exactly one statement, and no statement touches the other table
 *     (RA-518g, RA-518h);
 *   - checks projectId then workflowId, and an owned lane never rescues the other
 *     (RA-518i, RA-518j); with no lane it prepares nothing (RA-518k).
 * The real gate and the real primitives run here; nothing is re-typed.
 *
 * WHAT LAYER 1 DOES NOT PROVE, stated so a green tick cannot be read as more.
 * It does NOT prove the chat route calls the gate. From Sprint 2 the route does
 * call it (route.ts, after the rate limit), but in CI the route answers
 * POST /api/v1/ai/chat with 503 before authentication because no
 * ANTHROPIC_API_KEY is bound, so no CI request can reach the gate. Layer 1 makes
 * no network request.
 *
 * LAYER 2 (opt-in, EBATT_518_LIVE_LEG=1) is what proves it at the edge: RA-518L1..L4
 * POST the chat route on a real Workers preview with the seeded owner and
 * non-owner session cookies and assert the shared 404 refusal, with no id echoed
 * (SPEC §8.A Layer 2). Every request is refused before streamText, so a DUMMY
 * ANTHROPIC_API_KEY suffices; a real key is neither needed nor wanted. Requests go
 * through probeFetch and are non-retrying. With the flag unset, the probe prints
 * one NOTE line for them and neither PASS nor FAIL, so the CI census stays +11.
 *
 * HOW STATEMENTS EXECUTE. `wrangler d1 execute --command` accepts no bind
 * parameters, so the adapter below records the exact `sql` each primitive
 * prepared and the exact `params` it bound, then substitutes the params into the
 * `?`s left to right (helpers copied from
 * scripts/verify-ebatt-512-assemble-project-context-ownership-runtime.ts). The
 * `?`-count vs params-length throw in `inline()` is load-bearing.
 *
 * NEVER SELF-SKIPS (SPEC §8.A). A missing fixture or an unreachable local D1 means
 * the harness broke, not that there is nothing to assert: every leg is emitted as
 * FAIL and the process exits non-zero.
 *
 * Prereqs (Layer 1):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-runtime-acceptance-e2e.ts
 *   npm run verify -- ebatt-518-chat-lane-gate-runtime
 *
 * Layer 2 (plan §8.A recipe, one foreground command; restore .dev.vars after):
 *   npx opennextjs-cloudflare build && npm run preview:config
 *   echo "ANTHROPIC_API_KEY=sk-ant-dummy-ebatt-518" >> .dev.vars
 *   npx opennextjs-cloudflare preview -c wrangler.dev.jsonc --port 8788 &
 *   EBATT_518_LIVE_LEG=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-518-chat-lane-gate-runtime
 */
import { execFileSync } from "node:child_process";

import { gateChatLanes, type ChatLaneGateResult } from "../src/lib/ai/chat-lane-gate";
import { probeFetch } from "./lib/probe-fetch";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";

/** Local D1 target: the stable `DB` binding (EBATT-344), as the seed uses. */
const D1_NAME = "DB";
const WRANGLER_CONFIG = "wrangler.jsonc";

/** A tenant neither fixture user belongs to. */
const WRONG_TENANT = "not-ebatt-518";
/** Well-formed id in the fixture namespace that the seed never inserts. */
const MISSING_ID = "339e0000-0000-4000-8000-000000000518";

type Db = Parameters<typeof gateChatLanes>[0];
type Lanes = Parameters<typeof gateChatLanes>[3];

const failures: string[] = [];

/** The TWO SPACES are load-bearing: scripts/ra-floor-guard.sh counts `PASS  RA-`. */
function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(`${name}: ${detail}`);
}

const LEG_A = "RA-518a gate authorises the owner's projectId after 1 project_contexts statement";
const LEG_B = "RA-518b gate refuses the projectId lane for a same-tenant non-owner";
const LEG_C = "RA-518c gate refuses the owner's projectId under a foreign tenant";
const LEG_D = "RA-518d gate refuses a nonexistent projectId identically to an unowned one (AC#2)";
const LEG_E = "RA-518e gate authorises the owner's workflowId after 1 project_workflows statement";
const LEG_F = "RA-518f gate refuses the workflowId lane for a same-tenant non-owner";
const LEG_G = "RA-518g gate refuses a project_contexts id in the workflowId lane with no fallback";
const LEG_H = "RA-518h gate refuses a project_workflows id in the projectId lane with no fallback";
const LEG_I = "RA-518i gate authorises both owned lanes in order, project_contexts then project_workflows";
const LEG_J = "RA-518j gate refuses a nonexistent workflowId beside an owned projectId";
const LEG_K = "RA-518k gate allows an empty lane set after 0 statements";
const ALL_LEGS = [LEG_A, LEG_B, LEG_C, LEG_D, LEG_E, LEG_F, LEG_G, LEG_H, LEG_I, LEG_J, LEG_K];

// Layer 2 (opt-in). Off unless EBATT_518_LIVE_LEG=1, so CI prints no PASS/FAIL for them.
const LIVE = process.env.EBATT_518_LIVE_LEG === "1";
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
const OWNER_COOKIE = `ebatt_session=${FIXTURE.sessionId}`;
const NON_OWNER_COOKIE = `ebatt_session=${FIXTURE.nonOwnerSessionId}`;
const MESSAGES = [{ role: "user", content: "EBATT-518 route-lane probe" }];
const REFUSAL_ERROR = { type: "validation_error", message: "Project not found" };
/** Every id a live leg sends; no response may contain one (SPEC §8.A Layer 2, "(all)" row). */
const LIVE_IDS = [FIXTURE.projectId, FIXTURE.workflowProjectId, MISSING_ID];
/** Max body characters quoted in a FAIL detail. */
const SNIPPET_CHARS = 300;

const LEG_L1 = "RA-518L1 non-owner projectId is refused with the shared 404";
const LEG_L2 = "RA-518L2 nonexistent projectId 404 is identical to the unowned one (AC#2)";
const LEG_L3 = "RA-518L3 non-owner workflowId is refused with the shared 404";
const LEG_L4 = "RA-518L4 owned projectId does not rescue a project_contexts id in the workflowId lane";
const LIVE_LEGS = [LEG_L1, LEG_L2, LEG_L3, LEG_L4];

// --- Executing production statements against local D1 ------------------------

interface Captured {
  sql: string;
  params: unknown[];
  /** Set when local D1 rejected the statement. Recorded because several fan-out
   *  legs `.catch` their own errors, which would otherwise hide invalid SQL. */
  error?: string;
}

/** A SQL literal. Every value here is a fixture constant, never user input. */
function literal(value: unknown): string {
  if (value === null || value === undefined) return "NULL";
  if (typeof value === "number") return String(value);
  return `'${String(value).replace(/'/g, "''")}'`;
}

/** Substitute the captured params into the captured `?`s, left to right. */
function inline({ sql, params }: Captured): string {
  const placeholders = (sql.match(/\?/g) ?? []).length;
  if (placeholders !== params.length) {
    // Loud on purpose: a silent off-by-one still runs, with values in the wrong columns.
    throw new Error(
      `placeholder/param mismatch: statement has ${placeholders} '?' but ${params.length} bound value(s). ` +
        `sql=${sql}`,
    );
  }
  let i = 0;
  return sql.replace(/\?/g, () => literal(params[i++]));
}

/** One statement per call: `--json` returns one result object PER statement. */
function runSql(command: string): Array<Record<string, unknown>> {
  const out = execFileSync(
    "npx",
    ["wrangler", "d1", "execute", D1_NAME, "--local", "--config", WRANGLER_CONFIG, "--json", "--command", command],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  );
  const parsed: unknown = JSON.parse(out);
  if (Array.isArray(parsed)) {
    return (parsed[0] as { results?: Array<Record<string, unknown>> })?.results ?? [];
  }
  return (parsed as { results?: Array<Record<string, unknown>> }).results ?? [];
}

/** Execute a captured statement, recording (then rethrowing) any D1 error on it. */
function execute(rec: Captured): Array<Record<string, unknown>> {
  try {
    return runSql(inline(rec));
  } catch (err) {
    rec.error = errorText(err);
    throw err;
  }
}

/** D1 adapter over local D1: logs every prepared statement, executes on first()/all(). */
function localD1(log: Captured[]): Db {
  const db = {
    prepare(sql: string) {
      const rec: Captured = { sql, params: [] };
      log.push(rec);
      const statement = {
        bind(...params: unknown[]) {
          rec.params = params;
          return statement;
        },
        first: async (): Promise<Record<string, unknown> | null> => execute(rec)[0] ?? null,
        all: async (): Promise<{ results: Array<Record<string, unknown>> }> => ({
          results: execute(rec),
        }),
      };
      return statement;
    },
  };
  return db as unknown as Db;
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message.split("\n")[0] : String(err);
}

/** Run one leg; a thrown adapter/production error becomes a FAIL, never an abort. */
async function leg(name: string, body: () => Promise<{ ok: boolean; detail: string }>): Promise<void> {
  try {
    const { ok, detail } = await body();
    check(name, ok, detail);
  } catch (err) {
    check(name, false, `threw: ${errorText(err)}`);
  }
}

// --- Pre-flight: fixture presence, read WITHOUT production predicates ---------

/** Returns null when the fixture is intact, else the reason every leg fails. */
function preflight(): string | null {
  const pc = runSql(`SELECT user_id FROM project_contexts WHERE id = ${literal(FIXTURE.projectId)}`);
  if (pc.length !== 1 || pc[0].user_id !== FIXTURE.userId) {
    return `project_contexts fixture ${FIXTURE.projectId} missing or not owned by ${FIXTURE.userId}`;
  }
  const wf = runSql(`SELECT user_id FROM project_workflows WHERE id = ${literal(FIXTURE.workflowProjectId)}`);
  if (wf.length !== 1 || wf[0].user_id !== FIXTURE.userId) {
    return `project_workflows fixture ${FIXTURE.workflowProjectId} missing or not owned by ${FIXTURE.userId}`;
  }
  const principals = runSql(
    `SELECT id, tenant_id FROM users WHERE id IN (${literal(FIXTURE.userId)}, ${literal(FIXTURE.nonOwnerUserId)})`,
  );
  for (const id of [FIXTURE.userId, FIXTURE.nonOwnerUserId]) {
    const row = principals.find((r) => r.id === id);
    if (!row || row.tenant_id !== FIXTURE.tenantId) {
      return `users fixture ${id} missing or not in tenant ${FIXTURE.tenantId}`;
    }
  }
  return null;
}

// --- Legs ----------------------------------------------------------------------

/** True iff the captured statement names `table` as a whole word. */
function reads(rec: Captured, table: string): boolean {
  return new RegExp(`\\b${table}\\b`).test(rec.sql);
}

/** Stable serialisation with sorted keys, so key order cannot fake a mismatch. */
function canonical(value: unknown): string {
  const obj = value as Record<string, unknown>;
  return JSON.stringify(Object.keys(obj).sort().map((k) => [k, obj[k]]));
}

interface Run {
  result: ChatLaneGateResult;
  log: Captured[];
}

async function run(tenantId: string, userId: string, lanes: Lanes): Promise<Run> {
  const log: Captured[] = [];
  const result = await gateChatLanes(localD1(log), tenantId, userId, lanes);
  return { result, log };
}

/** Per-statement table list, e.g. `project_contexts,project_workflows`. */
function tables(log: Captured[]): string {
  return log
    .map((c) => ["project_contexts", "project_workflows"].filter((t) => reads(c, t)).join("+") || "?")
    .join(",");
}

function describeRun({ result, log }: Run): string {
  const errored = log.filter((c) => c.error !== undefined).map((c) => c.error);
  return `result=${canonical(result)} statements=${log.length} tables=[${tables(log)}] errors=[${errored.join(" | ")}]`;
}

function noErrors(log: Captured[]): boolean {
  return log.every((c) => c.error === undefined);
}

/**
 * One gate call with its expected result, statement count and per-statement
 * table. `forbidden` names a table that no statement may read (the no-fallback legs).
 */
async function gateLeg(
  name: string,
  call: [string, string, Lanes],
  expected: ChatLaneGateResult,
  statementTables: string[],
  forbidden?: string,
): Promise<Run | null> {
  let captured: Run | null = null;
  await leg(name, async () => {
    const r = await run(...call);
    captured = r;
    const ok =
      canonical(r.result) === canonical(expected) &&
      r.log.length === statementTables.length &&
      r.log.every((c, i) => reads(c, statementTables[i])) &&
      (forbidden === undefined || !r.log.some((c) => reads(c, forbidden))) &&
      noErrors(r.log);
    const want = `expected ${canonical(expected)} from ${statementTables.length} statement(s) [${statementTables.join(",")}]` +
      (forbidden ? `, none reading ${forbidden}` : "");
    return { ok, detail: `${want}; got ${describeRun(r)}` };
  });
  return captured;
}

const REFUSED_PROJECT: ChatLaneGateResult = { refused: true, lane: "projectId" };
const REFUSED_WORKFLOW: ChatLaneGateResult = { refused: true, lane: "workflowId" };
const ALLOWED: ChatLaneGateResult = { refused: false };

async function projectLaneLegs(): Promise<void> {
  const { tenantId, userId, nonOwnerUserId, projectId } = FIXTURE;
  await gateLeg(LEG_A, [tenantId, userId, { projectId }], ALLOWED, ["project_contexts"]);
  const b = await gateLeg(LEG_B, [tenantId, nonOwnerUserId, { projectId }], REFUSED_PROJECT, ["project_contexts"]);
  await gateLeg(LEG_C, [WRONG_TENANT, userId, { projectId }], REFUSED_PROJECT, ["project_contexts"]);

  await leg(LEG_D, async () => {
    if (b === null) return { ok: false, detail: "RA-518b did not complete, so there is nothing to compare against" };
    const d = await run(tenantId, userId, { projectId: MISSING_ID });
    const ok =
      canonical(d.result) === canonical(b.result) &&
      canonical(d.result) === canonical(REFUSED_PROJECT) &&
      d.log.length === b.log.length &&
      d.log.length === 1 &&
      noErrors(d.log);
    return { ok, detail: `unowned: ${describeRun(b)}; nonexistent: ${describeRun(d)}` };
  });
}

async function workflowLaneLegs(): Promise<void> {
  const { tenantId, userId, nonOwnerUserId, projectId, workflowProjectId } = FIXTURE;
  await gateLeg(LEG_E, [tenantId, userId, { workflowId: workflowProjectId }], ALLOWED, ["project_workflows"]);
  await gateLeg(LEG_F, [tenantId, nonOwnerUserId, { workflowId: workflowProjectId }], REFUSED_WORKFLOW, [
    "project_workflows",
  ]);
  await gateLeg(
    LEG_G,
    [tenantId, userId, { workflowId: projectId }],
    REFUSED_WORKFLOW,
    ["project_workflows"],
    "project_contexts",
  );
  await gateLeg(
    LEG_H,
    [tenantId, userId, { projectId: workflowProjectId }],
    REFUSED_PROJECT,
    ["project_contexts"],
    "project_workflows",
  );
}

async function bothLaneLegs(): Promise<void> {
  const { tenantId, userId, projectId, workflowProjectId } = FIXTURE;
  await gateLeg(LEG_I, [tenantId, userId, { projectId, workflowId: workflowProjectId }], ALLOWED, [
    "project_contexts",
    "project_workflows",
  ]);
  await gateLeg(LEG_J, [tenantId, userId, { projectId, workflowId: MISSING_ID }], REFUSED_WORKFLOW, [
    "project_contexts",
    "project_workflows",
  ]);
  await gateLeg(LEG_K, [tenantId, userId, {}], ALLOWED, []);
}

// --- Layer 2: route-level legs on a real Workers preview (opt-in) ---------------

interface LiveResponse {
  status: number;
  text: string;
  /** null when the body is not JSON. */
  body: { error?: unknown; metadata?: unknown } | null;
}

/** One non-retrying POST to the chat route (probeFetch defaults to retries: 0). */
async function post(payload: Record<string, unknown>, cookie: string, label: string): Promise<LiveResponse> {
  const res = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(payload),
    },
    { label: `EBATT-518 ${label} POST ${CHAT_PATH}` },
  );
  let body: LiveResponse["body"] = null;
  try {
    body = JSON.parse(res.text) as LiveResponse["body"];
  } catch {
    body = null; // Non-JSON: refusalProblems() fails the leg with a snippet.
  }
  return { status: res.status, text: res.text, body };
}

/** Why a non-404 answer is not the gate, so a red leg names its cause. */
function statusCause(res: LiveResponse): string {
  if (res.status === 503) return "no ANTHROPIC_API_KEY bound in this preview (a dummy value suffices)";
  if (res.status === 200) {
    return "request was served, not refused: either the session cookie did not resolve " +
      "(anon fallback drops both lanes) or the route does not call the gate";
  }
  if (res.status === 403) return "origin/CSRF rejection, not the gate";
  return `status ${res.status}: ${res.text.slice(0, SNIPPET_CHARS)}`;
}

function canonicalOrRaw(value: unknown): string {
  return typeof value === "object" && value !== null ? canonical(value) : String(value);
}

/** Every way `res` differs from the shared refusal `expectedError`; empty = refused correctly. */
function refusalProblems(res: LiveResponse, expectedError: unknown): string[] {
  if (res.status !== 404) return [statusCause(res)];
  if (res.body === null) return [`404 with a non-JSON body: ${res.text.slice(0, SNIPPET_CHARS)}`];
  const problems: string[] = [];
  if (canonicalOrRaw(res.body.error) !== canonicalOrRaw(expectedError)) {
    problems.push(`error=${JSON.stringify(res.body.error)}, expected ${JSON.stringify(expectedError)}`);
  }
  const echoed = LIVE_IDS.filter((id) => res.text.includes(id));
  if (echoed.length > 0) problems.push(`response echoes requested id(s) ${echoed.join(", ")}`);
  return problems;
}

function metadataKeys(res: LiveResponse): string {
  const meta = res.body?.metadata;
  return typeof meta === "object" && meta !== null ? Object.keys(meta).sort().join(",") : "<none>";
}

/** One refusal leg; returns the response when it passed, for the AC#2 comparison. */
async function refusalLeg(
  name: string,
  payload: Record<string, unknown>,
  cookie: string,
  compareTo?: LiveResponse | null,
): Promise<LiveResponse | null> {
  let passed: LiveResponse | null = null;
  await leg(name, async () => {
    if (compareTo === null) {
      return { ok: false, detail: "RA-518L1 did not pass, so there is nothing to compare against" };
    }
    const res = await post(payload, cookie, name.split(" ")[0]);
    const problems = refusalProblems(res, compareTo?.body?.error ?? REFUSAL_ERROR);
    if (compareTo && problems.length === 0 && metadataKeys(res) !== metadataKeys(compareTo)) {
      problems.push(`metadata keys [${metadataKeys(res)}] differ from RA-518L1's [${metadataKeys(compareTo)}]`);
    }
    if (problems.length === 0) passed = res;
    return { ok: problems.length === 0, detail: problems.join("; ") };
  });
  return passed;
}

async function liveLegs(): Promise<void> {
  const { projectId, workflowProjectId } = FIXTURE;
  console.log(`\n[§8.A] EBATT-518 route-level legs against ${BASE_URL}${CHAT_PATH} (Layer 2)`);
  const l1 = await refusalLeg(LEG_L1, { messages: MESSAGES, projectId }, NON_OWNER_COOKIE);
  await refusalLeg(LEG_L2, { messages: MESSAGES, projectId: MISSING_ID }, OWNER_COOKIE, l1);
  await refusalLeg(LEG_L3, { messages: MESSAGES, workflowId: workflowProjectId }, NON_OWNER_COOKIE);
  await refusalLeg(LEG_L4, { messages: MESSAGES, projectId, workflowId: projectId }, OWNER_COOKIE);
}

/** Not PASS/FAIL on purpose: ra-floor-guard counts only `PASS  RA-` / `FAIL  RA-`. */
function liveLegsOffNote(): void {
  console.log(
    "NOTE  RA-518L1..L4 off: set EBATT_518_LIVE_LEG=1 and BASE_URL to a preview with a dummy ANTHROPIC_API_KEY",
  );
}

// --- Main ------------------------------------------------------------------------

async function main(): Promise<void> {
  console.log("[§8.A] EBATT-518 chat route-lane gate against local D1 (Layer 1)");

  let broken: string | null;
  try {
    broken = preflight();
  } catch (err) {
    broken = `local D1 is unreachable (${errorText(err)})`;
  }
  if (broken !== null) {
    const detail =
      `${broken}. Run \`npx wrangler d1 migrations apply DB --local --config wrangler.jsonc\` then ` +
      "`npx tsx scripts/seed-runtime-acceptance-e2e.ts`. This probe never skips (SPEC §8.A).";
    for (const name of [...ALL_LEGS, ...(LIVE ? LIVE_LEGS : [])]) check(name, false, detail);
    if (!LIVE) liveLegsOffNote();
    report();
    return;
  }

  await projectLaneLegs();
  await workflowLaneLegs();
  await bothLaneLegs();
  if (LIVE) {
    await liveLegs();
  } else {
    liveLegsOffNote();
  }
  report();
}

function report(): void {
  if (failures.length > 0) {
    console.error(`\nFAILED ${failures.length} assertion(s):`);
    for (const f of failures) console.error(`  - ${f}`);
    process.exit(1);
  }
  const passed = ALL_LEGS.length + (LIVE ? LIVE_LEGS.length : 0);
  console.log(`\nAll ${passed} §8.A legs passed${LIVE ? ` (Layer 1 + Layer 2 against ${BASE_URL})` : " against real local D1"}.`);
}

void main().catch((err) => {
  // A crash must still emit legs: ra-floor-guard reads `FAIL  RA-` lines.
  const detail = `probe crashed: ${errorText(err)}`;
  for (const name of [...ALL_LEGS, ...(LIVE ? LIVE_LEGS : [])]) check(name, false, detail);
  console.error(err instanceof Error ? err.stack : String(err));
  process.exit(1);
});
