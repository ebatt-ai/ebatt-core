/**
 * EBATT-BUGFIX-990 §8.A Runtime Acceptance — route-lane project lookups are
 * owner-scoped (#990 drawings prepare/dxf, #981 legacy workflow REST lane).
 * Probed on a REAL Workers preview, not a vitest mock.
 *
 * WHAT THESE LEGS PROVE.
 *
 *   RA-990a — workflow lane (`projects` / `workflows`, migration 0006). User A
 *   creates a project and STARTS its workflow first, so every subroute has a
 *   live workflow to leak; without that, pre-fix code would answer "No workflow
 *   found" 404 and the B legs would pass vacuously. Then a SAME-TENANT
 *   non-owner B gets 404 from GET /P, POST /P/workflow, GET /P/workflow,
 *   GET /P/workflow/history, POST /P/workflow/execute and POST
 *   /P/workflow/approve. B's bodies are chosen so a regressed (tenant-only)
 *   route answers a non-404 WITHOUT writing: start → 400 "already has an active
 *   workflow"; execute → 400 load-profile validation; approve → 400 "Invalid
 *   approval action". B's denials are byte-identical (minus requestId) to A's
 *   404 for an absent id, and A's own paths still answer as before.
 *
 *   RA-990b — drawings lane (`project_contexts`). B gets 404 "Project not
 *   found" from POST …/drawings/prepare and …/drawings/dxf on A's seeded
 *   project; A gets 200 from both; B's prepare denial equals A's absent-id 404.
 *   Both routes are side-effect-free, so no leg here can write on regression.
 *
 * WHAT THESE LEGS DO NOT PROVE, stated so nobody reports it as covered.
 *   - Cross-TENANT denial: the RA seed has one tenant (`ebatt`). Covered by unit
 *     T3 in src/__tests__/workflow/project-route-ownership.test.ts and the
 *     drawings route tests (prepare case 6, dxf R9).
 *   - POST …/workflow/advance: `advanceToNextPhase` succeeds on a fresh
 *     workflow, so a regressed route would MUTATE A's workflow. No
 *     non-mutating body exists, so it is not probed here (plan fallback F3);
 *     unit T1–T4 cover it.
 *
 * LEG NAMING IS LOAD-BEARING. `check()` prints `PASS  ` / `FAIL  ` with exactly
 * TWO spaces; scripts/ra-floor-guard.sh counts `PASS  RA-`. Adding legs only
 * raises the floor, so no .github/ra-floor.json edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing fixture var means the CI wiring broke: every leg
 * is emitted as a FAILURE and the process exits 1 (#785).
 *
 * FIXTURE (scripts/seed-runtime-acceptance-e2e.ts, exported by leg 0300; RAW
 * session values, this probe builds `ebatt_session=<v>` itself):
 * `E2E_SESSION_COOKIE` = A, owner of `E2E_PROJECT_ID` (project_contexts);
 * `E2E_NONOWNER_SESSION` = B, same tenant, different user_id. No `Origin`
 * header is sent (same-origin server path).
 *
 * WRITES one `projects` row and one workflow under A, into the job's ephemeral
 * local D1 only. Every request uses `retries: 0`.
 *
 * Usage: npx tsx scripts/seed-runtime-acceptance-e2e.ts   # identities
 *        BASE_URL=http://localhost:8788 E2E_SESSION_COOKIE=<token> \
 *          E2E_NONOWNER_SESSION=<token> E2E_PROJECT_ID=<uuid> \
 *          npm run verify -- ebatt-bugfix-990-route-ownership
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { data as optimalSystem } from "../src/lib/3d/fixtures/optimal";

// Force module scope (no shared global with sibling scripts/ files).
export {};

// `localhost`, never `127.0.0.1`: the CORS gate matches `http://localhost:`.
const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const OWNER = process.env.E2E_SESSION_COOKIE ?? "";
const OTHER = process.env.E2E_NONOWNER_SESSION ?? "";
const CONTEXT_ID = process.env.E2E_PROJECT_ID ?? "";

const WF = "/api/v1/workflow/projects";
const ABSENT_WF_ID = "proj_ra990absent";
const ABSENT_CONTEXT_ID = "00000000-0000-4000-8000-000000000990";

/** Fails loadProfileSchema (the fresh workflow's phase) before any write. */
const BAD_LOAD_PROFILE = { loads: "ra-990-invalid" };
/** Fails approvalActionSchema before any orchestrator call. */
const BAD_APPROVAL = { action: "ra-990-invalid" };

