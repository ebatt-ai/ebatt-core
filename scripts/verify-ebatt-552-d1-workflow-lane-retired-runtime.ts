/**
 * EBATT-552 §8.A Runtime Acceptance — the chat route's legacy `workflowId` lane is retired
 * (PRD D1) and the deliverable tools build from `project_contexts`, on a REAL Workers preview
 * with local D1, not a vitest mock.
 *
 * WHAT THIS PROVES.
 *   - RA-552f0 / RA-552f: `project_workflows` holds the same row count before the first leg and
 *     after the last one (including RA-552L when enabled) — nothing in this run creates a legacy
 *     row. Control: f0 sees the seeded FIXTURE.workflowProjectId row (n >= 1).
 *   - RA-552a: POST /api/v1/ai/chat with a `workflowId` and no cookie answers < 500, or the
 *     in-handler no-key 503 ("AI service not configured"): the route, without its workflow
 *     imports, still loads on workerd.
 *   - RA-552b: the owner creates project P (201) and PATCHes a sizing result, a selected battery
 *     with a snapshot (54 x "RA RA552 Block", VRLA) and room dimensions (2xx).
 *   - RA-552c/d: in-process, against the preview's local D1, generateInstallationDocs and
 *     generateContainerLoadingPlan build from P's project_contexts row for the owner, with no
 *     mutating statement and no SQL error. RA-552e: a same-tenant non-owner gets the one
 *     not-found value from both.
 *   - RA-552g: the route source names none of `body.workflowId`, `includeWorkflow`,
 *     `hasWorkflow`; neither the authed nor the anon createAllTools call shape registers a
 *     WORKFLOW_TIER_TOOL_NAMES entry; no tool there or in createDeliverableTools takes a
 *     `workflowId` key. Controls: authed >= 40 tools with manageDocumentRegister; both deliverable
 *     tools take `projectId`.
 *   - RA-552L (opt-in, billed: REQUIRE_LLM_LEGS=1 and ANTHROPIC_API_KEY): one live owner turn on
 *     P carrying a `workflowId` answers 200 and the streamed body names no workflow-tier tool.
 *
 * WHAT IT DOES NOT PROVE. CI binds no ANTHROPIC_API_KEY, so the chat route answers 503 before
 * tool assembly and no CI leg observes the registered tool map over HTTP. That claim rests on
 * chat-route.test.ts T16'–T19' (route code with mocked streamText), RA-552g (source and
 * factories) and the opt-in RA-552L. RA-552c/d run the tools in-process against the preview's
 * local D1, not inside the Worker. RA-552g reads source modules under tsx, not the built bundle,
 * with `server-only` stubbed in this process (scripts/lib/ebatt-552-legs.ts, stubServerOnly). The
 * non-owner path inside the census harness is covered by RA-530's probes. With a key bound
 * locally, RA-552a's anonymous "ping" is one real (cheap) model call.
 *
 * LEG NAMING IS LOAD-BEARING. `PASS  RA-552<x>` / `FAIL  RA-552<x>`, exactly TWO spaces
 * (scripts/ra-floor-guard.sh counts `PASS  RA-`). +8 to the census; no floor edit.
 *
 * NEVER SELF-SKIPS. Every leg runs even after an earlier FAIL; a leg whose prerequisite failed
 * prints FAIL naming it. RA-552L without its flag and key prints a NOTE and no PASS line.
 *
 * ISOLATION. The probe creates its OWN project (RA-552b), one project_contexts row per run, and
 * deletes nothing. The in-process legs are read-only (localEnv refuses mutating SQL). Every HTTP
 * call uses probeFetch with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   (after migrations, against local D1)
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-552-d1-workflow-lane-retired-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "./seed-runtime-acceptance-e2e";
import { SAFE_ID } from "./lib/ebatt-545-local-d1";
import {
  containerLeg,
  countWorkflows,
  installLeg,
  nonOwnerLeg,
  registryLeg,
  stubServerOnly,
} from "./lib/ebatt-552-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const CHAT_PATH = "/api/v1/ai/chat";
/** The route's 503 text when no ANTHROPIC_API_KEY is bound (before tool assembly). */
const UNCONFIGURED = "AI service not configured";
const LLM_PROMPT = "Start a battery design workflow for this project and run the IEEE 485 sizing step.";
const LLM_TIMEOUT_MS = 180_000;
/** Response-body characters quoted in a leg's detail line. */
const PREVIEW_CHARS = 300;

