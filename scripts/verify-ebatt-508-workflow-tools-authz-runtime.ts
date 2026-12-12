/**
 * EBATT-508 §8.A Runtime Acceptance — the seven `workflowId`-keyed AI tools in
 * `src/lib/ai/tools/workflow-tools.ts` now resolve the workflow to its owning
 * `projects` row via `verifyWorkflowProjectOwnership` before any orchestrator
 * call. Probed on a REAL Workers preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-508a — `POST /api/v1/ai/chat` still loads its tool registry, which
 *   contains the edited `workflow-tools.ts` (`chat/route.ts` imports
 *   `createAllTools` at module scope). A module-graph break would 500 every
 *   chat request before the handler runs — the drawings-500 (#304) class every
 *   vitest mock passes. Honest bound: `ownership.ts` was ALREADY in this graph
 *   before Sprint 3, through `doc-register-tools.ts` and
 *   `project-context-tools.ts` (the same observation as EBATT-507's plan
 *   correction C1), so this leg proves the edited module still loads, not that
 *   a new module entered the graph.
 *
 *   RA-508b — the owner still drives the REST workflow lane on the real Worker:
 *   create project → start workflow → submit a load profile → advance, ending
 *   in `ieee485-calc` (the EBATT-487 RA-2 recipe). It also builds the fixture
 *   RA-508c reads: a `projects` row owned by the seeded E2E user.
 *
 *   RA-508c — `projects.user_id`, the column the gate predicates on, is
 *   populated and discriminating at the edge: the owner's project list
 *   contains the new project; a SAME-TENANT non-owner's list contains neither
 *   its id nor its name.
 *
 * WHAT THESE LEGS DO NOT PROVE, stated so nobody reports it as covered. None of
 * them executes any of the eight workflow tools or
 * `verifyWorkflowProjectOwnership` itself. Reaching a tool requires an
 * `ANTHROPIC_API_KEY` bound to the preview — `e2e-runtime-acceptance.yml`
 * binds none by design, so the chat route answers 503 before tool assembly —
 * and even then tool choice is a model decision. The helper has no HTTP caller,
 * so its D1 SQL is not executed against real SQLite here (SPEC-accepted). The
 * gate's own allow/deny behaviour is held by unit cases T14–T18 in
 * `src/__tests__/ai/workflow-tools.test.ts`. RA-508c must not be read as a
 * REST-lane authorization test: `/api/v1/workflow/projects/:id/**` keeps a
 * same-tenant IDOR that is out of this spec's scope (SPEC §9 item 2), and no
 * leg here asserts the non-owner is allowed on it.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print as `RA-508a`…`RA-508c` and `check()`
 * emits `PASS  ` / `FAIL  ` with exactly TWO spaces, because
 * `scripts/ra-floor-guard.sh` counts legs with `grep -cE 'PASS  RA-'`. Adding
 * legs only raises the floor, so no `.github/ra-floor.json` edit accompanies
 * this probe.
 *
 * NEVER SELF-SKIPS. An absent fixture var means the CI wiring broke, not that
 * there is nothing to assert. Every leg is emitted as a FAILURE and the process
 * exits 1, so the legs are still counted (#785).
 *
 * FIXTURE. `E2E_SESSION_COOKIE` and `E2E_NONOWNER_SESSION` come from
 * `scripts/seed-runtime-acceptance-e2e.ts` and hold RAW values — this probe
 * builds the `ebatt_session=<value>` header itself. `E2E_NONOWNER_SESSION` is a
 * SAME-TENANT non-owner, which is what makes RA-508c a user-level rather than a
 * tenant-level discrimination check.
 *
 * WRITES one project and one workflow per run under `E2E_SESSION_COOKIE`, into
 * the job's ephemeral local D1 only (as the 0850 EBATT-487 leg does). Every
 * POST uses `retries: 0` because none of them is idempotent.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identities
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_NONOWNER_SESSION=<token> \
 *          npm run verify -- ebatt-508-workflow-tools-authz-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

// `localhost`, never `127.0.0.1`: the CORS gate in auth-middleware.ts matches
// `origin.startsWith("http://localhost:")`.
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const NONOWNER = process.env.E2E_NONOWNER_SESSION ?? "";

const CHAT_PATH = "/api/v1/ai/chat";
const PROJECTS_PATH = "/api/v1/workflow/projects";
/** `listProjectsSchema` caps pageSize at 50. */
const LIST_PATH = `${PROJECTS_PATH}?pageSize=50`;

