/**
 * EBATT-548 §8.A Runtime Acceptance — battery search expresses the project, on a REAL Workers
 * preview with local D1, not a vitest mock.
 *
 * WHY THIS PROBE EXISTS. `battery-search-hydrate.test.ts` runs the real
 * `hydrateBatterySearchFromProject` on hand-built records, and `project-prefill.test.tsx` mocks
 * the project provider and `fetch`. Neither sees the project JSON the real requirements/PATCH
 * routes stored in `project_contexts` on workerd come back through GET and hydrate the form, nor
 * the edge's search route rank banks against the minimum that form sends. That is the
 * drawings-500 class (`.claude/rules/quality-gates.md`): green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/1230-…` runs this in CI):
 *   RA-548a    seeds three VRLA 12 V catalogue rows (100/200/340 Ah) and reads them back.
 *   RA-548b–d  create project A, file the #1141 sample requirements plus a D8 design life of
 *              10 years and a 320 Ah IEEE 485 result, and read back what the edge stored.
 *   RA-548e    the real hydrateBatterySearchFromProject of the stored project gives 108 V,
 *              320 Ah, 15–30 °C, backup "480" and design life "10".
 *   RA-548f    the real search route, given the page's body with no design life (pending), ranks
 *              only banks that meet 320 Ah, at least one of them a sub-320 Ah unit in ≥ 2 strings,
 *              and returns no design-life assessment.
 *   RA-548g    the same body with the confirmed soft requirement reaches the engine as
 *              `user_confirmed_soft` / `ranked_down`, and every bank still meets 320 Ah.
 * These legs do NOT prove the page renders those values. Only the B legs observe the page.
 *
 * BSEARCH_BROWSER=1 (Tester-run; the CI job has no Chromium). Runs the default legs first, then
 * opens /battery-search?projectId=A signed in with Playwright:
 *   RA-548B1 the select shows 108V, backup 480, min 320, max temp 30, design life 10 pending,
 *            with Preference and Requirement unpressed.
 *   RA-548B2 Search sends 108 V / 320 Ah / 480 min and no designLifeRequirement; every
 *            bank-capacity row meets 320 Ah; one header shows a sub-320 Ah unit; no non-GET
 *            request reaches the project until 5 s after the cards appear.
 *   RA-548B3 Preference ends pending; the next Search sends user_confirmed_soft and the
 *            design-life notice shows.
 * PW_CHANNEL=chrome uses the system Chrome where Playwright's Chromium is absent.
 *
 * NOT PROVEN HERE: the J4 re-entry count, which the operator's programme re-run measures.
 *
 * LEG NAMING IS LOAD-BEARING. Legs print `PASS  RA-548<x>` / `FAIL  RA-548<x>` with exactly TWO
 * spaces, because `scripts/ra-floor-guard.sh` counts `PASS  RA-`. Adding legs only raises the
 * floor, so no `.github/ra-floor.json` edit accompanies this probe.
 *
 * NEVER SELF-SKIPS. A missing `E2E_SESSION_COOKIE` is a broken harness, not an absent
 * requirement: every leg is printed as FAIL and the probe exits 1. A leg whose prerequisite
 * failed prints FAIL naming that prerequisite.
 *
 * ISOLATION. The probe creates its OWN project and never writes to the shared `E2E_PROJECT_ID`.
 * The catalogue rows use ids 5480000–5480003 only. Nothing is deleted after: CI starts from a
 * fresh D1.
 *
 * FIXTURE. The session comes from `scripts/seed-runtime-acceptance-e2e.ts` (leg 0300) as a RAW
 * token; this probe builds `ebatt_session=<value>` itself. No request sends an `Origin` header.
 * The requirements are the #1141 seed's SAMPLE_SPEC_REQUIREMENTS (importing it does not run that
 * seed's main).
 *
 * MUTATING. Every call uses `probeFetch` with `retries: 0`.
 *
 * Exit 0 = every leg passed; exit 1 = at least one failed.
 *
 * Usage: eval "$(npx tsx scripts/seed-runtime-acceptance-e2e.ts | grep '^export E2E_')"
 *        BASE_URL=http://localhost:8788 npm run verify -- ebatt-548-battery-search-project-runtime
 *        BSEARCH_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- ebatt-548-battery-search-project-runtime
 */
