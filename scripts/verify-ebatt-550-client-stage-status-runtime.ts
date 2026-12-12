/**
 * EBATT-550 §8.A Runtime Acceptance — no client save sends `stageStatuses`, and the D5 rail
 * (including the stale round trip) still comes out right, on a REAL Workers preview with local
 * D1, not a vitest mock (#1136).
 *
 * WHY THIS PROBE EXISTS. The unit suites run the patch builders on hand-built inputs and mock
 * the provider. They cannot show that each module's real save body is still accepted by the
 * strict PATCH route on workerd once the key is gone, or that the rail and the studio's stale
 * signal are still derived correctly with no client status at all (EBATT-248's stale used to be
 * stamped by two of the builders this spec edited). That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1250-…` runs this in CI). RA-550a–m: every body
 * is built by the REAL builder from a fresh `GET P` (`stage`, `application`), as the pages do,
 * and is checked for the absence of the key BEFORE it is sent. The expected maps are
 * `deriveStageStatuses` (stage-backfill.ts) over PHASE_EVIDENCE, and the layout basis
 * (queries.ts pushLayoutBasis) for stage 9 stale.
 *
 * STATUS_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs RA-550B1–B7 on a separate
 * project Q, see `scripts/lib/ebatt-550-browser-legs.ts`. RATE GUARD: the PATCH limit is
 * 30/min/user, so browser mode runs the browser legs ONLY; with STATUS_ALL=1 it runs the
 * browser-free legs first, pauses 60 s, then the browser legs. The mode is printed.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * NOT PROVEN HERE: the DC configurator's page body (e2e/ebatt-330-…:282 and the unit tests
 * cover it), and production behaviour with the owner's session (operator step).
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-550<x>` / `FAIL  RA-550<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the
 * floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness: every leg prints FAIL
 * and the probe exits 1. A leg whose prerequisite failed prints FAIL naming it.
 *
 * ISOLATION / MUTATING. Creates its own projects and deletes nothing (CI starts from a fresh
 * D1). Every call uses `probeFetch` with `retries: 0` and no `Origin` header. Default budget:
 * 12 PATCHes, 1 POST, about 30 GETs. A 429 fails its leg and names the status.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-550-client-stage-status-runtime
 *        STATUS_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-550-client-stage-status-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  buildIEEE485Patch,
  buildH2VentPatch,
  buildSelectedBatteryPatch,
  buildRoomLayoutPatch,
  buildH2ZonePatch,
} from "../src/lib/project-context/calculator-hydrate";
import { buildSafetyVentilationPatch } from "../src/lib/project-context/safety-patch";
import { buildVentPortsPatch } from "../src/lib/project-context/vent-ports-patch";
import { buildDcSystemPatch, type DcSystemResultSnapshot } from "../src/lib/dc-systems/dc-persistence";
import { buildStudioSelection } from "../src/app/room-layout-3d/studio-selection";
import type { ProjectContextPatch } from "../src/lib/project-context/types";
import {
  BROWSER_LEGS, browserLegs, J5_CLEARANCES, J5_SOURCE, RA550_PORTS, type ProbeCall,
} from "./lib/ebatt-550-browser-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.STATUS_BROWSER === "1";
const RUN_FREE = !BROWSER || process.env.STATUS_ALL === "1";
const RATE_PAUSE_MS = 60_000;

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type Pills = Record<string, string>;
type Outcome = [boolean, string];

/** The baseSnapshot literal of src/lib/dc-systems/__tests__/dc-persistence.test.ts:22-32, 60-73. */
const RA550_DC_SNAPSHOT: DcSystemResultSnapshot = {
  requirement: {
    batteryAgingFactor: 1.25, capacityRatingFactor: 1.1, batteryTemperatureCorrectionFactor: 1.0,
    totalLoadWatts: 2400, totalEnergyDemandWh: 4800, designEnergyDemandWh: 6600,
    optimumBatteryCapacityAh: 137.5, continuousLoadCurrentA: 50, optimumChargerContinuousRatingA: 62.5,
  },
  cheapest: null,
  smallest: null,
  candidateCount: 3,
  input: {
    nominalBatteryVoltage: 48, depthOfDischargePercent: 85, futureGrowthContingencyPercent: 10,
    designMarginPercent: 10, rechargeRatePercent: 10,
  },
  savedAt: "2026-07-19T15:00:00.000Z",
};
/** The full H2VisualizationResult of src/__tests__/wizard/stage-advance-modules.test.tsx:323-338. */
const RA550_H2_ZONE = {
  grid: {
    rows: 1, cols: 1, cellSize: 0.5,
    cells: [{ row: 0, col: 0, centerX: 0.25, centerY: 0.25, concentration: 0.2, zone: "safe" }],
    maxConcentration: 0.2, minConcentration: 0.2,
  },
  zoneSummary: [{ zone: "safe", cellCount: 1, areaPercent: 100 }],
  isCompliant: true, safeAreaPercent: 100, dangerAreaPercent: 0, recommendations: [],
};
const ROOM = { lengthM: 6, widthM: 8, heightM: 3 };
const PLACEMENTS = [{ rackId: "ra550-r1", x: 0.5, y: 0.5, z: 0 }];
const IEEE = { batteryType: "vrla", industry: "dataCenter", systemVoltage: "108" };
const NOT_STARTED = { E1: "not-started", E2: "not-started", E3: "not-started", E4: "not-started", E5: "not-started", E6: "not-started" };
const FINAL_MAP = { "3": "complete", "4": "complete", "5": "complete", "6": "complete", "9": "touched" };

