/**
 * EBATT-776 §8.A Runtime Acceptance — the load's current follows the project's voltage (PRD Z1).
 *
 * A 125 V substation project with no saved load steps used to open the IEEE 485 form with the
 * seeded row's 48 V current (`Current: 208.3 A`) beside `≈ 80.00 A @ 125 V`, because project
 * hydration called the hook's bare voltage setter. The hook now returns a setter that recomputes
 * every load's current (src/hooks/useIEEE485CalculatorState.ts, src/lib/calculations/shared/
 * load-current.ts).
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/3370-…` runs this in CI):
 *   RA-776a  owner creates a project (201) and files 125 V / substation as user requirements (200).
 *   RA-776b  owner GET returns systemVoltageV 125 and no load steps; the REAL
 *            hydrateIEEE485FromProject gives voltage "125", industry switchgear, no rows and no
 *            savedResult (the "no saved loads" branch the defect lives on).
 *   RA-776c  the REAL withLoadCurrentsAt puts the REAL seeded row at the hydrated voltage: its
 *            current is power × 1000 / systemVoltageV (from the GET, not a typed literal), "80.0".
 *   RA-776d  POST /api/v1/calculate/ieee485 with that row → 200 and result.peakCurrent agrees with
 *            the row's current within 0.01 A (the engine's amperes and the form's are one figure).
 *
 * LOADCURRENT_BROWSER=1 (Tester-run; CI has no Chromium). Same project, signed in:
 *   RA-776B1 /tools/ieee-485-battery-sizing?projectId=<id>: the watts readout reads
 *            `≈ 80.00 A @ 125 V`, the first load readout `Current: 80.0 A`, and <main> prints no
 *            208.3 at a number boundary (EBATT-695 lesson: never `includes` for a number).
 *   RA-776B2 #voltage-select 48 → `Current: 208.3 A`; back to 125 → `Current: 80.0 A`.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * RA-776a–d stay green if the hook change is reverted: they prove the stored project reaches the
 * no-steps branch and that the helper's figure is the engine's. Only B1/B2 and the unit tests
 * detect a reverted hook, so Runtime Acceptance needs the browser legs (operator amendment 4).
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
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-776-load-current-voltage
 *        LOADCURRENT_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-776-load-current-voltage
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { hydrateIEEE485FromProject, type IEEE485Hydration } from "../src/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "../src/lib/project-context/types";
import { SEEDED_DC_LOAD, withLoadCurrentsAt } from "../src/lib/calculations/shared/load-current";
import type { LoadStep } from "../src/lib/calculations/shared/types";

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.LOADCURRENT_BROWSER === "1";
const LABEL = "ebatt-776";

const PROJECT_VOLTAGE_V = 125;
const CONTROL_VOLTAGE = "48";
const PAGE_PATH = "/tools/ieee-485-battery-sizing";
const CALCULATE_PATH = "/api/v1/calculate/ieee485";
const CURRENT_TOLERANCE_A = 1e-9;
const PEAK_TOLERANCE_A = 0.01;
const UI_TIMEOUT_MS = 15_000;
const POLL_INTERVAL_MS = 250;
/** The seed's 48 V current as printed, at number boundaries. */
const STALE_CURRENT = /(?<![\d.])208\.3\d*(?!\d)/;

/** The Cosmic caller's hydration defaults, as the EBATT-554 probe uses them. */
const DEFAULTS: IEEE485Hydration = {
  batteryType: "vrla", industry: "dataCenter", systemVoltage: "48", temperature: "25", designMargin: "1.15", loads: [],
};

// Untyped wire JSON: legs read optional paths and report scalars.
type Json = Record<string, any>;

const probe = createProbe("EBATT-776");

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

/** RA-776a: the project id, or null when either write failed (the leg records why). */
async function createProject(): Promise<string | null> {
  let id: string | null = null;
  await probe.leg("776a", async (): Promise<LegVerdict> => {
    const created = await call("776a", "POST", "/api/v1/projects", { name: `RA-776 probe ${new Date().toISOString()}` });
    const newId = created.json?.result?.project?.id;
    if (created.status !== 201 || typeof newId !== "string") return `create → ${created.status}, id ${typeof newId}`;
    const filed = await call("776a", "POST", `/api/v1/projects/${newId}/requirements`, {
      values: { systemVoltageV: PROJECT_VOLTAGE_V, application: "substation" },
      source: "user",
    });
    if (filed.status !== 200) return `requirements → ${filed.status}`;
    id = newId;
    return null;
  });
  return id;
}

/** RA-776b: the stored project and its real hydration, or null. */
async function readAndHydrate(id: string): Promise<{ project: ProjectContext; hydrated: IEEE485Hydration } | null> {
  let out: { project: ProjectContext; hydrated: IEEE485Hydration } | null = null;
  await probe.leg("776b", async (): Promise<LegVerdict> => {
    const res = await call("776b", "GET", `/api/v1/projects/${id}`);
    const project = res.json?.result?.project as ProjectContext | undefined;
    if (res.status !== 200 || !project) return `GET → ${res.status}, project ${typeof project}`;
    const steps = project.loadProfile?.steps ?? [];
    if (project.systemVoltageV !== PROJECT_VOLTAGE_V) return `systemVoltageV ${String(project.systemVoltageV)}, expected ${PROJECT_VOLTAGE_V}`;
    if (steps.length !== 0) return `loadProfile.steps has ${steps.length} step(s), expected none`;
    const hydrated = hydrateIEEE485FromProject(project, DEFAULTS);
    const problems: string[] = [];
    if (hydrated.systemVoltage !== String(PROJECT_VOLTAGE_V)) problems.push(`systemVoltage ${hydrated.systemVoltage}`);
    if (hydrated.industry !== "switchgear") problems.push(`industry ${hydrated.industry}`);
    if (hydrated.loads.length !== 0) problems.push(`loads ${hydrated.loads.length}`);
    if (hydrated.savedResult !== undefined) problems.push("savedResult present");
    if (problems.length > 0) return `hydrate: ${problems.join("; ")}`;
    out = { project, hydrated };
    return null;
  });
  return out;
}

