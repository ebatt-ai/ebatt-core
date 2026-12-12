/**
 * EBATT-604 §8.A Runtime Acceptance — the HTTP sequence the fixed "Save to a
 * project" → Create project flow makes, against a REAL Workers preview with
 * local D1, not a vitest mock.
 *
 * WHAT IT DRIVES. The create form (ProjectCreateModal, prefilled from the
 * picker's filter) POSTs `{ name, application: "telecom" }`; `pick(newId)` then
 * runs `activate(newId)` (GET by id), and the studio's next save PATCHes the
 * layout + `studioSelection` onto that project. The picker's `listProjects({
 * limit: 50 })` must list the new project. Body shapes are the ones
 * `ProjectContextProvider.createProject` / `listProjects` build, and the PATCH
 * selection is built with the real `buildStudioSelection`.
 *
 * WHAT IT DOES NOT PROVE. The DOM stacking fix itself (one dialog, portalled to
 * document.body) is browser-only; it is pinned by
 * src/components/projects/__tests__/AttachToProjectModal.create.test.tsx and the
 * spec §8 browser checklist. RA-604g only checks the dialog's entry point (the
 * studio save chip) still server-renders.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-604<x>` / `FAIL  RA-604<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` prints every leg as FAIL and
 * exits 1.
 *
 * ISOLATION. Creates its OWN project (RA-604a) and never writes to the shared
 * `E2E_PROJECT_ID`. No request sends an `Origin` header, so the auth middleware
 * reaches the cookie check (401, not 403).
 *
 * RATE LIMIT / MUTATING. One POST and one PATCH as the shared user; both use
 * `probeFetch` with `retries: 0`. A 429 is named in the FAIL detail.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-604-save-dialog-create-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { buildStudioSelection } from "../src/app/room-layout-3d/studio-selection";
import type { StudioSelectionSource } from "../src/app/room-layout-3d/studio-selection";
import type { BatteryPosition } from "../src/lib/spatial/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";

const HTTP_TOO_MANY_REQUESTS = 429;
/** The name the owner typed into the picker's filter (spec §3.1). */
const PROJECT_NAME = "Rectifiers-Test";
/** The picker's FETCH_LIMIT (AttachToProjectModal.tsx). */
const LIST_LIMIT = 50;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHIP_MARKER = 'data-testid="studio-save-chip"';

/** Same fixture as the EBATT-541 probe: #1141 J5, cab-telecom-xl with the Data Centre preset. */
const J5_SOURCE: StudioSelectionSource = {
  designMode: "cabinet",
  cabinetMode: "library",
  cabinetId: "cab-telecom-xl",
  clearancePreset: "data_centre",
  includeCharger: false,
  rackFrameId: "",
  seismicRequirement: "",
  customCabinetWidth: "800",
  customCabinetDepth: "600",
  customCabinetHeight: "2000",
  customWallThickness: "3",
  customCompartments: "4",
};
const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
const SEL = buildStudioSelection(J5_SOURCE, J5_CLEARANCES);

