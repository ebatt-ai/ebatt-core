/**
 * EBATT-543 §8.A Runtime Acceptance — the Cosmic H2 calculator opens with the
 * project's values, on a REAL Workers preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/project-context/calculator-hydrate.test.ts`
 * runs the real `openH2VentForm` on hand-built records, and the component tests
 * mock the calculator hook and the project provider outright. None of them sees
 * the project JSON the real PATCH/requirements routes stored in `project_contexts`
 * on workerd come back through GET and pre-fill the form, nor the pre-filled form
 * calculate on the edge. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1180-…` runs this in CI):
 *   RA-543a–f create a project, file requirements, an IEEE 485 result and a room,
 *   check the real open form, calculate it on the edge, then select a battery and
 *   check that it replaces the IEEE result as the cells/capacity source (D-2).
 *   RA-543g–i file the RA-543e result through the real `buildH2VentPatch` with the
 *   form as `h2VentResult.inputs` and a changed room (D-1, D-6), check the stored
 *   inputs and room restore through `openH2VentForm`, then check that a later
 *   studio room write wins while the calculator's own inputs survive (D-3).
 *
 * H2_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs the default legs
 * first, then opens the page signed in with Playwright:
 *   RA-543B1 the five inputs hold the fresh GET project's open form, the
 *            dead target-concentration input is absent (#h2-dilution) and the
 *            h2-prefill-source note is visible.
 *   RA-543B2 the result renders with no input edit, and no PATCH to the project is
 *            sent from navigation until 5 s after it (D-5; advanceStage is a PATCH
 *            too, so the suppressed stage advance is covered).
 *   RA-543B3 typing a room length of 11 sends one result PATCH (the one whose body
 *            holds h2VentResult; advanceStage's PATCH does not) carrying
 *            roomDimensions.lengthM 11 and h2VentResult.inputs.length '11', it
 *            returns 200, and a reload shows 11.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-543<x>` / `FAIL  RA-543<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts
 * `PASS  RA-`. Adding legs only raises the floor, so no `.github/ra-floor.json`
 * edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an
 * absent requirement: every leg is printed as FAIL and the probe exits 1. A leg
 * whose prerequisite failed prints FAIL naming that prerequisite.
 *
 * ISOLATION. The probe creates its OWN project (RA-543a) and never writes to the
 * shared `E2E_PROJECT_ID`. It does not delete it: CI starts from a fresh D1.
 *
 * FIXTURE. The session comes from `scripts/seed-runtime-acceptance-e2e.ts` (leg
 * 0300) as a RAW token; this probe builds `ebatt_session=<value>` itself. No
 * request sends an `Origin` header. The requirements are the #1141 seed's
 * SAMPLE_SPEC_REQUIREMENTS (importing it does not run that seed's main). The real
 * `openH2VentForm` builds every form and the real `buildH2VentPatch` every H2 patch.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-543-h2-prefill-restore-runtime
 *        H2_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-543-h2-prefill-restore-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import {
  buildH2VentPatch,
  openH2VentForm,
  restorableH2VentInputs,
  sameH2VentInputs,
  type H2VentInputs,
  type H2VentOpen,
} from "../src/lib/project-context/calculator-hydrate";
import type { ProjectContext, RoomDimensions } from "../src/lib/project-context/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.H2_BROWSER === "1";

const SOURCE = "spec:ra-543-fixture";
const PAGE_PATH = "/tools/hydrogen-venting-calculator";
const RESULT_TEXT = "Required natural ventilation flow.";
const PREFILL_TIMEOUT_MS = 15_000;
const RESULT_TIMEOUT_MS = 30_000;
const NO_PATCH_WINDOW_MS = 5_000;
const POLL_INTERVAL_MS = 250;

/** The hook's initial state (useH2VentingCalculatorState.ts:134-156). */
const COSMIC_DEFAULTS: H2VentInputs = {
  batteryType: "VRLA",
  chargingMethod: "Float",
  numCells: "24",
  batteryCapacity: "100",
  dilutionFactor: "2",
  length: "5",
  width: "4",
  height: "3",
  ventilationType: "Natural",
  fanFlowMargin: "20",
  fansInParallel: "1",
  fanRedundancy: "1",
  heightDifference: "1.5",
  useStackEffect: false,
  deltaT: "5",
  ambientTemp: "25",
  altitude: "0",
};
const IEEE_FIXTURE = { cellsInSeries: 54, requiredCellCapacity: 320 };
const STUDIO_ROOM = { lengthM: 6, widthM: 8, heightM: 3 };
/** RA-543g: the room the calculator writes; RA-543i: the room a later studio save writes. */
const CALCULATOR_ROOM = { lengthM: 7, widthM: 9, heightM: 3.5 };
const LATER_STUDIO_ROOM = { lengthM: 10, widthM: 12, heightM: 4 };
/** RA-543B3: the room length typed into the page. */
const TYPED_LENGTH = 11;
/** Every key the strict selectedBatterySchema / batterySnapshotSchema require (schemas.ts:75-104). */
const SELECTED_BATTERY = {
  batteryId: "ra-543-fixture",
  userBatteryId: null,
  quantity: 18,
  seriesGroups: 9,
  parallelGroups: 2,
  snapshot: {
    batteryId: "ra-543-fixture",
    model: "RA-543 12V 200Ah",
    manufacturer: "RA fixture",
    chemistry: "VRLA",
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 200,
    dimensionsMm: { lengthMm: 520, widthMm: 238, heightMm: 220 },
    weightKg: null,
    capturedAt: "2026-09-30T00:00:00.000Z",
  },
};