/** RA-776c: the seeded row recomputed at the hydrated voltage, or null. */
function seededRowAt(project: ProjectContext, hydrated: IEEE485Hydration): LoadStep | null {
  const row = withLoadCurrentsAt([{ id: 1, ...SEEDED_DC_LOAD }], hydrated.systemVoltage)[0];
  const voltage = project.systemVoltageV ?? Number.NaN;
  const expected = (SEEDED_DC_LOAD.power * 1000) / voltage;
  const ok = Math.abs(row.current - expected) < CURRENT_TOLERANCE_A && row.current.toFixed(1) === "80.0";
  probe.check("776c", ok, `row current ${row.current} (prints ${row.current.toFixed(1)}), expected ${expected} at ${voltage} V`);
  return ok ? row : null;
}

/** RA-776d: the engine's peak current for that row agrees with the form's. */
async function engineAgrees(row: LoadStep): Promise<void> {
  await probe.leg("776d", async (): Promise<LegVerdict> => {
    const res = await call("776d", "POST", CALCULATE_PATH, {
      loads: [row], batteryType: "vrla", temperature: 25, designMargin: 1.15, systemVoltage: PROJECT_VOLTAGE_V,
    });
    const peak = res.json?.result?.peakCurrent;
    if (res.status !== 200 || typeof peak !== "number") return `calculate → ${res.status}, peakCurrent ${typeof peak}`;
    return Math.abs(peak - row.current) < PEAK_TOLERANCE_A ? null : `peakCurrent ${peak} vs row current ${row.current}`;
  });
}

type Page = import("@playwright/test").Page;

/** Polls `selector`'s text until `want(text)` holds; null on success, else the last text seen. */
async function waitForText(page: Page, selector: string, want: (text: string) => boolean): Promise<string | null> {
  const deadline = Date.now() + UI_TIMEOUT_MS;
  let seen = "(not rendered)";
  while (Date.now() < deadline) {
    const el = page.locator(selector).first();
    if ((await el.count()) > 0) {
      seen = (await el.innerText()).trim();
      if (want(seen)) return null;
    }
    await page.waitForTimeout(POLL_INTERVAL_MS);
  }
  return `${selector} read ${JSON.stringify(seen)}`;
}

const LOAD_READOUT = '[data-testid^="load-readout-"]';

async function browserLegs(id: string): Promise<void> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    const b1 = await probe.leg("776B1", async (): Promise<LegVerdict> => {
      await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(id)}`);
      const amps = await waitForText(page, '[data-testid="watts-amps-readout"]', (t) => t === `≈ 80.00 A @ ${PROJECT_VOLTAGE_V} V`);
      if (amps !== null) return amps;
      const current = await waitForText(page, LOAD_READOUT, (t) => t.includes("Current: 80.0 A"));
      if (current !== null) return current;
      const main = await page.locator("main").first().innerText();
      const stale = main.match(STALE_CURRENT);
      return stale ? `<main> prints ${stale[0]}` : null;
    });
    if (!b1) {
      probe.fail("776B2", "prerequisite RA-776B1 failed");
      return;
    }
    await probe.leg("776B2", async (): Promise<LegVerdict> => {
      await page.selectOption("#voltage-select", CONTROL_VOLTAGE);
      const at48 = await waitForText(page, LOAD_READOUT, (t) => t.includes("Current: 208.3 A"));
      if (at48 !== null) return `at ${CONTROL_VOLTAGE} V: ${at48}`;
      await page.selectOption("#voltage-select", String(PROJECT_VOLTAGE_V));
      const back = await waitForText(page, LOAD_READOUT, (t) => t.includes("Current: 80.0 A"));
      return back === null ? null : `back at ${PROJECT_VOLTAGE_V} V: ${back}`;
    });
  } finally {
    await browser.close();
  }
}

function failAll(ids: string[], detail: string): void {
  for (const leg of ids) probe.fail(leg, detail);
}

async function main(): Promise<void> {
  console.log(`EBATT-776 §8.A load current follows the project voltage against ${BASE_URL}${BROWSER ? " (LOADCURRENT_BROWSER=1)" : ""}`);
  const browserIds = BROWSER ? ["776B1", "776B2"] : [];
  if (SESSION === "") {
    failAll(["776a", "776b", "776c", "776d", ...browserIds], "E2E_SESSION_COOKIE is not set (run scripts/seed-runtime-acceptance-e2e.ts); this probe never skips");
    probe.finish();
    return;
  }
  const id = await createProject();
  if (id === null) {
    failAll(["776b", "776c", "776d", ...browserIds], "no project (RA-776a failed)");
    probe.finish();
    return;
  }
  const read = await readAndHydrate(id);
  const row = read ? seededRowAt(read.project, read.hydrated) : null;
  if (!read) probe.fail("776c", "no hydrated project (RA-776b failed)");
  if (row) await engineAgrees(row);
  else probe.fail("776d", "no recomputed row (RA-776b or RA-776c failed)");
  if (BROWSER) await browserLegs(id);
  probe.finish();
}

main().catch((error: unknown) => {
  console.error(`FAIL  RA-776 — probe aborted: ${errorText(error)}`);
  process.exit(1);
});
