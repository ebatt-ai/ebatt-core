/**
 * EBATT-554 §8.A Runtime Acceptance — the IEEE 485 load profile on a REAL
 * Workers preview with local D1, not a vitest mock: the rows a result came from
 * are filed with it and hydrate back to the same result (#1235 a); a project's
 * backup time sets the default duration when it holds no steps (#1235 b); a
 * spec's continuous load is saved with provenance (#1235 c).
 *
 * WHY THIS PROBE EXISTS. `ieee485-load-profile.test.ts` and
 * `calculator-hydrate.test.ts` run the real mapping and patch on hand-built
 * records, and `ieee485-save-chip.test.tsx` stubs `calculator-hydrate` outright.
 * None of them sees the filed `loadProfile` JSON round-trip through
 * `project_contexts` on workerd and recalculate on the edge to the same Ah. That
 * is the drawings-500 class (`.claude/rules/quality-gates.md`): green under
 * mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1290-…` runs this in CI):
 *   RA-554a–f create project A (108 V, no steps, no backup), calculate overlapping
 *   rows on the edge, file the real `buildIEEE485Patch` body, and recalculate the
 *   hydrated rows to the same Ah.
 *   RA-554g–j create project B (108 V, backup 480 min, no steps), check the real
 *   IEEE and DC open forms, then file the real extraction body and its provenance.
 *
 * LOADPROF_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs the default
 * legs first, then opens the pages signed in with Playwright:
 *   RA-554B1 project C (108 V only): Load 1 End 480 → Calculate → the PATCH carries
 *            loadProfile; after a reload Load 1 End reads 480 and GET holds the step.
 *   RA-554B2 project D (108 V, backup 480): IEEE Load 1 End reads 480; DC Duration
 *            reads 480 and the pre-fill note names "load duration (backup time)".
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-554<x>` / `FAIL  RA-554<x>`
 * with exactly TWO spaces, because `scripts/ra-floor-guard.sh` counts
 * `PASS  RA-`. Adding legs only raises the floor, so no `.github/ra-floor.json`
 * edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an
 * absent requirement: every leg is printed as FAIL and the probe exits 1. A leg
 * whose prerequisite failed prints FAIL naming that prerequisite.
 *
 * ISOLATION. The probe creates its OWN projects and never writes to the shared
 * `E2E_PROJECT_ID`. It does not delete them: CI starts from a fresh D1.
 *
 * FIXTURE. The session comes from `scripts/seed-runtime-acceptance-e2e.ts` (leg
 * 0300) as a RAW token; this probe builds `ebatt_session=<value>` itself. No
 * request sends an `Origin` header. The real `buildIEEE485Patch`,
 * `hydrateIEEE485FromProject`, `openDcConfiguratorForm` and
 * `buildRequirementsFromExtraction` build every body and form.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-554-load-profile-runtime
 *        LOADPROF_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-554-load-profile-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  buildIEEE485Patch,
  hydrateIEEE485FromProject,
  openDcConfiguratorForm,
  type IEEE485Hydration,
} from "../src/lib/project-context/calculator-hydrate";
import { buildRequirementsFromExtraction } from "../src/lib/project-documents/extraction-to-requirements";
import type { LoadStep as ProjectStep, ProjectContext } from "../src/lib/project-context/types";
import type { LoadStep } from "../generated/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.LOADPROF_BROWSER === "1";

const VOLTAGE = 108;
const BACKUP_MINUTES = 480;
const UPLOAD_ID = "ra-554-upload";
const IEEE_PAGE = "/tools/ieee-485-battery-sizing";
const DC_PAGE = "/tools/dc-system-configurator";
const CALCULATE_PATH = "/api/v1/calculate/ieee485";
const UI_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;
/** 2.5 + 13.3 is float-summed by the mapper, so 15.8 is compared within this. */
const KW_TOLERANCE = 1e-9;
/** RA-554f: the hydrated rows must reproduce RA-554c's Ah within this (SPEC §8.A). */
const AH_TOLERANCE = 0.001;

