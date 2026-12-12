/**
 * EBATT-786 §8.A Runtime Acceptance — peak power does not add loads that only touch (PRD Z2).
 *
 * A project whose load profile is 1.25 kW for 480 min then 3.75 kW for 60 min used to print
 * `Peak Power: 5.0 kW` under the IEEE 485 chart, because the chart counted a load on the closed
 * interval [startTime, endTime] and summed both loads at minute 480. The chart now samples through
 * src/lib/calculations/shared/load-profile.ts, which uses the engine's half-open rule.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/3380-…` runs this in CI):
 *   RA-786a  owner creates a project (201) and files 125 V / substation plus the two load steps as
 *            user requirements (200).
 *   RA-786b  owner GET returns exactly the two steps; the REAL hydrateIEEE485FromProject gives two
 *            loads that touch at minute 480 and end at 540.
 *   RA-786c  the REAL buildLoadProfile on those loads: sample 480 totals 3.75 kW, the largest total
 *            is 3.75 and prints "3.8", and no sample totals 5.
 *   RA-786d  POST /api/v1/calculate/ieee485 with the hydrated loads → 200, and
 *            result.peakCurrent × 125 / 1000 equals RA-786c's largest total within 0.01 kW (the
 *            engine's peak and the chart's are one figure).
 *
 * PEAKPOWER_BROWSER=1 (Tester-run; CI has no Chromium). Signed in:
 *   RA-786B1 /tools/ieee-485-battery-sizing?projectId=<id>: <main> shows `Peak Power: 3.8 kW`, its
 *            textContent (with the sr-only summary) holds `Peak power 3.8 kW.` and no 5.0 caption.
 *   RA-786B2 the same page with no projectId: the two loads entered by hand print
 *            `Peak Power: 3.8 kW`. Needs only the cookie, not RA-786a.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * RA-786a–d stay green if the hook stops using buildLoadProfile (they import the helper). Only
 * B1/B2 and the unit tests detect that, so Runtime Acceptance needs the browser legs (operator
 * amendment 2).
 *
 * NEVER SELF-SKIPS. A missing E2E_SESSION_COOKIE fails every leg that would run. A leg whose
 * prerequisite failed is recorded FAIL naming it. FAIL details carry HTTP status and scalar
 * fields only, never a response body (EBATT-720 lesson).
 *
 * WRITES. One POST /api/v1/projects and one POST …/requirements as the shared fixture user
 * (`# shared-session-writes: 2`). The project is left in place: CI starts from a fresh D1.
 * Every call uses probeFetch with retries: 0.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-786-peak-power-touching-loads
 *        PEAKPOWER_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-786-peak-power-touching-loads
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { hydrateIEEE485FromProject, type IEEE485Hydration } from "../src/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "../src/lib/project-context/types";
import { buildLoadProfile } from "../src/lib/calculations/shared/load-profile";
import type { LoadStep } from "../src/lib/calculations/shared/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.PEAKPOWER_BROWSER === "1";
const LABEL = "ebatt-786";

const PROJECT_VOLTAGE_V = 125;
const STEPS = [
  { durationMinutes: 480, loadKw: 1.25, label: "Standing load" },
  { durationMinutes: 60, loadKw: 3.75, label: "Breaker close" },
];
const BOUNDARY_MIN = 480;
const CYCLE_END_MIN = 540;
const EXPECTED_PEAK_KW = 3.75;
const EXPECTED_PEAK_TEXT = "3.8";
const EXPECTED_CAPTION = `Peak Power: ${EXPECTED_PEAK_TEXT} kW`;
const EXPECTED_SUMMARY = `Peak power ${EXPECTED_PEAK_TEXT} kW.`;
const SUMMED_PEAK_KW = 5;
const SUMMED_CAPTION = /Peak Power:\s*5\.0 kW/i;
const ANY_CAPTION = /Peak Power:\s*[\d.]+ kW/i;
const PEAK_TOLERANCE_KW = 0.01;
const WATTS_PER_KW = 1000;
const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const CALCULATE_PATH = "/api/v1/calculate/ieee485";
const UI_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;

/** The Cosmic caller's hydration defaults, as the EBATT-554 and EBATT-776 probes use them. */
const DEFAULTS: IEEE485Hydration = {
  batteryType: "vrla", industry: "dataCenter", systemVoltage: "48", temperature: "25", designMargin: "1.15", loads: [],
};