const FREE_LEGS: Array<[string, string]> = [
  ["RA-550a", "owner creates project P (201 with an id)"],
  ["RA-550b", "real buildIEEE485Patch: no key, 200, map {3:touched,4:complete}, E2 in-progress, others not-started"],
  ["RA-550c", "real buildH2VentPatch: no key, 200, map {3:complete,4:complete}, E2 complete"],
  ["RA-550d", "real buildDcSystemPatch: no key, 200, map unchanged (not D5 evidence), dcSystemResult.candidateCount 3"],
  ["RA-550e", "real buildSelectedBatteryPatch: no key, 200, map adds 5/6 complete, E3 complete"],
  ["RA-550f", "real buildRoomLayoutPatch: no key, 200, 9 touched, E4 in-progress"],
  ["RA-550g", "real buildH2ZonePatch: no key, 200, map unchanged, h2ZoneResult has no grid"],
  ["RA-550h", "real buildVentPortsPatch: no key, 200, map unchanged, 2 ventPorts"],
  ["RA-550i", "real buildSafetyVentilationPatch: no key, 200, map unchanged"],
  ["RA-550j", "IEEE re-save after the layout: no key, 200, 9 stale, E4 stale (the banner source, no client status)"],
  ["RA-550k", "the studio's re-sync layout body: 200, 9 touched, E4 in-progress"],
  ["RA-550l", "battery re-selection after the layout: no key, 200, 9 stale"],
  ["RA-550m", "2D Confirm layout re-save: no key, 200, map {3-6 complete, 9 touched}, full pill row"],
];
const LEGS = [...(RUN_FREE ? FREE_LEGS : []), ...(BROWSER ? BROWSER_LEGS : [])];

const failures: string[] = [];
let passed = 0;

function check(leg: string, ok: boolean, detail: string): void {
  const desc = LEGS.find(([id]) => id === leg)?.[1] ?? "";
  console.log(`${ok ? "PASS" : "FAIL"}  ${leg}  ${desc}${ok ? "" : ` — ${detail}`}`);
  if (ok) passed += 1;
  else failures.push(leg);
}

/** Runs one leg; a throw (probeFetch timeout, Playwright wait) becomes that leg's FAIL. */
async function leg(id: string, fn: () => Promise<Outcome>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
  }
}

const cookie = (): string => `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`;

