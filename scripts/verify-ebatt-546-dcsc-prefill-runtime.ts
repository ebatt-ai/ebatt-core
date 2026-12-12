/**
 * EBATT-546 §8.A Runtime Acceptance — the DC system configurator opens with the
 * project's values, on a REAL Workers preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `src/__tests__/project-context/dc-configurator-hydrate.test.ts`
 * runs the real `openDcConfiguratorForm` on hand-built records, and
 * `dcsc-project-prefill.test.tsx` mocks the project provider and `fetch`. Neither
 * sees the project JSON the real requirements/PATCH routes stored in
 * `project_contexts` on workerd come back through GET and pre-fill the form, nor
 * the pre-filled form calculate on the edge. That is the drawings-500 class
 * (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1210-…` runs this in CI):
 *   RA-546a–d create project A, file the #1141 sample requirements plus a D8
 *   margin, check the real open form of the stored project, and calculate it on
 *   the edge (20 270 Wh, 2500/108 A continuous).
 *   RA-546e–g create project B at 110 V with a non-tabulated D8 temperature (17 °C)
 *   and an IEEE 485 margin, check the snapped open form, and calculate it.
 *
 * DCSC_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs the default legs
 * first, then opens the page signed in with Playwright:
 *   RA-546B1 project A's voltage, temperature, margin and three load rows show,
 *            load 2 is the continuous load, and the pre-fill note names all four.
 *   RA-546B2 with no edit the requirement shows (Continuous load current 23.1 A),
 *            Get recommendations is enabled, and no non-GET request reaches the
 *            project from navigation until 5 s after the requirement appears.
 *   RA-546B3 project B opens at 108 V / 15 °C / 20 % and the note says why.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-546<x>` / `FAIL  RA-546<x>`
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
 * request sends an `Origin` header. The requirements are the #1141 seed's
 * SAMPLE_SPEC_REQUIREMENTS (importing it does not run that seed's main). The real
 * `openDcConfiguratorForm`, `defaultFormState` and `buildCalculationInput` build
 * every form and calculate body.
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-546-dcsc-prefill-runtime
 *        DCSC_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-546-dcsc-prefill-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import { openDcConfiguratorForm, type DcConfiguratorOpen } from "../src/lib/project-context/calculator-hydrate";
import { buildCalculationInput, defaultFormState } from "../src/lib/dc-systems/configurator-form";
import type { ProjectContext } from "../src/lib/project-context/types";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.DCSC_BROWSER === "1";

const SOURCE = "spec:ra-546-fixture";
const PAGE_PATH = "/tools/dc-system-configurator";
const CALCULATE_PATH = "/api/v1/dc-systems/calculate";
const PREFILL_TIMEOUT_MS = 15_000;
const NO_WRITE_WINDOW_MS = 5_000;
const POLL_INTERVAL_MS = 250;

/** #1141 steps: 7.9 kW x 1 min + 2.5 kW x 478 min + 13.3 kW x 1 min = 20 270 Wh. */
const EXPECTED_ENERGY_WH = 20_270;
const EXPECTED_CONTINUOUS_A = 2500 / 108;
const ENERGY_TOLERANCE = 1e-6;
const CURRENT_TOLERANCE = 1e-9;

const PROJECT_A_VALUES = { ...SAMPLE_SPEC_REQUIREMENTS, designMarginFactor: 1.15 };
const PROJECT_B_VALUES = {
  systemVoltageV: 110,
  temperatureRangeC: { min: 10, max: 30 },
  sizingTemperatureC: 17,
  loadProfile: SAMPLE_SPEC_REQUIREMENTS.loadProfile,
};
const IEEE_FIXTURE = { designMargin: 1.2 };
const EXPECTED_A_OPEN: DcConfiguratorOpen = {
  patch: {
    nominalBatteryVoltage: 108,
    batteryTemperatureDegreesC: 15,
    designMarginPercent: 15,
    loads: [
      { id: 1, isContinuous: false, powerWatts: 7900, durationMinutes: 1 },
      { id: 2, isContinuous: true, powerWatts: 2500, durationMinutes: 478 },
      { id: 3, isContinuous: false, powerWatts: 13300, durationMinutes: 1 },
    ],
  },
  fields: ["nominalBatteryVoltage", "batteryTemperatureDegreesC", "designMarginPercent", "loads"],
  voltageFrom: null,
  temperatureFrom: null,
  marginFromIeee485: false,
};