/** The inputs B1 reads, keyed to the form field each shows. */
const BROWSER_INPUTS: Array<[string, keyof H2VentInputs]> = [
  ["#h2-num-cells", "numCells"],
  ["#h2-capacity", "batteryCapacity"],
  ["#h2-length", "length"],
  ["#h2-width", "width"],
  ["#h2-height", "height"],
];

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-543a", "owner creates its own project (201 with an id)"],
  ["RA-543b", "POST requirements with the sample values returns 200"],
  ["RA-543c", "PATCH ieee485Result {54, 320} and roomDimensions {6, 8, 3} returns 200"],
  ["RA-543d", "openH2VentForm of the GET project: VRLA / 54 / 320 / 6x8x3 / 30 °C, ieee485, room from project"],
  ["RA-543e", "POST /api/v1/calculate/h2-venting with the hook's body for that form returns 200, ventilationFlow > 0"],
  ["RA-543f", "PATCH selectedBattery returns 200; openH2VentForm of the GET project: 54 / 400, selectedBattery"],
  ["RA-543g", "buildH2VentPatch carries h2VentResult.inputs and roomDimensions {7, 9, 3.5}; the PATCH returns 200; no stageStatuses"],
  ["RA-543h", "GET holds room {7, 9, 3.5} and restorable inputs; openH2VentForm: dilution 1 / Hybrid / 54 / 400 / length 7"],
  ["RA-543i", "PATCH roomDimensions {10, 12, 4} returns 200; openH2VentForm: 10x12x4, dilution 1 (studio room wins, inputs survive)"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-543B1", "signed-in page pre-fills the five inputs from the project, has no #h2-dilution, and shows the source note"],
  ["RA-543B2", "the result renders with no edit and no PATCH to the project is sent on load"],
  ["RA-543B3", "typing room length 11 sends a 200 result PATCH with roomDimensions and inputs; a reload shows 11"],
];
const LEGS = BROWSER ? [...DEFAULT_LEGS, ...BROWSER_LEGS] : DEFAULT_LEGS;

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
  body?: unknown,
): Promise<{ status: number; json: Json | null; text: string }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}`,
  };
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-543 ${leg}` },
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

/** Runs one leg; a thrown timeout becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<[boolean, string]>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const prerequisite = (id: string): [boolean, string] => [false, `prerequisite ${id} failed`];

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id));
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

/** First field of `open` that differs from `expected`, or null when all match. */
function firstOpenMismatch(open: H2VentOpen, expected: Record<string, unknown>): string | null {
  const flat: Record<string, unknown> = {
    ...open.form,
    batterySource: open.batterySource,
    roomFromProject: open.roomFromProject,
  };
  for (const [key, value] of Object.entries(expected)) {
    if (flat[key] !== value) return `${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(flat[key])}`;
  }
  return null;
}