/** Deliberately missing `messages`: the chat route answers without a model call. */
const CHAT_BODY = { ebatt508: "module-graph liveness probe, no model call" };

const SYSTEM_VOLTAGE = 48;
const LOAD_PROFILE = {
  loads: [{ name: "RA load", powerWatts: 1000, durationMinutes: 60, priority: 1 }],
  ambientTemperatureC: 25,
  designAutonomyMinutes: 60,
};
/** The phase `advance` must land on after a completed load profile. */
const EXPECTED_PHASE = "ieee485-calc";

const LEG_A = "RA-508a chat route loads the edited workflow-tools module";
const LEG_B = "RA-508b owner drives the REST workflow lane to ieee485-calc";
const LEG_C = "RA-508c projects.user_id discriminates owner from same-tenant non-owner";

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see a D1 error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface ProbeResult {
  status: number;
  text: string;
  /** Parsed body, or `undefined` when the response was not JSON. */
  json: Record<string, unknown> | undefined;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    // Not JSON — a Worker crash page. The caller's assertion fails with the
    // body slice in its detail.
    return undefined;
  }
}

/** `result` of the `{ success, result, metadata }` envelope, if it is an object. */
function resultOf(res: ProbeResult): Record<string, unknown> | undefined {
  const result = res.json?.result;
  return result !== null && typeof result === "object"
    ? (result as Record<string, unknown>)
    : undefined;
}

function is2xx(status: number): boolean {
  return status >= 200 && status < 300;
}

async function request(
  method: "GET" | "POST",
  path: string,
  rawCookie: string,
  label: string,
  body?: unknown,
): Promise<ProbeResult> {
  const headers: Record<string, string> = {
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${rawCookie}`,
  };
  if (body !== undefined) headers["content-type"] = "application/json";
  const init = { method, headers, body: body === undefined ? undefined : JSON.stringify(body) };
  // Retries stay 0: every POST here creates rows and is NOT idempotent.
  const res = await probeFetch(`${BASE_URL}${path}`, init, { label, retries: 0 });
  return { status: res.status, text: res.text, json: parseJson(res.text) };
}

/** RA-508a — same shape as RA-507a (verify-ebatt-507-expert-advice-authz-runtime.ts). */
async function checkChatLiveness(): Promise<void> {
  const chat = await probeFetch(
    `${BASE_URL}${CHAT_PATH}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(CHAT_BODY),
    },
    { label: "§8.A EBATT-508 RA-508a chat route module-graph liveness POST", retries: 0 },
  );
  // The 503 `AI service not configured` is returned from INSIDE the POST
  // handler (no ANTHROPIC_API_KEY in CI), so reaching it proves the module
  // graph — createAllTools → createWorkflowTools — imported.
  const chatUnconfigured = chat.status === 503 && chat.text.includes("AI service not configured");
  check(
    LEG_A,
    chat.status > 0 && (chat.status < 500 || chatUnconfigured),
    `got ${chat.status} ${slice(chat.text)}. A 5xx other than the no-key 503 means ` +
      "the chat route's tool registry failed to import (workflow-tools.ts is in it)",
  );
}