/** Three literal placements, the shape the studio's save sites write. */
const POSITIONS: BatteryPosition[] = [
  { x: 0.5, y: 0.5, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
  { x: 1.6, y: 0.5, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  { x: 2.7, y: 0.5, z: 0, rackId: "rack-3", rackIndex: 2, rowIndex: 0 },
];

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-604a", "create form POST {name, application: telecom} returns 201 with a UUID id and the name"],
  ["RA-604b", "the picker's list (limit 50) contains the new project"],
  ["RA-604c", "activate(newId) GET by id returns the project"],
  ["RA-604d", "studio save PATCH returns 200 and echoes studioSelection"],
  ["RA-604e", "GET round-trips studioSelection and cabinetPlacements"],
  ["RA-604f", "cookie-less POST is 401 authentication_error, never 5xx"],
  ["RA-604g", "anonymous GET /design-studio is 200 text/html with the save chip"],
];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

async function call(
  leg: string,
  method: string,
  path: string,
  opts: { cookie?: string; body?: unknown } = {},
): Promise<{ status: number; json: Json | null; text: string; type: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { retries: 0, label: `ebatt-604 ${leg}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML page or error page) — the leg judges status/text instead.
    json = null;
  }
  return { status: res.status, json, text: res.text, type: res.headers.get("content-type") ?? "" };
}

/** Runs one leg; a thrown probeFetch timeout becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;

/** "got <status> — <body>", naming a 429 so a shared-session collision reads as one. */
function got(status: number, text: string): string {
  const limited = status === HTTP_TOO_MANY_REQUESTS
    ? " rate limited (429): project writes allow 30/min per user —"
    : "";
  return `got ${status} —${limited} ${text.slice(0, 300)}`;
}

async function runFull(): Promise<void> {
  let projectId = "";
  await leg("RA-604a", async () => {
    const res = await call("RA-604a", "POST", "/api/v1/projects", {
      cookie: SESSION, body: { name: PROJECT_NAME, application: "telecom" },
    });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" && UUID_RE.test(p.id) ? p.id : "";
    const ok = res.status === 201 && projectId !== "" && p.name === PROJECT_NAME;
    return [ok, `id ${JSON.stringify(p?.id)}, name ${JSON.stringify(p?.name)}, ${got(res.status, res.text)}`];
  });
  const noProject: [boolean, string] = [false, "no project (RA-604a failed)"];

  await leg("RA-604b", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-604b", "GET", `/api/v1/projects?limit=${LIST_LIMIT}`, { cookie: SESSION });
    const rows: Json[] | undefined = res.json?.result?.projects;
    const hit = Array.isArray(rows) && rows.some((r) => r.id === projectId && r.name === PROJECT_NAME);
    return [res.status === 200 && hit, `${Array.isArray(rows) ? rows.length : "no"} rows, ${got(res.status, res.text)}`];
  });

  await leg("RA-604c", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-604c", "GET", projPath(projectId), { cookie: SESSION });
    return [res.status === 200 && res.json?.result?.project?.id === projectId, got(res.status, res.text)];
  });

  await leg("RA-604d", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-604d", "PATCH", projPath(projectId), {
      cookie: SESSION,
      body: {
        roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
        cabinetPlacements: POSITIONS,
        sectorPreset: "balanced",
        selectedCandidateIndex: 0,
        studioSelection: SEL,
      },
    });
    const echoed: unknown = res.json?.result?.project?.studioSelection;
    const ok = res.status === 200 && isDeepStrictEqual(echoed, SEL);
    return [ok, `studioSelection ${JSON.stringify(echoed)}, ${got(res.status, res.text)}`];
  });

  await leg("RA-604e", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-604e", "GET", projPath(projectId), { cookie: SESSION });
    const p = res.json?.result?.project;
    const ok = res.status === 200 && isDeepStrictEqual(p?.studioSelection, SEL)
      && isDeepStrictEqual(p?.cabinetPlacements, POSITIONS);
    return [ok, `studioSelection ${JSON.stringify(p?.studioSelection)}, cabinetPlacements ${JSON.stringify(p?.cabinetPlacements)}, status ${res.status}`];
  });
}

async function runAnonymous(): Promise<void> {
  await leg("RA-604f", async () => {
    const res = await call("RA-604f", "POST", "/api/v1/projects", { body: { name: PROJECT_NAME, application: "telecom" } });
    const ok = res.status === 401 && res.json?.error?.type === "authentication_error";
    return [ok, got(res.status, res.text)];
  });

  await leg("RA-604g", async () => {
    const res = await call("RA-604g", "GET", "/design-studio");
    const ok = res.status === 200 && res.type.includes("text/html") && res.text.includes(CHIP_MARKER);
    return [ok, `status ${res.status}, content-type ${res.type}, chip marker present: ${res.text.includes(CHIP_MARKER)}`];
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-604 save-dialog create flow against ${BASE_URL}`);
  // A fixture that fails the schema would make RA-604d/e compare null with null.
  if (SEL === null) throw new Error("buildStudioSelection(J5_SOURCE, J5_CLEARANCES) returned null — fixture bug");
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
    await runAnonymous();
  }
  const total = passed + failures.length;
  console.log(`RA-604: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-604 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
