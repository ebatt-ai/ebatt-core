/**
 * EBATT-555 §8.A Runtime Acceptance — the Studio's ventilation design temperature comes from the
 * project (#1240), on a REAL Workers preview with local D1, not a vitest mock.
 *
 * WHY. The unit suite (`safety-ventilation-panel.test.tsx`) hands the panel literal props. It
 * cannot show that the STORED wire shape (requirements write + strict PATCH + D1 round-trip)
 * still yields the site max, or that the restorable `h2VentResult.inputs` survive it, or that the
 * engine on the edge designs at the value the panel sends. Green under mocks, broken at the edge
 * is the drawings-500 class (`.claude/rules/quality-gates.md`).
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1300-…` runs this in CI):
 *   RA-555a  the owner creates projects A and B (201 with ids).
 *   RA-555b  A: requirements {15–30 °C} → 200, PATCH h2VentResult with inputs (ambient 35) → 200;
 *            GET A → ventilationTemperatureFromProject = { 30, siteMax } (site max over ambient).
 *   RA-555c  B: PATCH the same h2VentResult only → GET B → { 35, h2Ambient }.
 *   RA-555d  POST /api/v1/ventilation/design at RA-555b's 30 °C → 200, actualTemperatureCelsius 30;
 *            the same body at 25 °C gives a strictly lower correctedVentilationFlow. Never 5xx.
 *
 * VENTTEMP_BROWSER=1 (Tester-run; the CI job has no Chromium; PW_CHANNEL=chrome allowed) seeds A
 * with the EBATT-549 Studio fixture and drives /design-studio — RA-555B1–B3.
 *
 * Legs print `PASS  RA-555<x>` / `FAIL  RA-555<x>` (TWO spaces: `scripts/ra-floor-guard.sh`
 * counts them; no floor edit). NEVER SELF-SKIPS: a missing `E2E_SESSION_COOKIE` fails every leg.
 * Own projects only, never `E2E_PROJECT_ID`. Every call is `probeFetch` with `retries: 0`
 * (3 PATCH + 1 requirements write + 2 design calls; limits 30/min and 20/min).
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-555-ventilation-temperature-runtime
 */
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import { ventilationTemperatureFromProject } from "../src/app/room-layout-3d/ventilation-temperature";
import {
  buildStudioSelection,
  type StudioSelectionSource,
} from "../src/app/room-layout-3d/studio-selection";

export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.VENTTEMP_BROWSER === "1";
const HTTP_CREATED = 201;
const HTTP_OK = 200;
const HTTP_REDIRECT = 300;
const HTTP_SERVER_ERROR = 500;
const SITE_MAX_C = 30;
const SAVED_AMBIENT_C = 35;
const DEFAULT_C = 25;
const TYPED_C = 22;
const LOAD_TIMEOUT_MS = 30_000;

// Untyped wire JSON: legs probe optional paths and print what they find.
type Json = Record<string, any>;
type Outcome = [boolean, string];
type Page = import("@playwright/test").Page;

/** All 16 text keys + useStackEffect, so `restorableH2VentInputs` restores it (as the unit test). */
const H2_INPUTS = {
  batteryType: "vrla", chargingMethod: "float", numCells: "54", batteryCapacity: "200",
  dilutionFactor: "4", length: "10", width: "8", height: "3", ventilationType: "natural",
  fanFlowMargin: "20", fansInParallel: "1", fanRedundancy: "N", heightDifference: "2",
  deltaT: "5", ambientTemp: String(SAVED_AMBIENT_C), altitude: "0", useStackEffect: false,
};
const H2_VENT_RESULT = { hydrogenProduction: 0.5, ventilationFlow: 120, airChangesPerHour: 2, inputs: H2_INPUTS };

