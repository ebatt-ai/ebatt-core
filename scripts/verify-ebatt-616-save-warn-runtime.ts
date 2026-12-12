/**
 * EBATT-616 §8.A Runtime Acceptance — "Save to a project" asks before replacing a saved layout.
 * The picker's check (AttachToProjectModal `hasSavedLayout`) is one GET /api/v1/projects/{id}
 * read as "success:true with a non-empty cabinetPlacements". This probe replays that read on a
 * REAL Workers preview with local D1: a fresh project answers false, the picker's own list call
 * shows the row the user clicks, a PATCH gives it a layout, and the same GET then answers true.
 * Legs RA-616a–e are described in LEGS below; they print `PASS  RA-616<x>` with exactly TWO
 * spaces (scripts/ra-floor-guard.sh counts them). It does not click a browser: the inline
 * confirmation, focus, Escape and live region are covered by the jsdom cases (spec §8).
 *
 * Conventions (verify-ebatt-612-save-now-runtime.ts): NEVER SELF-SKIPS — a missing
 * E2E_SESSION_COOKIE prints every leg FAIL and exits 1. LIVE_CONTRACT_ONLY=1 runs RA-616e only and
 * writes nothing. Creates its own project; never writes to E2E_PROJECT_ID. Writes: 1 POST + 1 PATCH
 * as the shared E2E user (a, c). No anonymous quota rows. No retries on any call.
 * A 429 is named in the FAIL detail.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-616-save-warn-runtime
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";
/** A syntactically valid id; the 401 fires before any lookup. */
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const HTTP_TOO_MANY_REQUESTS = 429;
const PROJECT_NAME = "RA-616 save warn";
/** The picker's page size (AttachToProjectModal FETCH_LIMIT). */
const LIST_LIMIT = 50;
/** The DRAWN placement shape of studio-save-chip.test.tsx. */
const PLACEMENT = { rackId: "rack-1", x: 1, y: 0.5, z: 0 };

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-616a", "create POST {name, application: telecom} → 201; the owner GET is 200, answers false, placements []"],
  ["RA-616b", "the picker's list GET ?limit=50 is 200 and lists the new project by id and name"],
  ["RA-616c", "PATCH {cabinetPlacements: [PLACEMENT]} → 200 success:true"],
  ["RA-616d", "the owner GET is 200, answers true, placements equal [PLACEMENT]"],
  ["RA-616e", "cookie-less GET is 401 authentication_error, answers false, never 5xx"],
];

const failures: string[] = [];
let passed = 0;

/**
 * The picker's JSON test, copied expression-for-expression from `hasSavedLayout` in
 * src/components/projects/AttachToProjectModal.tsx (a "use client" module, so not imported).
 * Keep the two in sync.
 */
function answers(json: Json | null): boolean {
  const placements = json?.success === true ? json.result?.project?.cabinetPlacements : undefined;
  return Array.isArray(placements) && placements.length > 0;
}

function check(id: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([legId]) => legId === id)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${id}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(id);
}

/** Runs one leg; a throw becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

async function call(
  label: string, method: string, path: string, opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { retries: 0, label: `ebatt-616 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
}

const projPath = (id: string): string => `/api/v1/projects/${encodeURIComponent(id)}`;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** "got <status> — <body>", naming a 429 so a shared-session collision reads as one. */
function got(status: number, text: string): string {
  const limited = status === HTTP_TOO_MANY_REQUESTS
    ? " rate limited (429): the projects routes allow 30 writes / 60 reads per minute per user —"
    : "";
  return `got ${status} —${limited} ${text}`;
}

/** The owner's GET, read the way the picker reads it: [ok, detail] against the expected answer and placements. */
async function ownerRead(label: string, id: string, asks: boolean, expected: unknown[]): Promise<[boolean, string]> {
  const res = await call(label, "GET", projPath(id), { cookie: SESSION });
  const placements: unknown = res.json?.result?.project?.cabinetPlacements;
  const ok = res.status === 200 && answers(res.json) === asks && same(placements, expected);
  return [ok, `GET ${got(res.status, "")} answers ${answers(res.json)}, cabinetPlacements ${JSON.stringify(placements)}`];
}

/** RA-616e. `id` is RA-616a's project, or PLACEHOLDER_ID (LIVE_CONTRACT_ONLY, or RA-616a failed). */
async function legE(id: string): Promise<void> {
  await leg("RA-616e", async () => {
    const res = await call("RA-616e", "GET", projPath(id));
    const ok = res.status === 401 && res.json?.error?.type === "authentication_error"
      && res.json?.success !== true && !answers(res.json);
    return [ok, got(res.status, res.text)];
  });
}

async function runFull(): Promise<void> {
  let projectId = "";

  await leg("RA-616a", async () => {
    const res = await call("RA-616a", "POST", "/api/v1/projects", {
      cookie: SESSION, body: { name: PROJECT_NAME, application: "telecom" },
    });
    const id: unknown = res.json?.result?.project?.id;
    projectId = typeof id === "string" ? id : "";
    if (res.status !== 201 || !projectId) return [false, `POST ${got(res.status, res.text)}`];
    return ownerRead("RA-616a", projectId, false, []);
  });

  await leg("RA-616b", async () => {
    if (!projectId) return [false, "prerequisite failed (RA-616a)"];
    const res = await call("RA-616b", "GET", `/api/v1/projects?limit=${LIST_LIMIT}`, { cookie: SESSION });
    const projects: unknown = res.json?.result?.projects;
    const listed = Array.isArray(projects)
      && projects.some((p: Json) => p?.id === projectId && p?.name === PROJECT_NAME);
    const count = Array.isArray(projects) ? projects.length : "none";
    return [res.status === 200 && listed, `list ${got(res.status, "")} rows ${count}, contains ${projectId}: ${listed}`];
  });

  await leg("RA-616c", async () => {
    if (!projectId) return [false, "prerequisite failed (RA-616a)"];
    const res = await call("RA-616c", "PATCH", projPath(projectId), {
      cookie: SESSION, body: { cabinetPlacements: [PLACEMENT] },
    });
    return [res.status === 200 && res.json?.success === true, `PATCH ${got(res.status, res.text)}`];
  });

  await leg("RA-616d", async () => {
    if (!projectId) return [false, "prerequisite failed (RA-616a)"];
    return ownerRead("RA-616d", projectId, true, [PLACEMENT]);
  });

  await legE(projectId || PLACEHOLDER_ID);
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-616 save warn against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  if (LIVE_CONTRACT_ONLY) {
    for (const [id] of LEGS.filter(([legId]) => legId !== "RA-616e")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
    await legE(PLACEHOLDER_ID);
  } else if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-616: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-616 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