/** B1: selector → the value the pre-filled page shows. */
const A_INPUTS: Array<[string, string]> = [
  ["#dc-env-voltage", "108"], ["#dc-env-temperature", "15"], ["#dc-env-margin", "15"],
  ["#dc-load-power-1", "7900"], ["#dc-load-power-2", "2500"], ["#dc-load-power-3", "13300"],
  ["#dc-load-duration-1", "1"], ["#dc-load-duration-2", "478"], ["#dc-load-duration-3", "1"],
];
const B_INPUTS: Array<[string, string]> = [
  ["#dc-env-voltage", "108"], ["#dc-env-temperature", "15"], ["#dc-env-margin", "20"],
];

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-546a", "owner creates project A (201 with an id)"],
  ["RA-546b", "POST requirements with the sample values + designMarginFactor 1.15 returns 200"],
  ["RA-546c", "openDcConfiguratorForm of the GET project: 108 V / 15 °C / 15 % / three rows, load 2 continuous"],
  ["RA-546d", "POST /api/v1/dc-systems/calculate with the pre-filled form: 200, 20 270 Wh, 2500/108 A"],
  ["RA-546e", "owner creates project B (201) and files 110 V / 17 °C basis / the sample load profile (200)"],
  ["RA-546f", "PATCH ieee485Result {designMargin 1.2} returns 200; open form: 108 V from 110, 15 °C from 17, 20 % from IEEE 485"],
  ["RA-546g", "POST /api/v1/dc-systems/calculate with project B's pre-filled form returns 200"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-546B1", "signed-in page pre-fills project A's voltage, temperature, margin and rows and shows the note"],
  ["RA-546B2", "with no edit the requirement shows 23.1 A, Get recommendations is enabled, no project write on open"],
  ["RA-546B3", "project B opens at 108 V / 15 °C / 20 % and the note names 110 V, 17 °C and the IEEE 485 margin"],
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
    { retries: 0, label: `ebatt-546 ${leg}` },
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

async function createProject(label: string, suffix: string): Promise<[string, string]> {
  const res = await call(label, "POST", "/api/v1/projects", { name: `RA-546 ${suffix} ${new Date().toISOString()}` });
  const p = res.json?.result?.project;
  const id = res.status === 201 && typeof p?.id === "string" ? p.id : "";
  return [id, `create got ${res.status} — ${res.text}`];
}

/** POST the calculate route with the default form overlaid by `open.patch` (the page's merged form). */
async function calculateOpen(label: string, open: DcConfiguratorOpen): Promise<{ status: number; json: Json | null; text: string } | null> {
  const input = buildCalculationInput({ ...defaultFormState(), ...open.patch });
  return input === null ? null : call(label, "POST", CALCULATE_PATH, input);
}

/** RA-546a–g. Returns project A and B ids for the browser legs (empty when a leg failed). */
async function defaultLegs(): Promise<{ a: string; b: string }> {
  let a = "";
  await leg("RA-546a", async () => {
    const [id, detail] = await createProject("RA-546a", "A");
    a = id;
    return [a !== "", detail];
  });

  let filedA = false;
  await leg("RA-546b", async () => {
    if (!a) return prerequisite("RA-546a");
    const res = await call("RA-546b", "POST", `${projPath(a)}/requirements`, { values: PROJECT_A_VALUES, source: SOURCE });
    filedA = res.status === 200;
    return [filedA, `got ${res.status} — ${res.text}`];
  });

  let openA: DcConfiguratorOpen | null = null;
  await leg("RA-546c", async () => {
    if (!filedA) return prerequisite("RA-546b");
    const project = await ownerGet("RA-546c", a);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const open = openDcConfiguratorForm(project as ProjectContext);
    const ok = isDeepStrictEqual(open, EXPECTED_A_OPEN);
    if (ok) openA = open;
    return [ok, `open form ${JSON.stringify(open)}`];
  });

  let calculatedA = false;
  await leg("RA-546d", async () => {
    if (!openA) return prerequisite("RA-546c");
    const res = await calculateOpen("RA-546d", openA);
    if (!res) return [false, "buildCalculationInput returned null for the pre-filled form"];
    const energy = res.json?.result?.totalEnergyDemandWh;
    const current = res.json?.result?.continuousLoadCurrentA;
    calculatedA = res.status === 200 && res.json?.success === true
      && typeof energy === "number" && Math.abs(energy - EXPECTED_ENERGY_WH) < ENERGY_TOLERANCE
      && typeof current === "number" && Math.abs(current - EXPECTED_CONTINUOUS_A) < CURRENT_TOLERANCE;
    return [calculatedA, `got ${res.status}, totalEnergyDemandWh ${energy}, continuousLoadCurrentA ${current} — ${res.text}`];
  });

  let b = "";
  await leg("RA-546e", async () => {
    const [id, detail] = await createProject("RA-546e", "B");
    if (!id) return [false, detail];
    const res = await call("RA-546e", "POST", `${projPath(id)}/requirements`, { values: PROJECT_B_VALUES, source: SOURCE });
    if (res.status === 200) b = id;
    return [b !== "", `requirements got ${res.status} — ${res.text}`];
  });

  let openB: DcConfiguratorOpen | null = null;
  await leg("RA-546f", async () => {
    if (!b) return prerequisite("RA-546e");
    const res = await call("RA-546f", "PATCH", projPath(b), { ieee485Result: IEEE_FIXTURE });
    if (res.status !== 200) return [false, `PATCH got ${res.status} — ${res.text}`];
    const project = await ownerGet("RA-546f", b);
    if (!project) return [false, "owner GET did not return 200 with a project"];
    const open = openDcConfiguratorForm(project as ProjectContext);
    const ok = open.patch.nominalBatteryVoltage === 108 && open.voltageFrom === 110
      && open.patch.batteryTemperatureDegreesC === 15 && open.temperatureFrom === 17
      && open.patch.designMarginPercent === 20 && open.marginFromIeee485;
    if (ok) openB = open;
    return [ok, `open form ${JSON.stringify(open)}`];
  });

  let calculatedB = false;
  await leg("RA-546g", async () => {
    if (!openB) return prerequisite("RA-546f");
    const res = await calculateOpen("RA-546g", openB);
    if (!res) return [false, "buildCalculationInput returned null for the pre-filled form"];
    calculatedB = res.status === 200 && res.json?.success === true;
    return [calculatedB, `got ${res.status} — ${res.text}`];
  });

  return { a: calculatedA ? a : "", b: calculatedB ? b : "" };
}

type Page = import("@playwright/test").Page;

/** Waits until every selector shows its expected value (as numbers); returns the last mismatch, or null. */
async function waitForInputs(page: Page, expected: Array<[string, string]>): Promise<string | null> {
  const deadline = Date.now() + PREFILL_TIMEOUT_MS;
  let miss: string | null = "not polled";
  while (Date.now() < deadline) {
    miss = null;
    for (const [selector, value] of expected) {
      const shown = await page.locator(selector).inputValue({ timeout: PREFILL_TIMEOUT_MS });
      if (parseFloat(shown) !== parseFloat(value)) {
        miss = `${selector}: expected ${value}, got ${JSON.stringify(shown)}`;
        break;
      }
    }
    if (miss === null) return null;
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return miss;
}

/** RA-546B1: project A's values show, load 2 is continuous, and the note names all four fields. */
async function prefillLeg(page: Page): Promise<[boolean, string]> {
  const miss = await waitForInputs(page, A_INPUTS);
  if (miss !== null) return [false, `inputs not pre-filled within ${PREFILL_TIMEOUT_MS / 1000} s — ${miss}`];
  if (!(await page.getByLabel("Mark load 2 as the continuous load").isChecked())) {
    return [false, "load 2 is not the continuous load"];
  }
  const note = page.getByTestId("dcsc-prefill-note");
  await note.waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
  const text = await note.innerText();
  const fields = "nominal battery voltage, battery temperature, design margin, load profile";
  return [text.includes(fields), `note text ${JSON.stringify(text)}`];
}

/** RA-546B2: the requirement shows with no edit, and no project write was observed. */
async function requirementLeg(page: Page, writes: string[]): Promise<[boolean, string]> {
  const aside = page.locator("aside");
  await aside.getByText("Optimum battery capacity").waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
  // The row's value is the <dd> right after its <dt> (DcRecommendationCards.tsx Row).
  const current = aside.locator("dt", { hasText: /^Continuous load current$/ }).locator("xpath=following-sibling::dd[1]");
  const shown = (await current.innerText({ timeout: PREFILL_TIMEOUT_MS })).trim();
  if (shown !== "23.1 A") return [false, `Continuous load current reads ${JSON.stringify(shown)}`];
  if (!(await page.getByRole("button", { name: "Get recommendations" }).isEnabled())) {
    return [false, "Get recommendations is disabled"];
  }
  await page.waitForTimeout(NO_WRITE_WINDOW_MS);
  return [writes.length === 0, `project writes observed on open: ${writes.join(", ")}`];
}

/** RA-546B3: project B opens snapped, and the note says so. */
async function snapLeg(page: Page, b: string): Promise<[boolean, string]> {
  await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(b)}`);
  const miss = await waitForInputs(page, B_INPUTS);
  if (miss !== null) return [false, `inputs not pre-filled within ${PREFILL_TIMEOUT_MS / 1000} s — ${miss}`];
  const note = page.getByTestId("dcsc-prefill-note");
  await note.waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
  const text = await note.innerText();
  const missing = ["110 V", "17 °C", "design margin (IEEE 485 result)"].filter((s) => !text.includes(s));
  return [missing.length === 0, `note lacks ${JSON.stringify(missing)}: ${JSON.stringify(text)}`];
}

/** RA-546B1–B3. Each fails on its prerequisite when the default legs did not produce its project. */
async function browserLegs(ids: { a: string; b: string }): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    if (!ids.a) {
      check("RA-546B1", false, "prerequisite RA-546d failed");
      check("RA-546B2", false, "prerequisite RA-546d failed");
    } else {
      const page = await context.newPage();
      // Registered before goto so a write during the load cannot be missed.
      const writes: string[] = [];
      page.on("request", (req) => {
        if (req.method() !== "GET" && new URL(req.url()).pathname.startsWith(projPath(ids.a))) {
          writes.push(`${req.method()} ${req.url()}`);
        }
      });
      await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(ids.a)}`);
      await leg("RA-546B1", () => prefillLeg(page));
      await leg("RA-546B2", () => requirementLeg(page, writes));
    }
    if (!ids.b) check("RA-546B3", false, "prerequisite RA-546g failed");
    else await leg("RA-546B3", async () => snapLeg(await context.newPage(), ids.b));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-546 DC configurator pre-fill against ${BASE_URL}${BROWSER ? " (DCSC_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    const ids = await defaultLegs();
    if (BROWSER) await browserLegs(ids);
  }
  const total = passed + failures.length;
  console.log(`RA-546: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-546 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