/** #1141 J5 + the e2e/design-studio/05-studio room, ports and placements (as EBATT-549's seed). */
const J5_SOURCE: StudioSelectionSource = {
  designMode: "cabinet", cabinetMode: "library", cabinetId: "cab-telecom-xl", clearancePreset: "data_centre",
  includeCharger: false, rackFrameId: "", seismicRequirement: "", customCabinetWidth: "800",
  customCabinetDepth: "600", customCabinetHeight: "2000", customWallThickness: "3", customCompartments: "4",
};
const J5_CLEARANCES = { rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, between_cabinets: 10 };
const STUDIO_SEED = {
  roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
  ventPorts: [
    { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
    { id: "port-2", wall: "north", offset: 4.5, type: "outlet", heightM: 2.7 },
  ],
  cabinetPlacements: [
    { x: 1.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  ],
  studioSelection: buildStudioSelection(J5_SOURCE, J5_CLEARANCES),
};

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-555a", "owner creates projects A and B (201 with ids)"],
  ["RA-555b", "A: stored 15–30 °C range + saved H₂ ambient 35 → helper gives 30 °C, siteMax"],
  ["RA-555c", "B: stored saved H₂ form only → helper gives 35 °C, h2Ambient (inputs survive D1)"],
  ["RA-555d", "ventilation design at the hydrated 30 °C → 200, actual 30 °C, corrected flow above the 25 °C run"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-555B1", "Studio Safety panel opens at 30 with 'From the project: site maximum temperature.'"],
  ["RA-555B2", "Run ventilation design POSTs temperatureCelsius 30, 2xx, 'Required airflow' renders"],
  ["RA-555B3", "typing 22 removes the hint and the next run POSTs temperatureCelsius 22"],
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

async function call(leg: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json | null; text: string }> {
  const headers = { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` };
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { retries: 0, label: `ebatt-555 ${leg}` },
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

/** Runs one leg; a thrown error becomes that leg's FAIL, later legs still run. */
async function leg(id: string, fn: () => Promise<Outcome>): Promise<void> {
  try {
    const [ok, detail] = await fn();
    check(id, ok, detail);
  } catch (error) {
    check(id, false, `threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

const projPath = (id: string): string => `/api/v1/projects/${id}`;
const prerequisite = (id: string): Outcome => [false, `prerequisite ${id} failed`];

async function createProject(label: string): Promise<string> {
  const res = await call("RA-555a", "POST", "/api/v1/projects", { name: `RA-555 ${label} ${new Date().toISOString()}` });
  const p = res.json?.result?.project;
  if (res.status !== HTTP_CREATED || typeof p?.id !== "string") throw new Error(`create ${label} got ${res.status} — ${res.text}`);
  return p.id;
}

/** PATCHes the saved H₂ result, then GETs the project and applies the panel's helper to it. */
async function storedTemperature(leg: string, id: string, expected: object): Promise<Outcome> {
  const patch = await call(leg, "PATCH", projPath(id), { h2VentResult: H2_VENT_RESULT });
  if (patch.status !== HTTP_OK) return [false, `PATCH h2VentResult got ${patch.status} — ${patch.text}`];
  const res = await call(leg, "GET", projPath(id));
  const p = (res.json?.result?.project ?? {}) as Json;
  const got = ventilationTemperatureFromProject(p.temperatureRangeC, p.h2VentResult);
  return [JSON.stringify(got) === JSON.stringify(expected),
    `helper ${JSON.stringify(got)}, expected ${JSON.stringify(expected)}; GET ${res.status} range ${JSON.stringify(p.temperatureRangeC)} inputs ${JSON.stringify(p.h2VentResult?.inputs)}`];
}

async function design(temperatureCelsius: number): Promise<{ status: number; json: Json | null; text: string }> {
  return call("RA-555d", "POST", "/api/v1/ventilation/design", {
    hydrogenProductionRate: H2_VENT_RESULT.hydrogenProduction, ventilationFlow: H2_VENT_RESULT.ventilationFlow,
    roomHeight: 3, temperatureCelsius, altitudeMeters: 0,
  });
}

/** RA-555a–d. Returns project A (empty when RA-555a failed) for the browser legs. */
async function defaultLegs(): Promise<string> {
  let a = "";
  let b = "";
  await leg("RA-555a", async () => {
    a = await createProject("A");
    b = await createProject("B");
    return [true, ""];
  });
  let siteMax: number | null = null;
  await leg("RA-555b", async () => {
    if (!a) return prerequisite("RA-555a");
    const reqs = await call("RA-555b", "POST", `${projPath(a)}/requirements`, {
      values: { temperatureRangeC: SAMPLE_SPEC_REQUIREMENTS.temperatureRangeC }, source: "user",
    });
    if (reqs.status !== HTTP_OK) return [false, `POST requirements got ${reqs.status} — ${reqs.text}`];
    const outcome = await storedTemperature("RA-555b", a, { temperatureC: SITE_MAX_C, source: "siteMax" });
    if (outcome[0]) siteMax = SITE_MAX_C;
    return outcome;
  });
  await leg("RA-555c", async () => (b
    ? storedTemperature("RA-555c", b, { temperatureC: SAVED_AMBIENT_C, source: "h2Ambient" })
    : prerequisite("RA-555a")));
  await leg("RA-555d", async () => {
    if (siteMax === null) return prerequisite("RA-555b");
    const hot = await design(siteMax);
    const base = await design(DEFAULT_C);
    const hotFlow = hot.json?.result?.correctedVentilationFlow;
    const baseFlow = base.json?.result?.correctedVentilationFlow;
    const ok = hot.status === HTTP_OK && base.status === HTTP_OK && hot.json?.success === true
      && hot.json?.result?.environmentalCorrections?.actualTemperatureCelsius === siteMax
      && typeof hotFlow === "number" && typeof baseFlow === "number" && baseFlow < hotFlow;
    const noServerError = hot.status < HTTP_SERVER_ERROR && base.status < HTTP_SERVER_ERROR;
    return [ok && noServerError, `30 °C → ${hot.status} flow ${hotFlow} actual ${hot.json?.result?.environmentalCorrections?.actualTemperatureCelsius}; 25 °C → ${base.status} flow ${baseFlow} — ${hot.text}`];
  });
  return a;
}

/** Clicks Run ventilation design; returns the request's temperatureCelsius and the response status. */
async function runDesign(page: Page): Promise<{ temperature: unknown; status: number }> {
  const req = page.waitForRequest((r) => r.url().endsWith("/api/v1/ventilation/design") && r.method() === "POST", { timeout: LOAD_TIMEOUT_MS });
  await page.getByRole("button", { name: /run ventilation design/i }).click();
  const request = await req;
  const response = await request.response();
  return { temperature: (JSON.parse(request.postData() ?? "{}") as Json).temperatureCelsius, status: response?.status() ?? 0 };
}

/** Opens Safety; if the panel is not mounted (no scene yet), generates the layout first. */
async function openSafety(page: Page, a: string): Promise<void> {
  const loaded = page.waitForResponse((r) => new URL(r.url()).pathname === projPath(a) && r.request().method() === "GET" && r.ok(), { timeout: LOAD_TIMEOUT_MS });
  await page.goto(`/design-studio?projectId=${encodeURIComponent(a)}`);
  await loaded;
  const field = page.getByLabel("Temperature (°C)");
  await page.getByRole("button", { name: "Safety", exact: true }).click();
  if (await field.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS }).then(() => true, () => false)) return;
  await page.getByRole("button", { name: "Design", exact: true }).click();
  await page.getByRole("button", { name: "Generate Layout" }).click();
  await page.getByRole("button", { name: "Safety", exact: true }).click();
  await field.waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS });
}

async function browserLegs(a: string): Promise<void> {
  const failAll = (detail: string): void => { for (const [id] of BROWSER_LEGS) check(id, false, detail); };
  if (!a) return failAll("prerequisite RA-555a failed");
  const seeded = await call("seed", "PATCH", projPath(a), STUDIO_SEED);
  if (seeded.status !== HTTP_OK) return failAll(`seed: PATCH Studio fixture got ${seeded.status} — ${seeded.text}`);
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error) {
    return failAll(`Chromium unavailable: @playwright/test did not load — ${String(error)}`);
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {})
    .catch((error: unknown) => {
      failAll(`Chromium unavailable: ${error instanceof Error ? error.message.split("\n")[0] : String(error)}`);
      return null;
    });
  if (!browser) return;
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    const field = page.getByLabel("Temperature (°C)");
    const hint = page.getByTestId("vent-temperature-source");
    await leg("RA-555B1", async () => {
      await openSafety(page, a);
      const value = await field.inputValue();
      const text = (await hint.count()) ? await hint.innerText() : "(no hint)";
      return [value === String(SITE_MAX_C) && text === "From the project: site maximum temperature.", `field ${value}, hint "${text}"`];
    });
    await leg("RA-555B2", async () => {
      const run = await runDesign(page);
      const shown = await page.getByText("Required airflow").first().waitFor({ state: "visible", timeout: LOAD_TIMEOUT_MS }).then(() => true, () => false);
      return [run.temperature === SITE_MAX_C && run.status >= HTTP_OK && run.status < HTTP_REDIRECT && shown,
        `temperatureCelsius ${JSON.stringify(run.temperature)}, status ${run.status}, 'Required airflow' visible ${shown}`];
    });
    await leg("RA-555B3", async () => {
      await field.fill(String(TYPED_C));
      const hints = await hint.count();
      const run = await runDesign(page);
      return [hints === 0 && run.temperature === TYPED_C, `hint count ${hints}, temperatureCelsius ${JSON.stringify(run.temperature)}`];
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-555 ventilation design temperature against ${BASE_URL}${BROWSER ? " (VENTTEMP_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    const a = await defaultLegs();
    if (BROWSER) await browserLegs(a);
  }
  const total = passed + failures.length;
  console.log(`RA-555: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-555 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
