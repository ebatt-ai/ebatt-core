/**
 * EBATT-541 §8.A.1 Runtime Acceptance — the Design Studio's `studioSelection`
 * round-trips through PATCH/GET /api/v1/projects/{id} on a REAL Workers preview
 * with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. The studio unit suites mock the ProjectContext provider,
 * `fetch` and the hooks; the Sprint 1 suites mock D1. None of them sees the
 * selection round-trip through `project_contexts.studio_selection_json` (0077)
 * and the Worker's strict zod parse. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`, #304): green under mocks, broken at the edge.
 * The PATCH body is built with the real `buildStudioSelection`, the helper every
 * studio save site calls.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-541<x>` / `FAIL  RA-541<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts
 * `PASS  RA-`. Adding legs only raises the floor, so no `.github/ra-floor.json`
 * edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an
 * absent requirement: every leg is printed as FAIL and the probe exits 1. The
 * one exception is `LIVE_CONTRACT_ONLY=1` (below).
 *
 * ISOLATION. The probe creates its OWN project (RA-541a) and never writes to the
 * shared `E2E_PROJECT_ID` other legs assert on. It does not delete it:
 * `project_contexts.user_id` has no FK and CI starts from a fresh D1.
 *
 * FIXTURE. The session value comes from `scripts/seed-runtime-acceptance-e2e.ts`
 * (leg 0300) as a RAW token; this probe builds `ebatt_session=<value>` itself.
 * No request sends an `Origin` header, so the auth middleware reaches the cookie
 * check (401, not 403). J5_SOURCE / J5_CLEARANCES are the #1141 J5 studio choices
 * (spec §8.A.1).
 *
 * RATE LIMIT. PATCH /api/v1/projects/{id} allows 30 writes per user per minute
 * per isolate, and CI legs share one seeded user. A 429 is named in the FAIL
 * detail so it is not misread as a schema defect (plan risk R3).
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * SPRINT 4 implements RA-541d, h, i and j: the restore helper against the real
 * cabinet catalog (d), and optimizer reproducibility through D1 JSON (h, i),
 * which is the premise of the studio's reopen redraw, plus a check that the
 * samePlacements oracle rejects a 1 cm move (j).
 *
 * LIVE_CONTRACT_ONLY=1 runs RA-541g only (an unauthenticated PATCH → 401, never
 * 5xx), prints SKIP for the rest and writes nothing — the Deployer's post-deploy
 * smoke.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-541-studio-restore-runtime
 *        LIVE_CONTRACT_ONLY=1 BASE_URL=https://ebatt.ai \
 *          npx tsx scripts/verify-ebatt-541-studio-restore-runtime.ts
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  buildStudioSelection,
  samePlacements,
  studioSelectionFormFields,
} from "../src/app/room-layout-3d/studio-selection";
import { resolveWeights } from "../src/lib/spatial/sector-presets";
import type { StudioSelectionSource } from "../src/app/room-layout-3d/studio-selection";
import type { BatteryPosition } from "../src/lib/spatial/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const LIVE_CONTRACT_ONLY = process.env.LIVE_CONTRACT_ONLY === "1";

/** A syntactically valid id; the 401 fires before any lookup. */
const PLACEHOLDER_ID = "00000000-0000-4000-8000-000000000000";
const HTTP_TOO_MANY_REQUESTS = 429;

/** #1141 J5: cab-telecom-xl with the Data Centre preset (spec §8.A.1). */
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
/** The Data Centre preset's effective clearances (mm), as currentClearances carries them. */
const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
const SEL = buildStudioSelection(J5_SOURCE, J5_CLEARANCES);