import { isDeepStrictEqual } from "node:util";
import { probeFetch } from "./lib/probe-fetch";
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { SAMPLE_SPEC_REQUIREMENTS } from "./seed-zero-reentry-e2e";
import { hydrateBatterySearchFromProject, type BatterySearchHydration } from "../src/lib/project-context/calculator-hydrate";
import type { ProjectContext } from "../src/lib/project-context/types";
import {
  PAGE_BODY, SEARCHED_MIN_AH, SOFT_REQUIREMENT, confirmedSearchChecks, seedCatalogueLeg, unconfirmedSearchChecks,
} from "./lib/ebatt-548-battery-search-legs";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const SESSION = process.env.E2E_SESSION_COOKIE ?? "";
const BROWSER = process.env.BSEARCH_BROWSER === "1";

const SOURCE = "spec:ra-548-fixture";
const PAGE_PATH = "/battery-search";
const SEARCH_PATH = "/api/v1/batteries/search/advanced";
const MAX_RESULTS = 10;
const PREFILL_TIMEOUT_MS = 15_000;
const NO_WRITE_WINDOW_MS = 5_000;
const POLL_INTERVAL_MS = 250;

const PROJECT_VALUES = { ...SAMPLE_SPEC_REQUIREMENTS, designLifeYears: 10 };
const IEEE_FIXTURE = { requiredCellCapacity: SEARCHED_MIN_AH };
/** The page's INITIAL_FORM values (BatterySearchClient.tsx hydration defaults); no optional keys. */
const FORM_DEFAULTS: BatterySearchHydration = {
  applicationType: "", chemistry: "VRLA", systemVoltage: 125, minCapacityAh: "", temperatureMin: "", temperatureMax: "",
};
const EXPECTED_FORM: BatterySearchHydration = {
  applicationType: "substation", chemistry: "VRLA", systemVoltage: 108, minCapacityAh: 320,
  temperatureMin: "15", temperatureMax: "30", backupTimeMinutes: "480", designLifeMinYears: "10",
};

// Untyped wire JSON: legs probe optional paths (`json?.result?.project`) and print what they find.
type Json = Record<string, any>;