// Untyped wire JSON: legs read optional paths and report scalars.
type Json = Record<string, any>;

const probe = createProbe("EBATT-786");

async function call(leg: string, method: string, path: string, body?: unknown): Promise<{ status: number; json: Json | null }> {
  const res = await probeFetch(
    `${BASE_URL}${path}`,
    {
      method,
      headers: { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${SESSION}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    { retries: 0, label: `${LABEL} ${leg}` },
  );
  try {
    return { status: res.status, json: JSON.parse(res.text) as Json };
  } catch {
    return { status: res.status, json: null };
  }
}

/** RA-786a: the project id, or null when either write failed (the leg records why). */
async function createProject(): Promise<string | null> {
  let id: string | null = null;
  await probe.leg("786a", async (): Promise<LegVerdict> => {
    const created = await call("786a", "POST", "/api/v1/projects", { name: `RA-786 probe ${new Date().toISOString()}` });
    const newId = created.json?.result?.project?.id;
    if (created.status !== 201 || typeof newId !== "string") return `create → ${created.status}, id ${typeof newId}`;
    const filed = await call("786a", "POST", `/api/v1/projects/${newId}/requirements`, {
      values: {
        systemVoltageV: PROJECT_VOLTAGE_V,
        application: "substation",
        loadProfile: { presetId: null, steps: STEPS },
      },
      source: "user",
    });
    if (filed.status !== 200) return `requirements → ${filed.status}`;
    id = newId;
    return null;
  });
  return id;
}

/** RA-786b: the stored project's real hydration, or null. */
async function readAndHydrate(id: string): Promise<IEEE485Hydration | null> {
  let out: IEEE485Hydration | null = null;
  await probe.leg("786b", async (): Promise<LegVerdict> => {
    const res = await call("786b", "GET", `/api/v1/projects/${id}`);
    const project = res.json?.result?.project as ProjectContext | undefined;
    if (res.status !== 200 || !project) return `GET → ${res.status}, project ${typeof project}`;
    const steps = project.loadProfile?.steps ?? [];
    if (steps.length !== STEPS.length) return `loadProfile.steps has ${steps.length} step(s), expected ${STEPS.length}`;
    const hydrated = hydrateIEEE485FromProject(project, DEFAULTS);
    const [first, second] = hydrated.loads;
    if (hydrated.loads.length !== STEPS.length || !first || !second) return `hydrate: ${hydrated.loads.length} load(s)`;
    if (first.endTime !== BOUNDARY_MIN || second.startTime !== BOUNDARY_MIN || second.endTime !== CYCLE_END_MIN) {
      return `hydrate: loads ${first.startTime}-${first.endTime}, ${second.startTime}-${second.endTime}`;
    }
    out = hydrated;
    return null;
  });
  return out;
}

/** RA-786c: the chart's largest total for the hydrated loads, or null. */
function chartPeak(loads: LoadStep[]): number | null {
  const totals = buildLoadProfile(loads).map((point) => point.total);
  const peak = totals.length > 0 ? Math.max(...totals) : Number.NaN;
  const atBoundary = totals[BOUNDARY_MIN];
  const summed = totals.some((total) => Math.abs(total - SUMMED_PEAK_KW) < PEAK_TOLERANCE_KW);
  const ok =
    atBoundary === EXPECTED_PEAK_KW && peak === EXPECTED_PEAK_KW && peak.toFixed(1) === EXPECTED_PEAK_TEXT && !summed;
  probe.check("786c", ok, `samples ${totals.length}, total at ${BOUNDARY_MIN} ${atBoundary}, peak ${peak}, a ${SUMMED_PEAK_KW} kW sample ${summed}`);
  return ok ? peak : null;
}

/** RA-786d: the engine's peak power for the hydrated loads agrees with the chart's. */
async function engineAgrees(loads: LoadStep[], peakKw: number): Promise<void> {
  await probe.leg("786d", async (): Promise<LegVerdict> => {
    const res = await call("786d", "POST", CALCULATE_PATH, {
      loads, batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: PROJECT_VOLTAGE_V,
    });
    const peakCurrent = res.json?.result?.peakCurrent;
    if (res.status !== 200 || typeof peakCurrent !== "number") return `calculate → ${res.status}, peakCurrent ${typeof peakCurrent}`;
    const engineKw = (peakCurrent * PROJECT_VOLTAGE_V) / WATTS_PER_KW;
    return Math.abs(engineKw - peakKw) < PEAK_TOLERANCE_KW ? null : `engine peak ${engineKw} kW (peakCurrent ${peakCurrent}) vs chart ${peakKw} kW`;
  });
}

type Page = import("@playwright/test").Page;

/** Polls <main> until it shows EXPECTED_CAPTION; null on success, else the caption last seen. */
async function waitForCaption(page: Page): Promise<string | null> {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  let seen = "(not rendered)";
  while (Date.now() < deadline) {
    const main = page.locator("main").first();
    if ((await main.count()) > 0) {
      const text = await main.innerText();
      if (text.includes(EXPECTED_CAPTION)) return null;
      seen = text.match(ANY_CAPTION)?.[0] ?? "(no Peak Power caption)";
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return `<main> caption read ${JSON.stringify(seen)}`;
}

/** RA-786B1: the project opened in the calculator prints the half-open peak. */
async function projectPageLeg(page: Page, id: string): Promise<void> {
  await probe.leg("786B1", async (): Promise<LegVerdict> => {
    await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(id)}`);
    const caption = await waitForCaption(page);
    if (caption !== null) return caption;
    const text = (await page.locator("main").first().textContent()) ?? "";
    if (!text.includes(EXPECTED_SUMMARY)) return `<main> textContent lacks ${JSON.stringify(EXPECTED_SUMMARY)}`;
    return SUMMED_CAPTION.test(text) ? "<main> also prints a 5.0 kW caption" : null;
  });
}

/** RA-786B2: the same two loads entered by hand print the half-open peak. */
async function manualEntryLeg(page: Page): Promise<void> {
  await probe.leg("786B2", async (): Promise<LegVerdict> => {
    await page.goto(PAGE_PATH);
    await page.locator('[id^="load-power-"]').first().fill("1.25");
    await page.locator('[id^="load-end-"]').first().fill(String(BOUNDARY_MIN));
    await page.getByRole("button", { name: "+ Add Load" }).click();
    // End before Start: the End input's `min` is the row's Start.
    await page.locator('[id^="load-end-"]').nth(1).fill(String(CYCLE_END_MIN));
    await page.locator('[id^="load-start-"]').nth(1).fill(String(BOUNDARY_MIN));
    await page.locator('[id^="load-power-"]').nth(1).fill("3.75");
    return waitForCaption(page);
  });
}

async function browserLegs(id: string | null): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    if (id === null) probe.fail("786B1", "no project (RA-786a failed)");
    else await projectPageLeg(await context.newPage(), id);
    await manualEntryLeg(await context.newPage());
  } finally {
    await browser.close();
  }
}

function failAll(ids: string[], detail: string): void {
  for (const leg of ids) probe.fail(leg, detail);
}

/** RA-786b–d for a created project. */
async function apiLegs(id: string): Promise<void> {
  const hydrated = await readAndHydrate(id);
  if (!hydrated) {
    failAll(["786c", "786d"], "no hydrated loads (RA-786b failed)");
    return;
  }
  const peak = chartPeak(hydrated.loads);
  if (peak === null) probe.fail("786d", "no chart peak (RA-786c failed)");
  else await engineAgrees(hydrated.loads, peak);
}

async function main(): Promise<void> {
  console.log(`EBATT-786 §8.A peak power of loads that touch against ${BASE_URL}${BROWSER ? " (PEAKPOWER_BROWSER=1)" : ""}`);
  if (SESSION === "") {
    const browserIds = BROWSER ? ["786B1", "786B2"] : [];
    failAll(["786a", "786b", "786c", "786d", ...browserIds], "E2E_SESSION_COOKIE is not set (run scripts/seed-runtime-acceptance-e2e.ts); this probe never skips");
    probe.finish();
    return;
  }
  const id = await createProject();
  if (id === null) failAll(["786b", "786c", "786d"], "no project (RA-786a failed)");
  else await apiLegs(id);
  if (BROWSER) await browserLegs(id);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-786 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