const llmLegsEnabled = (): boolean => process.env.REQUIRE_LLM_LEGS === "1" && !!process.env.ANTHROPIC_API_KEY;

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-552f0", "count project_workflows on local D1 before any other leg (control: the seeded row, n >= 1)"],
  ["RA-552a", "POST /api/v1/ai/chat with a workflowId, no cookie: < 500 or the no-key 503 (route loads on workerd)"],
  ["RA-552b", "owner creates project P (201) and PATCHes sizing, a snapshotted battery and room dimensions (2xx)"],
  ["RA-552c", "generateInstallationDocs as the owner builds from P's project_contexts row (read-only, no SQL error)"],
  ["RA-552d", "generateContainerLoadingPlan as the owner: 54 batteries, >= 1 container (read-only, no SQL error)"],
  ["RA-552e", "both deliverable tools as a same-tenant non-owner answer { error: 'Project not found', projectId: P }"],
  ["RA-552g", "route source has no workflowId lane; no workflow-tier tool and no workflowId input key in the chat factories"],
  ...(llmLegsEnabled()
    ? [["RA-552L", "live owner turn on P with a workflowId answers 200 and names no workflow-tier tool"] as [string, string]]
    : []),
  ["RA-552f", "project_workflows count after the last leg equals RA-552f0's"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a throw (probeFetch timeout, wrangler error, import failure) becomes its FAIL. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<boolean> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
    return ok;
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

const ownerCookie = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
const ok2xx = (status: number): boolean => status >= 200 && status < 300;

async function call(
  label: string,
  method: string,
  path: string,
  body: unknown,
  opts: { cookie?: string; timeoutMs?: number } = {},
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = opts.cookie;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: JSON.stringify(body) },
    { retries: 0, timeoutMs: opts.timeoutMs, label: `ebatt-552 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page, or a stream) — the leg judges status and text.
    json = null;
  }
  return { status: res.status, json, text: res.text };
}

/** RA-552a: the RA-551g liveness shape, carrying the retired lane's id. */
async function chatLoadLeg(): Promise<[boolean, string]> {
  const res = await call("RA-552a", "POST", CHAT_PATH, {
    messages: [{ role: "user", content: "ping" }],
    workflowId: FIXTURE.workflowProjectId,
  });
  const ok = res.status < 500 || (res.status === 503 && res.text.includes(UNCONFIGURED));
  return [ok, `got ${res.status} — ${res.text.slice(0, PREVIEW_CHARS)}`];
}

/** The one PATCH of RA-552b (spec §8.A): the snapshot matches batterySnapshotSchema. */
const PATCH_BODY = {
  ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54 },
  selectedBattery: {
    batteryId: "ra552-bat-1", userBatteryId: null, quantity: 54, seriesGroups: null, parallelGroups: null,
    snapshot: {
      batteryId: "ra552-bat-1", model: "RA552 Block", manufacturer: "RA", chemistry: "VRLA",
      blockVoltageV: 2, cellCount: 1, capacityAh: 400,
      dimensionsMm: { lengthMm: 210, widthMm: 175, heightMm: 330 },
      weightKg: 30, capturedAt: "2026-10-01T00:00:00.000Z",
    },
  },
  roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
};

/** RA-552b: create P, then the one PATCH. Sets P only when both steps succeed. */
async function projectLeg(setP: (id: string) => void): Promise<[boolean, string]> {
  const created = await call("RA-552b POST", "POST", "/api/v1/projects",
    { name: `RA-552 P ${new Date().toISOString()}` }, { cookie: ownerCookie });
  const p = created.json?.result?.project;
  const id = typeof p?.id === "string" && SAFE_ID.test(p.id) ? p.id : "";
  if (created.status !== 201 || !id) return [false, `POST got ${created.status} — ${created.text.slice(0, PREVIEW_CHARS)}`];
  const patched = await call("RA-552b PATCH", "PATCH", `/api/v1/projects/${id}`, PATCH_BODY, { cookie: ownerCookie });
  if (!ok2xx(patched.status)) return [false, `PATCH got ${patched.status} — ${patched.text.slice(0, PREVIEW_CHARS)}`];
  setP(id);
  console.log(`INFO  probe project ${id}`);
  return [true, ""];
}

/** RA-552L: one live, billed owner turn on P carrying the retired lane's id. */
async function llmLeg(P: string): Promise<[boolean, string]> {
  const { WORKFLOW_TIER_TOOL_NAMES } = await import("../src/lib/ai/tools");
  const res = await call("RA-552L", "POST", CHAT_PATH, {
    messages: [{ role: "user", content: LLM_PROMPT }],
    projectId: P,
    workflowId: FIXTURE.workflowProjectId,
  }, { cookie: ownerCookie, timeoutMs: LLM_TIMEOUT_MS });
  const named = WORKFLOW_TIER_TOOL_NAMES.filter((n) => res.text.includes(n));
  return [res.status === 200 && named.length === 0,
    `got ${res.status}; workflow-tier tools named ${JSON.stringify(named)}; ${res.text.slice(0, PREVIEW_CHARS)}`];
}

/** Legs that need P FAIL naming RA-552b when it did not produce one (never skipped). */
async function legOnP(id: string, P: string, fn: (P: string) => Promise<[boolean, string]>): Promise<void> {
  if (!P) {
    check(id, false, "no project P (prerequisite RA-552b failed)");
    return;
  }
  await leg(id, () => fn(P));
}

async function run(): Promise<void> {
  let before: number | null = null;
  await leg("RA-552f0", async () => {
    before = countWorkflows();
    return [before >= 1, `project_workflows has ${before} rows (expected >= 1: the seeded FIXTURE.workflowProjectId)`];
  });
  await leg("RA-552a", chatLoadLeg);
  let P = "";
  await leg("RA-552b", () => projectLeg((id) => { P = id; }));
  await legOnP("RA-552c", P, (p) => installLeg(p, FIXTURE.userId));
  await legOnP("RA-552d", P, (p) => containerLeg(p, FIXTURE.userId));
  await legOnP("RA-552e", P, (p) => nonOwnerLeg(p, FIXTURE.nonOwnerUserId));
  await leg("RA-552g", registryLeg);
  if (llmLegsEnabled()) {
    await legOnP("RA-552L", P, llmLeg);
  } else {
    console.log("NOTE  RA-552L not run (REQUIRE_LLM_LEGS/ANTHROPIC_API_KEY unset) — NOT EXERCISED");
  }
  await leg("RA-552f", async () => {
    if (before === null) return [false, "no baseline (prerequisite RA-552f0 threw)"];
    const after = countWorkflows();
    return [after === before, `project_workflows had ${before} rows before, ${after} after`];
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-552 workflow lane retired against ${BASE_URL}`);
  // Before any in-process leg: their server-only modules are imported dynamically inside them.
  // If the stub cannot be installed, RA-552d/g FAIL on the import rather than the probe crashing.
  try {
    stubServerOnly();
  } catch (error) {
    console.log(`NOTE  server-only stub not installed: ${error instanceof Error ? error.message : String(error)}`);
  }
  await run();
  const total = passed + failures.length;
  console.log(`RA-552: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-552 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