/** Exact equality of a stored room with the expected one. */
function sameRoom(room: Partial<RoomDimensions> | null | undefined, expected: RoomDimensions): boolean {
  return room?.lengthM === expected.lengthM && room?.widthM === expected.widthM && room?.heightM === expected.heightM;
}

/** RA-543a–i. Returns the project id when every default leg passed, else null. */
async function defaultLegs(): Promise<string | null> {
  let projectId = "";
  await leg("RA-543a", async () => {
    const res = await call("RA-543a", "POST", "/api/v1/projects", { name: `RA-543 probe ${new Date().toISOString()}` });
    const p = res.json?.result?.project;
    projectId = typeof p?.id === "string" ? p.id : "";
    return [res.status === 201 && projectId !== "", `got ${res.status} — ${res.text}`];
  });

  let requirementsOk = false;
  await leg("RA-543b", async () => {
    if (!projectId) return prerequisite("RA-543a");
    const res = await call("RA-543b", "POST", `${projPath(projectId)}/requirements`, {
      values: SAMPLE_SPEC_REQUIREMENTS,
      source: SOURCE,
    });
    requirementsOk = res.status === 200;
    return [requirementsOk, `got ${res.status} — ${res.text}`];
  });

  let patched = false;
  await leg("RA-543c", async () => {
    if (!requirementsOk) return prerequisite("RA-543b");
    const res = await call("RA-543c", "PATCH", projPath(projectId), {
      ieee485Result: IEEE_FIXTURE,
      roomDimensions: STUDIO_ROOM,
    });
    patched = res.status === 200;
    return [patched, `got ${res.status} — ${res.text}`];
  });

  let form: H2VentInputs | null = null;
  await leg("RA-543d", async () => {
    if (!patched) return prerequisite("RA-543c");
    const project = await ownerGet("RA-543d", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const open = openH2VentForm(project as ProjectContext, COSMIC_DEFAULTS);
    const miss = firstOpenMismatch(open, {
      batteryType: "VRLA", numCells: "54", batteryCapacity: "320", length: "6", width: "8", height: "3",
      ambientTemp: "30", batterySource: "ieee485", roomFromProject: true,
    });
    if (miss === null) form = open.form;
    return [miss === null, `first mismatch ${miss}`];
  });

  let calculated = false;
  let calcResult: unknown = null;
  await leg("RA-543e", async () => {
    if (!form) return prerequisite("RA-543d");
    // The body the hook sends (useH2VentingCalculatorState.ts:193-219), stack effect off.
    const res = await call("RA-543e", "POST", "/api/v1/calculate/h2-venting", {
      batteryType: form.batteryType,
      chargingMethod: form.chargingMethod,
      numCells: parseFloat(form.numCells),
      capacityC10: parseFloat(form.batteryCapacity),
      targetConcentration: parseFloat(form.dilutionFactor),
      roomVolume: parseFloat(form.length) * parseFloat(form.width) * parseFloat(form.height),
      batteryVolume: 0.2,
    });
    const flow = res.json?.result?.ventilationFlow;
    calculated = res.status === 200 && typeof flow === "number" && flow > 0;
    if (calculated) calcResult = res.json?.result;
    return [calculated, `got ${res.status}, ventilationFlow ${JSON.stringify(flow)} — ${res.text}`];
  });

  let selected = false;
  let selectedForm: H2VentInputs | null = null;
  let selectedProject: ProjectContext | null = null;
  await leg("RA-543f", async () => {
    if (!calculated) return prerequisite("RA-543e");
    const res = await call("RA-543f", "PATCH", projPath(projectId), { selectedBattery: SELECTED_BATTERY });
    if (res.status !== 200) return [false, `PATCH got ${res.status} — ${res.text}`];
    const project = await ownerGet("RA-543f", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const open = openH2VentForm(project as ProjectContext, COSMIC_DEFAULTS);
    const miss = firstOpenMismatch(open, { numCells: "54", batteryCapacity: "400", batterySource: "selectedBattery" });
    selected = miss === null;
    if (selected) {
      selectedForm = open.form;
      selectedProject = project as ProjectContext;
    }
    return [selected, `first mismatch ${miss}`];
  });

  let written = false;
  await leg("RA-543g", async () => {
    if (!selectedForm || !selectedProject) return prerequisite("RA-543f");
    const inputs: H2VentInputs = {
      ...selectedForm, numCells: "60", dilutionFactor: "1", ventilationType: "Hybrid",
      length: String(CALCULATOR_ROOM.lengthM), width: String(CALCULATOR_ROOM.widthM), height: String(CALCULATOR_ROOM.heightM),
    };
    const patch = buildH2VentPatch({
      h2VentResult: calcResult,
      inputs,
      replaceRoom: selectedProject.roomDimensions,
      currentStage: selectedProject.stage,
    });
    if ("stageStatuses" in patch) return [false, `built patch carries stageStatuses ${JSON.stringify(patch.stageStatuses)}`];
    const stored = restorableH2VentInputs(patch.h2VentResult);
    if (!stored || !sameH2VentInputs(stored, inputs)) {
      return [false, `patch h2VentResult.inputs is not the form: ${JSON.stringify(stored)}`];
    }
    if (!sameRoom(patch.roomDimensions, CALCULATOR_ROOM)) {
      return [false, `patch roomDimensions ${JSON.stringify(patch.roomDimensions)}`];
    }
    const res = await call("RA-543g", "PATCH", projPath(projectId), patch);
    written = res.status === 200;
    return [written, `PATCH got ${res.status} — ${res.text}`];
  });

  let restored = false;
  await leg("RA-543h", async () => {
    if (!written) return prerequisite("RA-543g");
    const project = await ownerGet("RA-543h", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    if (!sameRoom(project.roomDimensions, CALCULATOR_ROOM)) {
      return [false, `stored roomDimensions ${JSON.stringify(project.roomDimensions)}`];
    }
    if (restorableH2VentInputs(project.h2VentResult) === null) {
      return [false, `stored h2VentResult has no restorable inputs: ${JSON.stringify(project.h2VentResult).slice(0, 300)}`];
    }
    const open = openH2VentForm(project as ProjectContext, COSMIC_DEFAULTS);
    const miss = firstOpenMismatch(open, {
      dilutionFactor: "1", ventilationType: "Hybrid", numCells: "54", batteryCapacity: "400", length: "7",
    });
    restored = miss === null;
    return [restored, `first mismatch ${miss}`];
  });

  let studioWins = false;
  await leg("RA-543i", async () => {
    if (!restored) return prerequisite("RA-543h");
    const res = await call("RA-543i", "PATCH", projPath(projectId), { roomDimensions: LATER_STUDIO_ROOM });
    if (res.status !== 200) return [false, `PATCH got ${res.status} — ${res.text}`];
    const project = await ownerGet("RA-543i", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const open = openH2VentForm(project as ProjectContext, COSMIC_DEFAULTS);
    const miss = firstOpenMismatch(open, { length: "10", width: "12", height: "4", dilutionFactor: "1" });
    studioWins = miss === null;
    return [studioWins, `first mismatch ${miss}`];
  });

  return studioWins ? projectId : null;
}

/** Waits until every B1 input equals the expected form value (as numbers); returns the last mismatch. */
async function waitForPrefilledInputs(
  page: import("@playwright/test").Page,
  expected: H2VentInputs,
): Promise<string | null> {
  const deadline = Date.now() + PREFILL_TIMEOUT_MS;
  let miss: string | null = "not polled";
  while (Date.now() < deadline) {
    miss = null;
    for (const [selector, key] of BROWSER_INPUTS) {
      const value = await page.locator(selector).inputValue({ timeout: PREFILL_TIMEOUT_MS });
      if (parseFloat(value) !== parseFloat(expected[key] as string)) {
        miss = `${selector}: expected ${expected[key]}, got ${JSON.stringify(value)}`;
        break;
      }
    }
    if (miss === null) return null;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return miss;
}

/** Waits until `#h2-length` shows `expected` (as a number); returns the last value seen, or null. */
async function waitForLength(page: import("@playwright/test").Page, expected: number): Promise<string | null> {
  const deadline = Date.now() + PREFILL_TIMEOUT_MS;
  let value = "";
  while (Date.now() < deadline) {
    value = await page.locator("#h2-length").inputValue({ timeout: PREFILL_TIMEOUT_MS });
    if (parseFloat(value) === expected) return null;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return JSON.stringify(value);
}

/** RA-543B3: a typed room length is written with the result and its inputs, and survives a reload. */
async function roomWriteLeg(page: import("@playwright/test").Page, projectId: string): Promise<[boolean, string]> {
  // Registered before the edit. advanceStage is a PATCH too, so match the one filing the result.
  const writeReq = page.waitForRequest(
    (r) => r.method() === "PATCH" && new URL(r.url()).pathname === projPath(projectId)
      && (r.postData() ?? "").includes('"h2VentResult"'),
    { timeout: RESULT_TIMEOUT_MS },
  );
  await page.locator("#h2-length").fill(String(TYPED_LENGTH));
  const req = await writeReq;
  const body = JSON.parse(req.postData() ?? "{}") as Json;
  if (body.roomDimensions?.lengthM !== TYPED_LENGTH || body.h2VentResult?.inputs?.length !== String(TYPED_LENGTH)) {
    return [false, `PATCH body roomDimensions ${JSON.stringify(body.roomDimensions)}, inputs.length ${JSON.stringify(body.h2VentResult?.inputs?.length)}`];
  }
  const res = await req.response();
  if (res?.status() !== 200) return [false, `PATCH got ${res?.status() ?? "no response"}`];
  await page.reload();
  const last = await waitForLength(page, TYPED_LENGTH);
  return [last === null, `#h2-length after reload within ${PREFILL_TIMEOUT_MS / 1000} s: ${last}`];
}

/** RA-543B1–B3 on one signed-in page. All fail on their prerequisite when `projectId` is null. */
async function browserLegs(projectId: string | null): Promise<void> {
  if (!projectId) {
    for (const [id] of BROWSER_LEGS) check(id, false, "prerequisite RA-543i failed");
    return;
  }
  const project = await ownerGet("RA-543B1", projectId);
  // RA-543f–i changed the battery, room and inputs, so B1 compares against a fresh GET, not RA-543d's form.
  const expected = project ? openH2VentForm(project as ProjectContext, COSMIC_DEFAULTS).form : null;

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    // Registered before goto so a PATCH during the load cannot be missed.
    const patches: string[] = [];
    page.on("request", (req) => {
      if (req.method() === "PATCH" && new URL(req.url()).pathname.startsWith(projPath(projectId))) {
        patches.push(req.url());
      }
    });
    await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(projectId)}`);

    await leg("RA-543B1", async () => {
      if (!expected) return [false, "owner GET did not return 200 with a project"];
      const dilutionInputs = await page.locator("#h2-dilution").count();
      if (dilutionInputs !== 0) return [false, `#h2-dilution is still rendered (${dilutionInputs} match(es))`];
      const miss = await waitForPrefilledInputs(page, expected);
      if (miss !== null) return [false, `inputs not pre-filled within ${PREFILL_TIMEOUT_MS / 1000} s — ${miss}`];
      await page.getByTestId("h2-prefill-source").waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
      return [true, ""];
    });

    await leg("RA-543B2", async () => {
      await page.getByText(RESULT_TEXT).waitFor({ state: "visible", timeout: RESULT_TIMEOUT_MS });
      await page.waitForTimeout(NO_PATCH_WINDOW_MS);
      return [patches.length === 0, `PATCH requests observed on load: ${patches.join(", ")}`];
    });

    // Runs after B2's no-PATCH window closed; `patches` keeps recording but is not re-asserted.
    await leg("RA-543B3", () => roomWriteLeg(page, projectId));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-543 H2 pre-fill against ${BASE_URL}${BROWSER ? " (H2_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    const projectId = await defaultLegs();
    if (BROWSER) await browserLegs(projectId);
  }
  const total = passed + failures.length;
  console.log(`RA-543: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-543 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