const call: ProbeCall = async (label, method, path, body) => {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers: { "content-type": "application/json", cookie: cookie() }, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-550 ${label}` },
  );
  let json: Json | null;
  try {
    json = JSON.parse(res.text) as Json;
  } catch {
    // A non-JSON body (an HTML error page) — the leg fails on the status it prints.
    json = null;
  }
  return { status: res.status, json, text: res.text.slice(0, 300) };
};

const projPath = (id: string): string => `/api/v1/projects/${id}`;

/** The project from GET /api/v1/projects/P; throws on a non-200. */
async function getProject(label: string, P: string): Promise<Json> {
  const res = await call(label, "GET", projPath(P));
  const project = res.json?.result?.project;
  if (res.status !== 200 || typeof project !== "object" || project === null) {
    throw new Error(`GET project got ${res.status} — ${res.text}`);
  }
  return project as Json;
}

/** E1–E6 pill statuses from the SSR'd project page (as verify-ebatt-545-…:129-145). */
async function pills(label: string, P: string): Promise<Pills> {
  const res = await probeFetch(
    `${BASE_URL}/projects/${P}`,
    { method: "GET", redirect: "manual", headers: { cookie: cookie() } },
    { retries: 0, label: `ebatt-550 ${label} page` },
  );
  if (res.status !== 200) throw new Error(`GET /projects/P got ${res.status} (location ${res.headers.get("location")})`);
  const found: Pills = {};
  for (const phase of ["E1", "E2", "E3", "E4", "E5", "E6"]) {
    const m = new RegExp(`href="#phase-${phase}"[^>]*data-status="([a-z-]+)"`).exec(res.text);
    found[phase] = m?.[1] ?? "<absent>";
  }
  return found;
}

/** What a leg expects after its PATCH. `map` deep-equals; `keys` / `pills` are per key. */
interface Want {
  map?: Json;
  keys?: Record<string, string>;
  pills?: Pills;
  /** Extra check on the GET project; returns a problem, or null. */
  extra?: (project: Json) => string | null;
}

let lastMap: Json = {};

/**
 * One PATCH leg: fresh GET P, build the body with the real builder, require no key, PATCH,
 * then compare the derived map (and pills when asked) with `want`.
 */
async function patchLeg(P: string, id: string, build: (p: Json) => ProjectContextPatch, want: Want): Promise<Outcome> {
  const body = build(await getProject(id, P));
  if (Object.prototype.hasOwnProperty.call(body, "stageStatuses")) {
    return [false, `built body carries stageStatuses ${JSON.stringify(body.stageStatuses)}`];
  }
  const res = await call(id, "PATCH", projPath(P), body);
  if (res.status !== 200) return [false, `PATCH got ${res.status} — ${res.text}`];
  const after = await getProject(id, P);
  const map: Json = after.stageStatuses ?? {};
  lastMap = map;
  const pill = want.pills ? await pills(id, P) : null;
  const problems: string[] = [];
  if (want.map && !isDeepStrictEqual(map, want.map)) problems.push(`map ≠ ${JSON.stringify(want.map)}`);
  for (const [k, v] of Object.entries(want.keys ?? {})) if (map[k] !== v) problems.push(`stage ${k} ≠ ${v}`);
  for (const [k, v] of Object.entries(want.pills ?? {})) if (pill?.[k] !== v) problems.push(`${k} pill ≠ ${v}`);
  const extra = want.extra?.(after);
  if (extra) problems.push(extra);
  return [problems.length === 0, `${problems.join("; ")} — stageStatuses ${JSON.stringify(map)}${pill ? `, pills ${JSON.stringify(pill)}` : ""}`];
}

const ieee = (p: Json, requiredCellCapacity: number): ProjectContextPatch => buildIEEE485Patch({
  ...IEEE, ieee485Result: { requiredCellCapacity, cellsInSeries: 54 },
  currentStage: p.stage, currentApplication: p.application,
});
const layout2d = (p: Json): ProjectContextPatch => buildRoomLayoutPatch({
  roomDimensions: ROOM, cabinetPlacements: PLACEMENTS,
  clearanceValidation: { isValid: true, violations: [] }, priorStage: p.stage,
});

/** RA-550b–m on project P, in order: each builds on the evidence the previous left. */
async function patchLegs(P: string): Promise<void> {
  await leg("RA-550b", () => patchLeg(P, "RA-550b", (p) => ieee(p, 320), {
    map: { "3": "touched", "4": "complete" }, pills: { ...NOT_STARTED, E2: "in-progress" },
  }));
  await leg("RA-550c", () => patchLeg(P, "RA-550c", (p) => buildH2VentPatch({
    h2VentResult: { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2 }, currentStage: p.stage,
  }), { map: { "3": "complete", "4": "complete" }, pills: { E2: "complete" } }));
  await leg("RA-550d", () => patchLeg(P, "RA-550d", (p) => buildDcSystemPatch({ snapshot: RA550_DC_SNAPSHOT, priorStage: p.stage }), {
    map: { "3": "complete", "4": "complete" },
    extra: (a) => (a.dcSystemResult?.candidateCount === 3 ? null : `dcSystemResult.candidateCount ${JSON.stringify(a.dcSystemResult?.candidateCount)}`),
  }));
  await leg("RA-550e", () => patchLeg(P, "RA-550e", (p) => buildSelectedBatteryPatch({ batteryId: "ra550-bat-1", priorStage: p.stage }), {
    map: { "3": "complete", "4": "complete", "5": "complete", "6": "complete" }, pills: { E3: "complete" },
  }));
  await leg("RA-550f", () => patchLeg(P, "RA-550f", layout2d, { keys: { "9": "touched" }, pills: { E4: "in-progress" } }));
  const fMap = lastMap;
  await leg("RA-550g", () => patchLeg(P, "RA-550g", (p) => buildH2ZonePatch({ h2ZoneResult: RA550_H2_ZONE, priorStage: p.stage }), {
    map: fMap,
    extra: (a) => (a.h2ZoneResult && !("grid" in a.h2ZoneResult) ? null : `h2ZoneResult keys ${JSON.stringify(Object.keys(a.h2ZoneResult ?? {}))}`),
  }));
  await leg("RA-550h", () => patchLeg(P, "RA-550h", (p) => buildVentPortsPatch({ ventPorts: RA550_PORTS, priorStage: p.stage }), {
    map: fMap, extra: (a) => (a.ventPorts?.length === 2 ? null : `ventPorts length ${JSON.stringify(a.ventPorts?.length)}`),
  }));
  await leg("RA-550i", () => patchLeg(P, "RA-550i", (p) => buildSafetyVentilationPatch({
    ventilationResult: { fanSystem: { totalFans: 3 }, apertureArea: 1.25 }, priorStage: p.stage,
  }), { map: fMap }));
  await leg("RA-550j", () => patchLeg(P, "RA-550j", (p) => ieee(p, 400), { keys: { "9": "stale" }, pills: { E4: "stale" } }));
  // The body useLayoutGeneration.ts builds at its first persist site (the Re-sync topology save).
  await leg("RA-550k", () => patchLeg(P, "RA-550k", () => ({
    roomDimensions: ROOM, cabinetPlacements: PLACEMENTS, sectorPreset: "balanced", selectedCandidateIndex: 0,
    studioSelection: buildStudioSelection(J5_SOURCE, J5_CLEARANCES),
  }), { keys: { "9": "touched" }, pills: { E4: "in-progress" } }));
  await leg("RA-550l", () => patchLeg(P, "RA-550l", (p) => buildSelectedBatteryPatch({ batteryId: "ra550-bat-2", priorStage: p.stage }), {
    keys: { "9": "stale" },
  }));
  await leg("RA-550m", () => patchLeg(P, "RA-550m", layout2d, {
    map: FINAL_MAP,
    pills: { E1: "not-started", E2: "complete", E3: "complete", E4: "in-progress", E5: "not-started", E6: "not-started" },
  }));
}

async function freeLegs(): Promise<void> {
  let P = "";
  await leg("RA-550a", async () => {
    const res = await call("RA-550a", "POST", "/api/v1/projects", { name: `RA-550 P ${new Date().toISOString()}` });
    const id = res.json?.result?.project?.id;
    P = res.status === 201 && typeof id === "string" ? id : "";
    return [P !== "", `got ${res.status} — ${res.text}`];
  });
  if (!P) {
    for (const [id] of FREE_LEGS.slice(1)) check(id, false, "prerequisite RA-550a failed");
    return;
  }
  console.log(`INFO  probe project ${P}`);
  await patchLegs(P);
}

async function main(): Promise<void> {
  const mode = !BROWSER ? "browser-free" : RUN_FREE ? "browser-free + browser (STATUS_ALL=1)" : "browser only (STATUS_BROWSER=1)";
  console.log(`[§8.A] EBATT-550 client stage-status removal against ${BASE_URL} — mode: ${mode}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    if (RUN_FREE) await freeLegs();
    if (BROWSER) {
      if (RUN_FREE) {
        console.log(`INFO  pausing ${RATE_PAUSE_MS / 1000} s for the 30/min PATCH limit`);
        await new Promise((resolve) => setTimeout(resolve, RATE_PAUSE_MS));
      }
      await browserLegs({ baseUrl: BASE_URL, cookieName: SESSION_CONFIG.COOKIE_NAME, session: SESSION, call, leg, check });
    }
  }
  const total = passed + failures.length;
  console.log(`RA-550: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-550 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