/** Three literal placements, the shape the studio's save sites write. */
const POSITIONS: BatteryPosition[] = [
  { x: 0.5, y: 0.5, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
  { x: 1.6, y: 0.5, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  { x: 2.7, y: 0.5, z: 0, rackId: "rack-3", rackIndex: 2, rowIndex: 0 },
];

/** The J5 selection's restored form fields (spec §3.2), as effect 2 applies them. */
const J5_FORM_FIELDS: Record<string, unknown> = {
  cabinetId: "cab-telecom-xl",
  cabinetMode: "library",
  designMode: "cabinet",
  clearancePreset: "data_centre",
  terminalClearance: "300",
  rearClearance: "50",
  sideClearance: "50",
  betweenBlocks: "15",
  shelfThickness: "10",
};

/**
 * The studio's optimize body for 2 × XL Outdoor in a 6×8×3 room. batteryWidth /
 * batteryDepth are the cab-telecom-xl footprint in metres (1000 × 700 mm,
 * migrations/0008_cabinets.sql:38): the client sends the cabinet's footprint as
 * rackWidthM / rackDepthM (useLayoutGeneration.ts:797-803).
 */
const OPT_BODY = {
  room: { length: 6, width: 8, height: 3 },
  batteryWidth: 1.0,
  batteryDepth: 0.7,
  batteryHeight: 0.213,
  batteryCount: 2,
  systemVoltage: 16,
  weights: resolveWeights("balanced"),
};
/** Metres: the 1 cm move RA-541j must see as a different layout. */
const ONE_CM_M = 0.01;

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const LEGS: Array<[string, string]> = [
  ["RA-541a", "owner creates its own project; studioSelection is null"],
  ["RA-541b", "PATCH with the studio save body returns 200 and echoes studioSelection"],
  ["RA-541c", "GET returns the saved studioSelection and cabinetPlacements"],
  ["RA-541d", "restore helper maps the stored selection onto the real cabinet catalog"],
  ["RA-541e", "a bogus preset and an extra key are each 400; the stored selection is unchanged"],
  ["RA-541f", "PATCH studioSelection null returns 200 and clears it"],
  ["RA-541g", "unauthenticated PATCH is 401, never 5xx"],
  ["RA-541h", "optimizer returns candidates and the chosen positions save"],
  ["RA-541i", "a second optimize reproduces the saved placements"],
  ["RA-541j", "the oracle rejects a 1 cm move"],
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
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (opts.cookie) headers.cookie = `${SESSION_CONFIG.COOKIE_NAME}=${opts.cookie}`;
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) },
    { retries: 0, label: `ebatt-541 ${leg}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status/shape it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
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

/** "got <status> — <body>", naming a 429 so a shared-session collision reads as one (R3). */
function got(status: number, text: string): string {
  const limited = status === HTTP_TOO_MANY_REQUESTS
    ? " rate limited (429): PATCH /projects/{id} allows 30 writes/min per user —"
    : "";
  return `got ${status} —${limited} ${text}`;
}

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id), { cookie: SESSION });
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

async function runLive(): Promise<void> {
  for (const [id] of LEGS.filter(([legId]) => legId !== "RA-541g")) console.log(`SKIP  ${id}  LIVE_CONTRACT_ONLY`);
  await legG(PLACEHOLDER_ID);
}

async function legG(projectId: string): Promise<void> {
  await leg("RA-541g", async () => {
    const res = await call("RA-541g", "PATCH", projPath(projectId), { body: { studioSelection: SEL } });
    return [res.status === 401 && res.json?.error?.type === "authentication_error", got(res.status, res.text)];
  });
}

async function runFull(): Promise<void> {
  let projectId = "";
  await leg("RA-541a", async () => {
    const res = await call("RA-541a", "POST", "/api/v1/projects", {
      cookie: SESSION, body: { name: "RA-541 studio restore" },
    });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    const ok = res.status === 201 && projectId !== "" && p.studioSelection === null;
    return [ok, `studioSelection ${JSON.stringify(p?.studioSelection)}, ${got(res.status, res.text)}`];
  });
  const noProject: [boolean, string] = [false, "no project (RA-541a failed)"];

  await leg("RA-541b", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-541b", "PATCH", projPath(projectId), {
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

  await leg("RA-541c", async () => {
    if (!projectId) return noProject;
    const p = await ownerGet("RA-541c", projectId);
    if (!p) return [false, "owner GET did not return 200 with a project"];
    const ok = isDeepStrictEqual(p.studioSelection, SEL) && isDeepStrictEqual(p.cabinetPlacements, POSITIONS);
    return [ok, `studioSelection ${JSON.stringify(p.studioSelection)}, cabinetPlacements ${JSON.stringify(p.cabinetPlacements)}`];
  });

  await leg("RA-541d", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-541d", "GET", "/api/v1/cabinets?is_open_frame=all", { cookie: SESSION });
    const rows: Json[] | undefined = res.json?.result?.cabinets;
    if (res.status !== 200 || !Array.isArray(rows)) return [false, `cabinet catalog ${got(res.status, res.text)}`];
    // The client's partition (RoomLayout3DClient.tsx cabinet fetch).
    const ids = {
      enclosed: rows.filter((r) => r.is_open_frame !== 1).map((r) => String(r.id)),
      rackFrames: rows.filter((r) => r.is_open_frame === 1).map((r) => String(r.id)),
    };
    if (!ids.enclosed.includes("cab-telecom-xl")) return [false, `cab-telecom-xl not in enclosed (${ids.enclosed.join(", ")})`];
    const p = await ownerGet("RA-541d", projectId);
    const fields = studioSelectionFormFields(p?.studioSelection, ids) as Record<string, unknown>;
    const differ = Object.keys(J5_FORM_FIELDS).filter((k) => fields[k] !== J5_FORM_FIELDS[k]);
    return [differ.length === 0, `fields differ: ${differ.map((k) => `${k}=${JSON.stringify(fields[k])}`).join(", ")}`];
  });

  await leg("RA-541e", async () => {
    if (!projectId) return noProject;
    const bogus = await call("RA-541e", "PATCH", projPath(projectId), {
      cookie: SESSION, body: { studioSelection: { ...SEL, clearancePreset: "bogus" } },
    });
    if (bogus.status !== 400) return [false, `bogus preset ${got(bogus.status, bogus.text)}`];
    const extra = await call("RA-541e", "PATCH", projPath(projectId), {
      cookie: SESSION, body: { studioSelection: { ...SEL, extra: 1 } },
    });
    if (extra.status !== 400) return [false, `extra key ${got(extra.status, extra.text)}`];
    const p = await ownerGet("RA-541e", projectId);
    return [isDeepStrictEqual(p?.studioSelection, SEL), `stored studioSelection ${JSON.stringify(p?.studioSelection)}`];
  });

  await leg("RA-541f", async () => {
    if (!projectId) return noProject;
    const res = await call("RA-541f", "PATCH", projPath(projectId), { cookie: SESSION, body: { studioSelection: null } });
    if (res.status !== 200) return [false, `PATCH null ${got(res.status, res.text)}`];
    const p = await ownerGet("RA-541f", projectId);
    return [p !== null && p.studioSelection === null, `stored studioSelection ${JSON.stringify(p?.studioSelection)}`];
  });

  await legG(PLACEHOLDER_ID);
  await legsHij(projectId);
}

/** RA-541h/i/j: the reopen redraw's premise — the optimizer reproduces the saved layout. */
async function legsHij(projectId: string): Promise<void> {
  const noProject: [boolean, string] = [false, "no project (RA-541a failed)"];
  const noSaved: [boolean, string] = [false, "no saved placements (RA-541h failed)"];
  let savedPositions: unknown = null;
  let stored: Json | null = null;

  await leg("RA-541h", async () => {
    if (!projectId) return noProject;
    const opt = await call("RA-541h", "POST", "/api/v1/spatial/optimize", { cookie: SESSION, body: OPT_BODY });
    const candidates: Json[] | undefined = opt.json?.result?.candidates;
    if (opt.status !== 200 || !Array.isArray(candidates) || candidates.length < 1) {
      return [false, `optimize ${got(opt.status, opt.text)}`];
    }
    const positions: unknown = candidates[0].positions;
    const save = await call("RA-541h", "PATCH", projPath(projectId), {
      cookie: SESSION, body: { cabinetPlacements: positions, selectedCandidateIndex: 0 },
    });
    if (save.status !== 200) return [false, `save PATCH ${got(save.status, save.text)}`];
    savedPositions = positions;
    return [true, ""];
  });

  await leg("RA-541i", async () => {
    if (!projectId) return noProject;
    if (savedPositions === null) return noSaved;
    const opt = await call("RA-541i", "POST", "/api/v1/spatial/optimize", { cookie: SESSION, body: OPT_BODY });
    const candidates: Json[] | undefined = opt.json?.result?.candidates;
    if (opt.status !== 200 || !Array.isArray(candidates)) return [false, `second optimize ${got(opt.status, opt.text)}`];
    stored = await ownerGet("RA-541i", projectId);
    if (!stored) return [false, "owner GET did not return 200 with a project"];
    const idx = typeof stored.selectedCandidateIndex === "number" ? stored.selectedCandidateIndex : 0;
    const recomputed: unknown = candidates[idx]?.positions;
    const saved: unknown = stored.cabinetPlacements;
    const len = (v: unknown): number => (Array.isArray(v) ? v.length : -1);
    const first = (v: unknown): string => JSON.stringify(Array.isArray(v) ? v[0] : v);
    return [
      samePlacements(saved, recomputed),
      `saved[${len(saved)}] first ${first(saved)} vs recomputed[${len(recomputed)}] first ${first(recomputed)}`,
    ];
  });

  await leg("RA-541j", async () => {
    if (!projectId) return noProject;
    if (savedPositions === null) return noSaved;
    const saved: unknown = (stored ?? (await ownerGet("RA-541j", projectId)))?.cabinetPlacements;
    if (!Array.isArray(saved) || saved.length === 0) return [false, `saved placements ${JSON.stringify(saved)}`];
    const unmoved = JSON.parse(JSON.stringify(saved)) as Json[];
    const moved = JSON.parse(JSON.stringify(saved)) as Json[];
    moved[0].x = Number(moved[0].x) + ONE_CM_M;
    const rejectsMove = !samePlacements(saved, moved);
    const acceptsCopy = samePlacements(saved, unmoved);
    return [rejectsMove && acceptsCopy, `rejects 1 cm move: ${rejectsMove}, accepts an unmoved copy: ${acceptsCopy}`];
  });
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-541 studio restore against ${BASE_URL}${LIVE_CONTRACT_ONLY ? " (LIVE_CONTRACT_ONLY)" : ""}`);
  // A fixture that fails the schema would make every leg compare null with null.
  if (SEL === null) throw new Error("buildStudioSelection(J5_SOURCE, J5_CLEARANCES) returned null — fixture bug");
  if (LIVE_CONTRACT_ONLY) {
    await runLive();
  } else if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await runFull();
  }
  const total = passed + failures.length;
  console.log(`RA-541: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-541 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