const DEFAULT_LEGS: Array<[string, string]> = [
  ["RA-548a", "seed three VRLA 12 V catalogue rows; read back [100, 200, 340] Ah"],
  ["RA-548b", "owner creates project A (201 with an id)"],
  ["RA-548c", "POST requirements (sample + designLifeYears 10) 200; PATCH ieee485Result 320 Ah 200"],
  ["RA-548d", "GET stores 108 V, 480 min, design life 10, requiredCellCapacity 320"],
  ["RA-548e", "hydrateBatterySearchFromProject of the stored project: 108 V, 320 Ah, 15–30 °C, backup 480, design life 10"],
  ["RA-548f", "search with the page's body (design life pending): every bank meets 320 Ah, a sub-320 Ah unit in ≥ 2 strings, no assessment"],
  ["RA-548g", "search with the confirmed soft design life: user_confirmed_soft / ranked_down, every bank meets 320 Ah"],
];
const BROWSER_LEGS: Array<[string, string]> = [
  ["RA-548B1", "signed-in page shows 108V, backup 480, min 320, max temp 30, design life 10 pending, strengths unpressed"],
  ["RA-548B2", "Search sends 108/320/480 and no designLifeRequirement; bank rows meet 320 Ah; no project write"],
  ["RA-548B3", "Preference ends pending; Search sends user_confirmed_soft and the design-life notice shows"],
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
    { retries: 0, label: `ebatt-548 ${leg}` },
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

/** RA-548a–g. Returns project A's id for the browser legs (empty when a leg failed). */
async function defaultLegs(): Promise<string> {
  let seeded = false;
  await leg("RA-548a", async () => {
    const out = seedCatalogueLeg();
    seeded = out[0];
    return out;
  });

  let a = "";
  await leg("RA-548b", async () => {
    const res = await call("RA-548b", "POST", "/api/v1/projects", { name: `RA-548 A ${new Date().toISOString()}` });
    const p = res.json?.result?.project;
    a = res.status === 201 && typeof p?.id === "string" ? p.id : "";
    return [a !== "", `create got ${res.status} — ${res.text}`];
  });

  let filed = false;
  await leg("RA-548c", async () => {
    if (!a) return prerequisite("RA-548b");
    const reqs = await call("RA-548c", "POST", `${projPath(a)}/requirements`, { values: PROJECT_VALUES, source: SOURCE });
    if (reqs.status !== 200) return [false, `requirements got ${reqs.status} — ${reqs.text}`];
    const patch = await call("RA-548c", "PATCH", projPath(a), { ieee485Result: IEEE_FIXTURE });
    filed = patch.status === 200;
    return [filed, `PATCH got ${patch.status} — ${patch.text}`];
  });

  let stored: Json | null = null;
  await leg("RA-548d", async () => {
    if (!filed) return prerequisite("RA-548c");
    const res = await call("RA-548d", "GET", projPath(a));
    const p = res.status === 200 ? (res.json?.result?.project as Json | undefined) : undefined;
    const ok = p?.systemVoltageV === 108 && p?.backupTimeMinutes === 480
      && p?.sizingInputs?.designLifeYears === 10 && p?.ieee485Result?.requiredCellCapacity === SEARCHED_MIN_AH;
    if (ok) stored = p ?? null;
    return [ok, `got ${res.status} — ${JSON.stringify({ v: p?.systemVoltageV, backup: p?.backupTimeMinutes, sizing: p?.sizingInputs, ieee: p?.ieee485Result })}`];
  });

  let hydrated = false;
  await leg("RA-548e", async () => {
    if (!stored) return prerequisite("RA-548d");
    const form = hydrateBatterySearchFromProject(stored as unknown as ProjectContext, FORM_DEFAULTS);
    hydrated = isDeepStrictEqual(form, EXPECTED_FORM);
    return [hydrated, `hydrated form ${JSON.stringify(form)}`];
  });

  let ranked = false;
  await leg("RA-548f", async () => {
    // The body is the fixed PAGE_BODY, so this leg needs the catalogue, not project A.
    if (!seeded) return prerequisite("RA-548a");
    const res = await call("RA-548f", "POST", SEARCH_PATH, { ...PAGE_BODY, maxResults: MAX_RESULTS });
    const out = unconfirmedSearchChecks(res.status, res.json, res.text);
    ranked = out[0];
    return out;
  });

  await leg("RA-548g", async () => {
    if (!ranked) return prerequisite("RA-548f");
    const body = { ...PAGE_BODY, maxResults: MAX_RESULTS, designLifeRequirement: SOFT_REQUIREMENT };
    const res = await call("RA-548g", "POST", SEARCH_PATH, body);
    return confirmedSearchChecks(res.status, res.json, res.text);
  });

  // The browser legs need project A stored and hydrating, and the catalogue ranking.
  return hydrated && ranked ? a : "";
}

type Page = import("@playwright/test").Page;

/** The page's search POST bodies, in order, captured with page.on("request"). */
type Searches = Array<Record<string, unknown>>;

/** RA-548B1: the project's values show, the design life is pending and no strength is pressed. */
async function prefillLeg(page: Page): Promise<[boolean, string]> {
  const select = page.locator("#battery-search-voltage");
  const deadline = Date.now() + PREFILL_TIMEOUT_MS;
  while (Date.now() < deadline && (await select.inputValue()) !== "108") await page.waitForTimeout(POLL_INTERVAL_MS);
  const checked = (await select.locator("option:checked").innerText()).trim();
  if (checked !== "108V") return [false, `voltage select shows ${JSON.stringify(checked)} within ${PREFILL_TIMEOUT_MS / 1000} s`];
  const options = (await select.locator("option").allInnerTexts()).map((t) => t.trim());
  const missing = ["24V", "48V", "110V", "125V", "250V", "480V"].filter((v) => !options.includes(v));
  if (missing.length) return [false, `options lack ${JSON.stringify(missing)}: ${JSON.stringify(options)}`];
  const fields: Array<[string, string]> = [
    ["Backup Time (minutes)", "480"], ["Min Capacity (Ah)", "320"], ["Max Temp (°C)", "30"],
  ];
  for (const [label, want] of fields) {
    const got = await page.getByLabel(label, { exact: true }).inputValue();
    if (got !== want) return [false, `${label} is ${JSON.stringify(got)}, expected ${want}`];
  }
  const life = await page.locator("#design-life-minimum").inputValue();
  if (life !== "10") return [false, `design life is ${JSON.stringify(life)}`];
  for (const name of ["Preference", "Requirement"]) {
    const pressed = await page.getByRole("button", { name, exact: true }).getAttribute("aria-pressed");
    if (pressed !== "false") return [false, `${name} aria-pressed=${pressed}`];
  }
  const pending = await page.getByTestId("design-life-pending").isVisible();
  return [pending, "design-life-pending note not visible"];
}

/** Clicks Search and waits for the page's next search POST and the first bank-capacity row. */
async function search(page: Page, searches: Searches): Promise<Record<string, unknown> | null> {
  const before = searches.length;
  await page.getByRole("button", { name: /Search Batteries/i }).click();
  const deadline = Date.now() + PREFILL_TIMEOUT_MS;
  while (Date.now() < deadline && searches.length === before) await page.waitForTimeout(POLL_INTERVAL_MS);
  if (searches.length === before) return null;
  await page.getByTestId("bank-capacity").first().waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
  return searches[searches.length - 1];
}

/** RA-548B2: the page sends the project's values and no design life; every bank meets 320 Ah. */
async function searchLeg(page: Page, searches: Searches, writes: string[]): Promise<[boolean, string]> {
  const body = await search(page, searches);
  if (!body) return [false, `no POST to ${SEARCH_PATH} within ${PREFILL_TIMEOUT_MS / 1000} s`];
  const sent = body.systemVoltage === 108 && body.minCapacityAh === SEARCHED_MIN_AH && body.dischargeTimeMinutes === 480;
  if (!sent || "designLifeRequirement" in body) return [false, `search body ${JSON.stringify(body)}`];
  const rows = await page.getByTestId("bank-capacity").allInnerTexts();
  const notMeeting = rows.filter((t) => !t.trim().endsWith(`meets the ${SEARCHED_MIN_AH} Ah minimum`));
  if (notMeeting.length) return [false, `bank rows ${JSON.stringify(rows)}`];
  const headers = await page.getByText(/Ah per unit/).allInnerTexts();
  const units = headers.map((t) => Number(/([\d.]+) Ah per unit/.exec(t)?.[1]));
  if (!units.some((u) => u < SEARCHED_MIN_AH)) return [false, `no sub-${SEARCHED_MIN_AH} Ah unit shown: ${JSON.stringify(headers)}`];
  await page.waitForTimeout(NO_WRITE_WINDOW_MS);
  return [writes.length === 0, `project writes observed: ${writes.join(", ")}`];
}

/** RA-548B3: Preference ends pending, and the next search sends the confirmed soft requirement. */
async function confirmLeg(page: Page, searches: Searches): Promise<[boolean, string]> {
  const preference = page.getByRole("button", { name: "Preference", exact: true });
  await preference.click();
  await page.getByTestId("design-life-pending").waitFor({ state: "hidden", timeout: PREFILL_TIMEOUT_MS });
  const pressed = await preference.getAttribute("aria-pressed");
  if (pressed !== "true") return [false, `Preference aria-pressed=${pressed}`];
  const body = await search(page, searches);
  if (!body) return [false, `no POST to ${SEARCH_PATH} within ${PREFILL_TIMEOUT_MS / 1000} s`];
  if (!isDeepStrictEqual(body.designLifeRequirement, SOFT_REQUIREMENT)) {
    return [false, `designLifeRequirement ${JSON.stringify(body.designLifeRequirement)}`];
  }
  await page.getByTestId("design-life-notice").waitFor({ state: "visible", timeout: PREFILL_TIMEOUT_MS });
  return [true, ""];
}

/** RA-548B1–B3. Each fails on its prerequisite when the default legs did not produce project A. */
async function browserLegs(a: string): Promise<void> {
  if (!a) {
    for (const [id] of BROWSER_LEGS) check(id, false, "prerequisite RA-548e or RA-548f failed");
    return;
  }
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const context = await browser.newContext({ baseURL: BASE_URL });
    await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: SESSION, url: BASE_URL }]);
    const page = await context.newPage();
    // Registered before goto so a write during the load cannot be missed.
    const writes: string[] = [];
    const searches: Searches = [];
    page.on("request", (req) => {
      const path = new URL(req.url()).pathname;
      if (req.method() !== "GET" && path.startsWith(projPath(a))) writes.push(`${req.method()} ${req.url()}`);
      if (req.method() === "POST" && path === SEARCH_PATH) searches.push((req.postDataJSON() ?? {}) as Record<string, unknown>);
    });
    await page.goto(`${PAGE_PATH}?projectId=${encodeURIComponent(a)}`);
    await leg("RA-548B1", () => prefillLeg(page));
    await leg("RA-548B2", () => searchLeg(page, searches, writes));
    await leg("RA-548B3", () => confirmLeg(page, searches));
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  console.log(`[§8.A] EBATT-548 battery search expresses the project against ${BASE_URL}${BROWSER ? " (BSEARCH_BROWSER=1)" : ""}`);
  if (!SESSION) {
    const detail = "missing E2E_SESSION_COOKIE — run scripts/seed-runtime-acceptance-e2e.ts; this probe never skips";
    for (const [id] of LEGS) check(id, false, detail);
  } else {
    const a = await defaultLegs();
    if (BROWSER) await browserLegs(a);
  }
  const total = passed + failures.length;
  console.log(`RA-548: ${passed}/${total} passed${failures.length ? ` (failed: ${failures.join(", ")})` : ""}`);
  process.exit(failures.length ? 1 : 0);
}

main().catch((error: unknown) => {
  console.error(`[§8.A] EBATT-548 probe crashed: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