/** Valid drawings `requestSchema` body — same literals as verify-ebatt-505. */
const ROOM = {
  roomLengthM: 10,
  roomWidthM: 6,
  cabinets: [{ rackId: "R1", role: "battery", xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
  ports: [],
};
const PREPARE_BODY = {
  systemData: optimalSystem,
  room: ROOM,
  electrical: { systemVoltageV: 480 },
  issueDate: "2026-06-13",
};
const drawings = (id: string, leaf: "prepare" | "dxf"): string =>
  `/api/v1/projects/${encodeURIComponent(id)}/drawings/${leaf}`;

const LEGS = {
  a1: "RA-990a1 owner creates a workflow project and starts its workflow (2xx)",
  a2: "RA-990a2 non-owner GET /workflow/projects/P is 404",
  a3: "RA-990a3 non-owner POST /P/workflow is 404",
  a4: "RA-990a4 non-owner GET /P/workflow is 404",
  a5: "RA-990a5 non-owner GET /P/workflow/history is 404",
  a6: "RA-990a6 non-owner POST /P/workflow/execute is 404",
  a7: "RA-990a7 non-owner POST /P/workflow/approve is 404",
  a8: "RA-990a8 non-owner denial is identical to an absent-project 404",
  a9: "RA-990a9 owner paths on P unchanged",
  b1: "RA-990b1 non-owner POST drawings/prepare is 404 Project not found",
  b2: "RA-990b2 non-owner POST drawings/dxf is 404",
  b3: "RA-990b3 owner POST drawings/prepare is 200 S0 numbering FLOOR and ELEVATION_2D",
  b4: "RA-990b4 owner POST drawings/dxf is 200 application/dxf",
  b5: "RA-990b5 non-owner prepare denial is identical to an absent-project 404",
} as const;

const failures: string[] = [];

function check(name: string, ok: boolean, detail: string): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok ? "" : ` — ${detail}`}`);
  if (!ok) failures.push(name);
}

/** First 300 chars of a body — enough to see an error, short enough to read. */
function slice(text: string): string {
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

interface ProbeResult {
  status: number;
  text: string;
  contentType: string;
  json: Record<string, unknown> | undefined;
}

function parseJson(text: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === "object"
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    // Not JSON (DXF text or a Worker crash page); callers assert on status/text.
    return undefined;
  }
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
  // Retries stay 0 on every call: the creates are not idempotent.
  const res = await probeFetch(`${BASE_URL}${path}`, init, { label: `§8.A EBATT-BUGFIX-990 ${label}`, retries: 0 });
  return {
    status: res.status,
    text: res.text,
    contentType: res.headers.get("content-type") ?? "",
    json: parseJson(res.text),
  };
}

function field(res: ProbeResult, ...path: string[]): unknown {
  let cur: unknown = res.json;
  for (const key of path) {
    cur = cur !== null && typeof cur === "object" ? (cur as Record<string, unknown>)[key] : undefined;
  }
  return cur;
}

/** Body minus metadata.requestId — the only key allowed to differ between denials. */
function stable(res: ProbeResult): unknown {
  if (res.json === undefined) return res.text;
  const copy = structuredClone(res.json);
  const meta = copy.metadata;
  if (meta !== null && typeof meta === "object") delete (meta as Record<string, unknown>).requestId;
  return copy;
}

function sameDenial(a: ProbeResult, b: ProbeResult): boolean {
  return a.status === 404 && b.status === 404 && isDeepStrictEqual(stable(a), stable(b));
}

function expect404(name: string, res: ProbeResult): void {
  check(name, res.status === 404, `got ${res.status} ${slice(res.text)}`);
}

async function workflowLane(): Promise<void> {
  const created = await request("POST", WF, OWNER, "A create project", {
    name: `RA-990 ownership ${Date.now().toString(36)}`,
    systemVoltage: 48,
  });
  const id = field(created, "result", "id");
  const P = typeof id === "string" ? id : "";
  const started = P ? await request("POST", `${WF}/${P}/workflow`, OWNER, "A start workflow", {}) : undefined;
  const ok = created.status >= 200 && created.status < 300 && started !== undefined
    && started.status >= 200 && started.status < 300;
  check(LEGS.a1, ok, `create=${created.status} start=${started?.status ?? "n/a"} ` +
    `${slice(started?.text ?? created.text)}`);
  if (!P) {
    for (const leg of [LEGS.a2, LEGS.a3, LEGS.a4, LEGS.a5, LEGS.a6, LEGS.a7, LEGS.a8, LEGS.a9]) {
      check(leg, false, "fixture not built — RA-990a1 produced no project id");
    }
    return;
  }

  const bGetP = await request("GET", `${WF}/${P}`, OTHER, "B GET P");
  expect404(LEGS.a2, bGetP);
  expect404(LEGS.a3, await request("POST", `${WF}/${P}/workflow`, OTHER, "B start", {}));
  const bGetWf = await request("GET", `${WF}/${P}/workflow`, OTHER, "B GET workflow");
  expect404(LEGS.a4, bGetWf);
  expect404(LEGS.a5, await request("GET", `${WF}/${P}/workflow/history`, OTHER, "B history"));
  expect404(LEGS.a6, await request("POST", `${WF}/${P}/workflow/execute`, OTHER, "B execute", BAD_LOAD_PROFILE));
  expect404(LEGS.a7, await request("POST", `${WF}/${P}/workflow/approve`, OTHER, "B approve", BAD_APPROVAL));

  const aAbsent = await request("GET", `${WF}/${ABSENT_WF_ID}`, OWNER, "A GET absent");
  const aAbsentWf = await request("GET", `${WF}/${ABSENT_WF_ID}/workflow`, OWNER, "A GET absent workflow");
  check(LEGS.a8, sameDenial(bGetP, aAbsent) && sameDenial(bGetWf, aAbsentWf),
    `GET P: B ${bGetP.status} ${slice(bGetP.text)} vs absent ${aAbsent.status} ${slice(aAbsent.text)}; ` +
    `GET workflow: B ${bGetWf.status} ${slice(bGetWf.text)} vs absent ${aAbsentWf.status} ${slice(aAbsentWf.text)}`);

  const aGetP = await request("GET", `${WF}/${P}`, OWNER, "A GET P");
  const aGetWf = await request("GET", `${WF}/${P}/workflow`, OWNER, "A GET workflow");
  const aHist = await request("GET", `${WF}/${P}/workflow/history`, OWNER, "A history");
  const aExec = await request("POST", `${WF}/${P}/workflow/execute`, OWNER, "A execute (invalid)", BAD_LOAD_PROFILE);
  const aAppr = await request("POST", `${WF}/${P}/workflow/approve`, OWNER, "A approve (invalid)", BAD_APPROVAL);
  check(LEGS.a9,
    aGetP.status === 200 && field(aGetP, "result", "project", "id") === P
      && aGetWf.status === 200 && aHist.status === 200
      && aExec.status === 400 && field(aExec, "error", "message") === "Invalid load profile data"
      && aAppr.status === 400 && field(aAppr, "error", "message") === "Invalid approval action",
    `GET P=${aGetP.status} GET workflow=${aGetWf.status} history=${aHist.status} ` +
      `execute=${aExec.status} ${slice(aExec.text)} approve=${aAppr.status} ${slice(aAppr.text)}`);
}

async function drawingsLane(): Promise<void> {
  const bPrep = await request("POST", drawings(CONTEXT_ID, "prepare"), OTHER, "B prepare", PREPARE_BODY);
  check(LEGS.b1, bPrep.status === 404 && field(bPrep, "error", "message") === "Project not found",
    `got ${bPrep.status} ${slice(bPrep.text)}`);
  expect404(LEGS.b2, await request("POST", drawings(CONTEXT_ID, "dxf"), OTHER, "B dxf", { room: ROOM }));

  const aPrep = await request("POST", drawings(CONTEXT_ID, "prepare"), OWNER, "A prepare", PREPARE_BODY);
  const docNumbers = field(aPrep, "result", "docNumbers");
  // EBATT-758: PREPARE_BODY has no snapshot, so FLOOR3D is no document and gets no number.
  const docKeys = docNumbers !== null && typeof docNumbers === "object" ? Object.keys(docNumbers).sort() : [];
  check(LEGS.b3,
    aPrep.status === 200 && field(aPrep, "result", "status") === "S0"
      && isDeepStrictEqual(docKeys, ["ELEVATION_2D", "FLOOR"]),
    `got ${aPrep.status} docNumbers=${JSON.stringify(docKeys)} ${slice(aPrep.text)}`);

  const aDxf = await request("POST", drawings(CONTEXT_ID, "dxf"), OWNER, "A dxf", { room: ROOM });
  check(LEGS.b4, aDxf.status === 200 && aDxf.contentType.startsWith("application/dxf"),
    `got ${aDxf.status} content-type=${aDxf.contentType} ${slice(aDxf.text)}`);

  const aAbsent = await request("POST", drawings(ABSENT_CONTEXT_ID, "prepare"), OWNER, "A prepare absent", PREPARE_BODY);
  check(LEGS.b5, sameDenial(bPrep, aAbsent),
    `B ${bPrep.status} ${slice(bPrep.text)} vs absent ${aAbsent.status} ${slice(aAbsent.text)}`);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-BUGFIX-990 runtime acceptance against ${BASE_URL}`);
  const missing = [
    OWNER ? "" : "E2E_SESSION_COOKIE",
    OTHER ? "" : "E2E_NONOWNER_SESSION",
    CONTEXT_ID ? "" : "E2E_PROJECT_ID",
  ].filter(Boolean);

  if (missing.length > 0) {
    // A missing fixture var is a broken harness, not an absent requirement.
    const detail = `${missing.join(", ")} unset — run scripts/seed-runtime-acceptance-e2e.ts ` +
      "and export what it prints. This probe never skips.";
    for (const leg of Object.values(LEGS)) check(leg, false, detail);
  } else {
    await workflowLane();
    await drawingsLane();
  }

  if (failures.length > 0) {
    console.error(`\n[§8.A] FAILED — ${failures.length} leg(s):\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exit(1);
  }
  console.log("\n[§8.A] PASSED — all EBATT-BUGFIX-990 runtime acceptance legs green.");
}

main().catch((err: unknown) => {
  // A transport error (preview unreachable) is a FAILURE, never a skip.
  console.error(`[§8.A] FAILED — ${err instanceof Error ? err.stack : String(err)}`);
  process.exit(1);
});