/** RA-508b — returns the created project's id and name (or undefined) for RA-508c. */
async function checkOwnerWorkflowLane(
  runId: string,
): Promise<{ projectId: string; name: string } | undefined> {
  const name = `EBATT-508 RA ${runId}`;
  const tag = "§8.A EBATT-508 RA-508b";
  const created = await request("POST", PROJECTS_PATH, SESSION, `${tag} create project`, {
    name,
    systemVoltage: SYSTEM_VOLTAGE,
  });
  const id = resultOf(created)?.id;
  const projectId = typeof id === "string" ? id : undefined;
  const steps = [`create=${created.status}`];
  let newPhase: unknown;
  let allOk = is2xx(created.status) && projectId !== undefined;

  if (projectId !== undefined) {
    const base = `${PROJECTS_PATH}/${projectId}/workflow`;
    const started = await request("POST", base, SESSION, `${tag} start workflow`, {});
    const profile = await request("POST", `${base}/execute`, SESSION, `${tag} load-profile`, LOAD_PROFILE);
    const advanced = await request("POST", `${base}/advance`, SESSION, `${tag} advance`, {});
    newPhase = resultOf(advanced)?.newPhase;
    steps.push(`start=${started.status}`, `execute=${profile.status}`, `advance=${advanced.status}`);
    allOk = allOk && [started, profile, advanced].every((r) => is2xx(r.status));
    if (!is2xx(advanced.status)) steps.push(`advanceBody=${slice(advanced.text)}`);
  } else {
    steps.push(`createBody=${slice(created.text)}`);
  }

  check(
    LEG_B,
    allOk && newPhase === EXPECTED_PHASE,
    `${steps.join(" ")} projectId=${JSON.stringify(projectId)} ` +
      `newPhase=${JSON.stringify(newPhase)} (expected "${EXPECTED_PHASE}")`,
  );
  return projectId === undefined ? undefined : { projectId, name };
}

/** Ids in a `listProjects` response, or undefined if `result.projects` is not an array. */
function listedIds(res: ProbeResult): string[] | undefined {
  const projects = resultOf(res)?.projects;
  if (!Array.isArray(projects)) return undefined;
  return projects.map((p: unknown) =>
    p !== null && typeof p === "object" ? String((p as Record<string, unknown>).id) : "",
  );
}

/** RA-508c — the owner sees the project; a same-tenant non-owner sees no trace of it. */
async function checkUserIdDiscriminates(
  fixture: { projectId: string; name: string } | undefined,
): Promise<void> {
  if (fixture === undefined) {
    check(LEG_C, false, "fixture not built — RA-508b produced no projectId");
    return;
  }
  const tag = "§8.A EBATT-508 RA-508c";
  const owner = await request("GET", LIST_PATH, SESSION, `${tag} owner list`);
  const other = await request("GET", LIST_PATH, NONOWNER, `${tag} non-owner list`);
  const ownerIds = listedIds(owner);
  const otherIds = listedIds(other);

  const ownerSees = owner.status === 200 && ownerIds?.includes(fixture.projectId) === true;
  const otherBlind =
    other.status === 200 &&
    otherIds !== undefined &&
    !other.text.includes(fixture.projectId) &&
    !other.text.includes(fixture.name);

  check(
    LEG_C,
    ownerSees && otherBlind,
    `owner ${owner.status} listed=${ownerIds?.length ?? "n/a"} containsFixture=${String(ownerSees)}; ` +
      `non-owner ${other.status} listed=${otherIds?.length ?? "n/a"} blind=${String(otherBlind)} — ` +
      `owner body ${slice(owner.text)} | non-owner body ${slice(other.text)}`,
  );
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-508 runtime acceptance against ${BASE_URL}`);

  const missing = [
    SESSION ? "" : "E2E_SESSION_COOKIE",
    NONOWNER ? "" : "E2E_NONOWNER_SESSION",
  ].filter(Boolean);

  if (missing.length > 0) {
    // A missing fixture var is a broken harness, not an absent requirement.
    // Emit every leg as a failure so the floor still sees them, then exit 1.
    const detail =
      `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips (SPEC §8.A).";
    check(LEG_A, false, detail);
    check(LEG_B, false, detail);
    check(LEG_C, false, detail);
  } else {
    await checkChatLiveness();
    const fixture = await checkOwnerWorkflowLane(Date.now().toString(36));
    await checkUserIdDiscriminates(fixture);
  }

  if (failures.length > 0) {
    console.error(
      `\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`,
    );
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-508 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip: exit 0
  // here would report a gate that asserted nothing.
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