/** A full calculator row as the hook holds it (DC, so current = kW·1000/V). */
function row(id: number, power: number, startTime: number, endTime: number, description: string): LoadStep {
  return {
    id, type: "dc", power, current: (power * 1000) / VOLTAGE, startTime, endTime,
    duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 1, description,
  };
}

/** SPEC §3 step 2: a standing load with a 1-min breaker close inside its last minute. */
const ROWS: LoadStep[] = [row(1, 2.5, 0, 480, "Standing load"), row(2, 13.3, 479, 480, "Breaker close")];
const EXPECTED_STEPS: ProjectStep[] = [
  { durationMinutes: 479, loadKw: 2.5, label: "Standing load" },
  { durationMinutes: 1, loadKw: 15.8, label: "Standing load + Breaker close" },
];
const EXTRACTION_STEP: ProjectStep = { durationMinutes: 480, loadKw: 2.5002, label: "Total continuous load" };

/** The Cosmic caller's hydration defaults (CosmicIEEE485SizingCalculator.tsx), as RA-540 uses them. */
const DEFAULTS: IEEE485Hydration = {
  batteryType: "vrla", industry: "dataCenter", systemVoltage: "48", temperature: "25", designMargin: "1.15", loads: [],
};

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-554a", "owner creates project A (201 with an id)"],
  ["RA-554b", "POST requirements 108 V / VRLA / 15–30 °C (no steps, no backup) returns 200"],
  ["RA-554c", "POST /api/v1/calculate/ieee485 with the overlapping rows returns 200, requiredCellCapacity > 0"],
  ["RA-554d", "the real buildIEEE485Patch files [479 × 2.5, 1 × 15.8] steps; PATCH returns 200"],
  ["RA-554e", "GET A: loadProfile.steps equals the built steps and the stored result is RA-554c's"],
  ["RA-554f", "hydrate of A ends its rows at 480 with savedResult; recalculating them reproduces RA-554c's Ah"],
  ["RA-554g", "owner creates project B (201) and files 108 V / backup 480 min (200)"],
  ["RA-554h", "GET B: IEEE defaultLoadMinutes 480; DC open form has one blank continuous row of 480 min"],
  ["RA-554i", "the real buildRequirementsFromExtraction files 480 × 2.5002 kW; POST to B saves loadProfile"],
  ["RA-554j", "GET B: loadProfile.steps equals that step with source spec:ra-554-upload"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-554B1", "Load 1 End 480 → Calculate PATCHes loadProfile; after a reload Load 1 End reads 480"],
  ["RA-554B2", "backup 480, no steps: IEEE Load 1 End reads 480; DC Duration 480 with the backup-time note"],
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
    { retries: 0, label: `ebatt-554 ${leg}` },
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
const prerequisite = (id: string): [boolean, string] => [false, `prerequisite ${id} failed`];

async function ownerGet(label: string, id: string): Promise<Json | null> {
  const res = await call(label, "GET", projPath(id));
  return res.status === 200 ? (res.json?.result?.project ?? null) : null;
}

/** Creates a project and files `values` as user requirements; the id, or an error string. */
async function createWithRequirements(label: string, values: Record<string, unknown>): Promise<{ id: string } | { error: string }> {
  const created = await call(label, "POST", "/api/v1/projects", { name: `${label} probe ${new Date().toISOString()}` });
  const id = created.json?.result?.project?.id;
  if (created.status !== 201 || typeof id !== "string") return { error: `create got ${created.status} — ${created.text}` };
  const filed = await call(label, "POST", `${projPath(id)}/requirements`, { values, source: "user" });
  if (filed.status !== 200) return { error: `requirements got ${filed.status} — ${filed.text}` };
  return { id };
}

/** The calculate body RA-540d sends, for `loads` (agingFactor/EODV are optional in ieee485InputSchema). */
async function calculate(label: string, loads: readonly LoadStep[]): Promise<{ status: number; ah: number | null; result: Json | null; text: string }> {
  const res = await call(label, "POST", CALCULATE_PATH, {
    loads, batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: VOLTAGE,
  });
  const r = res.json?.result ?? null;
  const ah = typeof r?.requiredCellCapacity === "number" ? r.requiredCellCapacity : null;
  return { status: res.status, ah, result: r, text: res.text };
}

/** First built step that differs from EXPECTED_STEPS (kW within KW_TOLERANCE), or null. */
function stepsMismatch(steps: readonly ProjectStep[] | undefined): string | null {
  if (!steps || steps.length !== EXPECTED_STEPS.length) return `steps ${JSON.stringify(steps)}`;
  for (const [i, want] of EXPECTED_STEPS.entries()) {
    const got = steps[i];
    if (got.durationMinutes !== want.durationMinutes || got.label !== want.label
      || Math.abs(got.loadKw - want.loadKw) > KW_TOLERANCE) {
      return `step ${i}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`;
    }
  }
  return null;
}

/** RA-554a–f: file the rows with the result and recalculate them from the project. */
async function profileLegs(): Promise<void> {
  let projectId = "";
  await leg("RA-554a", async () => {
    const res = await call("RA-554a", "POST", "/api/v1/projects", { name: `RA-554 probe A ${new Date().toISOString()}` });
    projectId = typeof res.json?.result?.project?.id === "string" ? res.json.result.project.id : "";
    return [res.status === 201 && projectId !== "", `got ${res.status} — ${res.text}`];
  });

  let filed = false;
  await leg("RA-554b", async () => {
    if (!projectId) return prerequisite("RA-554a");
    const res = await call("RA-554b", "POST", `${projPath(projectId)}/requirements`, {
      values: { systemVoltageV: VOLTAGE, chemistryPreference: "VRLA", temperatureRangeC: { min: 15, max: 30 } },
      source: "user",
    });
    filed = res.status === 200;
    return [filed, `got ${res.status} — ${res.text}`];
  });

  let calc: Json | null = null;
  let ah = 0;
  await leg("RA-554c", async () => {
    if (!filed) return prerequisite("RA-554b");
    const res = await calculate("RA-554c", ROWS);
    const ok = res.status === 200 && res.ah !== null && res.ah > 0;
    if (ok) [calc, ah] = [res.result, res.ah as number];
    return [ok, `got ${res.status}, requiredCellCapacity ${JSON.stringify(res.ah)} — ${res.text}`];
  });

  const steps = await fileLegs(projectId, calc, ah);
  await recalculateLeg(projectId, steps, ah);
}

/** RA-554d–e: the real patch carries the period steps, and D1 returns them with the result. */
async function fileLegs(projectId: string, calc: Json | null, ah: number): Promise<ProjectStep[] | null> {
  let built: ProjectStep[] | null = null;
  await leg("RA-554d", async () => {
    if (!calc) return prerequisite("RA-554c");
    const project = await ownerGet("RA-554d", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const patch = buildIEEE485Patch({
      batteryType: "vrla", industry: "dataCenter", systemVoltage: String(VOLTAGE), ieee485Result: calc,
      currentStage: project.stage, currentApplication: project.application, loads: ROWS,
    });
    const miss = stepsMismatch(patch.loadProfile?.steps);
    if (miss !== null) return [false, `built loadProfile: ${miss}`];
    const res = await call("RA-554d", "PATCH", projPath(projectId), patch);
    if (res.status === 200) built = patch.loadProfile?.steps ?? null;
    return [res.status === 200, `got ${res.status} — ${res.text}`];
  });

  let stored: ProjectStep[] | null = null;
  await leg("RA-554e", async () => {
    if (!built) return prerequisite("RA-554d");
    const project = await ownerGet("RA-554e", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const steps = project.loadProfile?.steps;
    const storedAh = project.ieee485Result?.requiredCellCapacity;
    const ok = Array.isArray(steps) && steps.length > 0 && isDeepStrictEqual(steps, built) && storedAh === ah;
    if (ok) stored = steps;
    return [ok, `stored steps ${JSON.stringify(steps)} vs built ${JSON.stringify(built)}, `
      + `stored requiredCellCapacity ${JSON.stringify(storedAh)} vs ${ah}`];
  });
  return stored;
}

/** RA-554f: the rows hydrated from A end at 480 beside the restored result and recalculate to its Ah. */
async function recalculateLeg(projectId: string, stored: ProjectStep[] | null, ah: number): Promise<void> {
  await leg("RA-554f", async () => {
    if (!stored) return prerequisite("RA-554e");
    const project = await ownerGet("RA-554f", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const hydrated = hydrateIEEE485FromProject(project as ProjectContext, DEFAULTS);
    const end = hydrated.loads.at(-1)?.endTime;
    if (end !== BACKUP_MINUTES || !hydrated.savedResult) {
      return [false, `hydrated rows end at ${JSON.stringify(end)}, savedResult ${hydrated.savedResult ? "present" : "absent"}`];
    }
    const res = await calculate("RA-554f", hydrated.loads);
    const ok = res.status === 200 && res.ah !== null && Math.abs(res.ah - ah) <= AH_TOLERANCE;
    return [ok, `got ${res.status}, requiredCellCapacity ${JSON.stringify(res.ah)} vs ${ah}; `
      + `rows ${JSON.stringify(hydrated.loads)}; periods ${JSON.stringify(res.result?.periods)} — ${res.text}`];
  });
}

/** RA-554g–h: a project with a backup time and no steps opens both calculators at that duration. */
async function backupLegs(): Promise<string> {
  let projectId = "";
  await leg("RA-554g", async () => {
    const res = await createWithRequirements("RA-554g", { systemVoltageV: VOLTAGE, backupTimeMinutes: BACKUP_MINUTES });
    if ("error" in res) return [false, res.error];
    projectId = res.id;
    return [true, ""];
  });

  let opened = false;
  await leg("RA-554h", async () => {
    if (!projectId) return prerequisite("RA-554g");
    const project = await ownerGet("RA-554h", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const ieee = hydrateIEEE485FromProject(project as ProjectContext, DEFAULTS);
    const dc = openDcConfiguratorForm(project as ProjectContext);
    const want = [{ id: 1, isContinuous: true, powerWatts: "", durationMinutes: BACKUP_MINUTES }];
    opened = ieee.defaultLoadMinutes === BACKUP_MINUTES && isDeepStrictEqual(dc.patch.loads, want)
      && dc.fields.includes("loadDuration");
    return [opened, `defaultLoadMinutes ${JSON.stringify(ieee.defaultLoadMinutes)}, `
      + `DC loads ${JSON.stringify(dc.patch.loads)}, fields ${JSON.stringify(dc.fields)}`];
  });
  return opened ? projectId : "";
}

/** RA-554i–j: the extraction's continuous load is filed on B with its spec provenance. */
async function extractionLegs(projectId: string): Promise<void> {
  let saved = false;
  await leg("RA-554i", async () => {
    if (!projectId) return prerequisite("RA-554h");
    const { body } = buildRequirementsFromExtraction({
      params: { systemVoltage: VOLTAGE, backupDuration: BACKUP_MINUTES / 60, totalContinuousLoad: 23.15 },
      uploadId: UPLOAD_ID,
    });
    const profile = body?.values.loadProfile;
    if (!body || !isDeepStrictEqual(profile, { presetId: null, steps: [EXTRACTION_STEP] })) {
      return [false, `built loadProfile ${JSON.stringify(profile)}`];
    }
    const res = await call("RA-554i", "POST", `${projPath(projectId)}/requirements`, body);
    const fields = res.json?.result?.saved;
    saved = res.status === 200 && Array.isArray(fields) && fields.includes("loadProfile");
    return [saved, `got ${res.status}, saved ${JSON.stringify(fields)} — ${res.text}`];
  });

  await leg("RA-554j", async () => {
    if (!saved) return prerequisite("RA-554i");
    const project = await ownerGet("RA-554j", projectId);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const steps = project.loadProfile?.steps;
    const source = project.requirementsProvenance?.loadProfile?.source;
    const ok = isDeepStrictEqual(steps, [EXTRACTION_STEP]) && source === `spec:${UPLOAD_ID}`;
    return [ok, `steps ${JSON.stringify(steps)}, provenance source ${JSON.stringify(source)}`];
  });
}

type Page = import("@playwright/test").Page;

/** Waits until `selector` shows `value` (as a number); the last value seen on a timeout, or null. */
async function waitForValue(page: Page, selector: string, value: number): Promise<string | null> {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  let shown = "not polled";
  while (Date.now() < deadline) {
    shown = await page.locator(selector).inputValue({ timeout: UI_TIMEOUT_MS });
    if (parseFloat(shown) === value) return null;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return `${selector} reads ${JSON.stringify(shown)}, expected ${value}`;
}

/** RA-554B1: the plan's acceptance — End 480, Calculate, reload, End still reads 480. */
async function calculateReloadLeg(page: Page, projectId: string): Promise<[boolean, string]> {
  await page.goto(`${IEEE_PAGE}?projectId=${encodeURIComponent(projectId)}`);
  const end = page.locator("#load-end-1");
  await end.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  await end.fill(String(BACKUP_MINUTES));
  // Registered before the click; waiting on the response means the PATCH landed before the reload reads it back.
  const patched = page.waitForResponse((res) => res.request().method() === "PATCH"
    && new URL(res.url()).pathname === projPath(projectId)
    && (res.request().postData() ?? "").includes("loadProfile"), { timeout: UI_TIMEOUT_MS });
  await page.getByRole("button", { name: "Calculate Battery Capacity" }).click();
  const response = await patched;
  if (response.status() !== 200) return [false, `PATCH with loadProfile got ${response.status()}`];
  await page.reload();
  const miss = await waitForValue(page, "#load-end-1", BACKUP_MINUTES);
  if (miss !== null) return [false, `after reload: ${miss}`];
  const project = await ownerGet("RA-554B1", projectId);
  const first = project?.loadProfile?.steps?.[0]?.durationMinutes;
  const ok = first === BACKUP_MINUTES && project?.ieee485Result != null;
  return [ok, `GET steps[0].durationMinutes ${JSON.stringify(first)}, ieee485Result `
    + `${project?.ieee485Result != null ? "present" : "absent"}`];
}

/** RA-554B2: the backup time opens IEEE Load 1 and the DC continuous row at 480 min. */
async function backupDefaultLeg(page: Page, projectId: string): Promise<[boolean, string]> {
  await page.goto(`${IEEE_PAGE}?projectId=${encodeURIComponent(projectId)}`);
  const ieeeMiss = await waitForValue(page, "#load-end-1", BACKUP_MINUTES);
  if (ieeeMiss !== null) return [false, `IEEE: ${ieeeMiss}`];
  await page.goto(`${DC_PAGE}?projectId=${encodeURIComponent(projectId)}`);
  const dcMiss = await waitForValue(page, "#dc-load-duration-1", BACKUP_MINUTES);
  if (dcMiss !== null) return [false, `DC: ${dcMiss}`];
  const note = page.getByTestId("dcsc-prefill-note");
  await note.waitFor({ state: "visible", timeout: UI_TIMEOUT_MS });
  const text = await note.innerText();
  return [text.includes("load duration (backup time)"), `note text ${JSON.stringify(text)}`];
}

/** RA-554B1–B2. Each creates its own project; a failed create is that leg's FAIL. */
async function browserLegs(): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    await leg("RA-554B1", async () => {
      const c = await createWithRequirements("RA-554B1", { systemVoltageV: VOLTAGE });
      if ("error" in c) return [false, `project C: ${c.error}`];
      return calculateReloadLeg(await context.newPage(), c.id);
    });
    await leg("RA-554B2", async () => {
      const d = await createWithRequirements("RA-554B2", { systemVoltageV: VOLTAGE, backupTimeMinutes: BACKUP_MINUTES });
      if ("error" in d) return [false, `project D: ${d.error}`];
      return backupDefaultLeg(await context.newPage(), d.id);
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-554 load profile against ${BASE_URL}${BROWSER ? " (LOADPROF_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    await profileLegs();
    await extractionLegs(await backupLegs());
    if (BROWSER) await browserLegs();
  }
  const total = passed + failures.length;
  console.log(`RA-554: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-554 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
