/**
 * Browser legs RA-783B1–B3 for the EBATT-783 §8.A probe
 * (scripts/verify-ebatt-783-calculator-rfq-sizing.ts). Split out to keep that probe under the
 * file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-775-browser-legs.ts, scripts/lib/ebatt-561-resave-browser-legs.ts).
 *
 * Runs only under Q3_BROWSER=1, in Playwright Chromium (`PW_CHANNEL=chrome` fallback). One context
 * with serviceWorkers "block", the session cookie, and an init script that sets
 * sessionStorage["ebatt.activeProjectId"] = A before every navigation, so the ProjectContextProvider
 * restores project A on mount. A request listener registered before the first goto captures every
 * POST /api/v1/quotes body. No network-idle wait (lesson EBATT-772).
 *   - RA-783B1 /quotes/new?draftId=<RA-783b id>: after the draft GET, Battery Chemistry reads VRLA,
 *              System Voltage (V) 125 and Minimum Capacity (Ah) 137.
 *   - RA-783B2 /tools/ieee-485-battery-sizing (ui=cosmic): compute, click "Request quote". The
 *              captured body has projectId A and chemistry / systemVoltage / minCapacityAh equal to
 *              the sent sourceDataJson's chemistry / systemVoltage / requiredCapacityAh; the page
 *              reaches /quotes/new?draftId=<id> (id read from the create response); the three fields
 *              read those values; GET /api/v1/quotes/<id> → projectId A. An underivable default
 *              (unknown chemistry, non-integer voltage) fails the leg and names the value.
 *   - RA-783B3 /tools/hydrogen-venting-calculator (ui=cosmic, so the Cosmic H2 calculator): fill
 *              24 cells, 200 Ah, a 6×4×3 m room (EBATT-367 waiting fills), wait for h2-save-chip,
 *              click "Request quote". The captured body has projectId A, the literal chemistry VRLA
 *              (the source's default batteryType; any other value fails, naming it) and neither
 *              minCapacityAh nor systemVoltage (amendment 2); GET /api/v1/quotes/<id> → projectId A.
 *
 * Chromium unavailable (no @playwright/test, launch error) fails every leg, naming the reason.
 */
// Type-only: erased at compile time; the value import is dynamic below.
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { errorText, type LegVerdict, type Probe } from "./probe-kit";
import { probeFetch } from "./probe-fetch";
import { clickCalculateAndAssertAccepted } from "../../e2e/fixtures/ieee485-compute";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export const BROWSER_LEG_IDS = ["783B1", "783B2", "783B3"] as const;

export interface BrowserLegOpts {
  baseUrl: string;
  /** The fixture user's session cookie value. */
  session: string;
  /** Project A from RA-783a ("" when that leg failed). */
  projectId: string;
  /** RA-783b's quote id ("" when that leg failed). */
  draftId: string;
}

/** Untyped request/response JSON: `any` is justified because each leg checks the fields it reads. */
type Json = Record<string, any>;

const WAIT_MS = 15_000;
const POLL_MS = 250;
const HTTP_OK = 200;
const HTTP_CREATED = 201;
const QUOTES_PATH = "/api/v1/quotes";
const NEW_QUOTE_PATH = "/quotes/new";
const TOOL_PATH = "/tools/ieee-485-battery-sizing";
const H2_TOOL_PATH = "/tools/hydrogen-venting-calculator";
/** The H2 inputs mount after hydration; a fill that never finds its field must fail, not skip (EBATT-367). */
const HYDRATION_TIMEOUT_MS = 30_000;
const H2_FILLS: ReadonlyArray<[string, string]> = [
  ["h2-num-cells", "24"], ["h2-capacity", "200"], ["h2-length", "6"], ["h2-width", "4"], ["h2-height", "3"],
];
/** useH2VentingCalculatorState.ts default batteryType; compared literally, never via the module's mapping. */
const H2_CHEMISTRY = "VRLA";
const ACTIVE_PROJECT_KEY = "ebatt.activeProjectId";
/** src/lib/flags/ui-flag.ts COOKIE_NAME (not importable here: it imports next/headers). */
const UI_COOKIE = "ui";
const CHEMISTRY_SELECT = 'div:has(> label:text-is("Battery Chemistry")) > select';
const VOLTAGE_INPUT = 'div:has(> label:text-is("System Voltage (V)")) > input';
const CAPACITY_INPUT = 'div:has(> label:text-is("Minimum Capacity (Ah)")) > input';

interface FormWant {
  chemistry: string;
  systemVoltage: string;
  minCapacityAh: string;
}

async function openContext(browser: Browser, opts: BrowserLegOpts): Promise<BrowserContext> {
  // The app's service worker answers same-origin /api/ GETs; blocking it keeps captures honest.
  const context = await browser.newContext({ baseURL: opts.baseUrl, serviceWorkers: "block" });
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl },
    { name: UI_COOKIE, value: "cosmic", url: opts.baseUrl },
  ]);
  await context.addInitScript(
    ([key, id]) => sessionStorage.setItem(key, id),
    [ACTIVE_PROJECT_KEY, opts.projectId] as const,
  );
  return context;
}

/** Polls the quote form until its three fields read `want`; returns a verdict naming what it read. */
async function formVerdict(page: Page, want: FormWant): Promise<LegVerdict> {
  const deadline = Date.now() + WAIT_MS;
  let seen: FormWant = { chemistry: "", systemVoltage: "", minCapacityAh: "" };
  while (Date.now() < deadline) {
    seen = {
      chemistry: await page.locator(CHEMISTRY_SELECT).inputValue().catch(() => ""),
      systemVoltage: await page.locator(VOLTAGE_INPUT).inputValue().catch(() => ""),
      minCapacityAh: await page.locator(CAPACITY_INPUT).inputValue().catch(() => ""),
    };
    if (seen.chemistry === want.chemistry && seen.systemVoltage === want.systemVoltage
      && seen.minCapacityAh === want.minCapacityAh) return null;
    await page.waitForTimeout(POLL_MS);
  }
  return `form reads ${seen.chemistry || "''"} / ${seen.systemVoltage || "''"} / ${seen.minCapacityAh || "''"}, `
    + `expected ${want.chemistry} / ${want.systemVoltage} / ${want.minCapacityAh}`;
}

async function draftLeg(page: Page, draftId: string): Promise<LegVerdict> {
  if (!draftId) return "prerequisite RA-783b (the draft id) failed";
  const [resp] = await Promise.all([
    page.waitForResponse(
      (r) => new URL(r.url()).pathname === `${QUOTES_PATH}/${draftId}` && r.request().method() === "GET",
      { timeout: WAIT_MS },
    ),
    page.goto(`${NEW_QUOTE_PATH}?draftId=${encodeURIComponent(draftId)}`),
  ]);
  if (resp.status() !== HTTP_OK) return `draft GET → ${resp.status()}`;
  return formVerdict(page, { chemistry: "VRLA", systemVoltage: "125", minCapacityAh: "137" });
}

/** Checks a captured body's derived fields against the source it sent; names an underivable value. */
function bodyVerdict(body: Json, projectId: string): LegVerdict {
  if (body.projectId !== projectId) return `captured POST projectId ${String(body.projectId)}, expected A`;
  let src: Json;
  try {
    src = JSON.parse(String(body.sourceDataJson)) as Json;
  } catch (err) {
    return `captured sourceDataJson does not parse: ${errorText(err)}`;
  }
  const pairs: ReadonlyArray<[string, unknown, unknown]> = [
    ["chemistry", body.chemistry, src.chemistry],
    ["systemVoltage", body.systemVoltage, src.systemVoltage],
    ["minCapacityAh", body.minCapacityAh, src.requiredCapacityAh],
  ];
  for (const [key, sent, source] of pairs) {
    if (!(key in body)) return `captured POST has no ${key} (source value ${String(source)} not derivable)`;
    if (sent !== source) return `captured ${key}=${String(sent)}, source holds ${String(source)}`;
  }
  return null;
}

async function storedProjectId(opts: BrowserLegOpts, id: string): Promise<string | null | undefined> {
  const res = await probeFetch(
    `${opts.baseUrl}${QUOTES_PATH}/${encodeURIComponent(id)}`,
    { method: "GET", headers: { cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` } },
    { retries: 0, label: `ebatt-783 GET ${QUOTES_PATH}/<id>` },
  );
  if (res.status !== HTTP_OK) return undefined;
  return ((JSON.parse(res.text) as Json).result?.quote?.projectId ?? null) as string | null;
}

/** Navigates to `path` and waits for the provider to restore project A from sessionStorage. */
async function gotoWithProject(page: Page, opts: BrowserLegOpts, path: string): Promise<void> {
  const isProjectGet = (url: string): boolean => new URL(url).pathname === `/api/v1/projects/${opts.projectId}`;
  await Promise.all([
    page.waitForResponse((r) => isProjectGet(r.url()) && r.request().method() === "GET" && r.ok(), { timeout: WAIT_MS }),
    page.goto(path),
  ]);
}

/** Clicks "Request quote" and returns the created draft id, or a verdict naming the failure. */
async function clickRequestQuote(page: Page): Promise<{ id: string } | { fail: string }> {
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === "POST" && new URL(r.url()).pathname === QUOTES_PATH,
      { timeout: WAIT_MS },
    ),
    page.getByRole("button", { name: "Request quote" }).click(),
  ]);
  if (created.status() !== HTTP_CREATED) return { fail: `Request quote POST → ${created.status()}` };
  const id = ((await created.json()) as Json).result?.id;
  return typeof id === "string" ? { id } : { fail: "create response carries no result.id" };
}

async function calculatorLeg(page: Page, opts: BrowserLegOpts, posts: Json[]): Promise<LegVerdict> {
  // The provider restores project A from sessionStorage on mount; wait for it before computing.
  await gotoWithProject(page, opts, TOOL_PATH);
  await clickCalculateAndAssertAccepted(page);
  const before = posts.length;
  const created = await clickRequestQuote(page);
  if ("fail" in created) return created.fail;
  const { id } = created;
  const body = posts[before];
  if (!body) return `no POST ${QUOTES_PATH} body captured`;
  console.log(`  [RA-783B2] observed chemistry=${String(body.chemistry)} systemVoltage=${String(body.systemVoltage)} `
    + `minCapacityAh=${String(body.minCapacityAh)} projectId ${body.projectId === opts.projectId ? "A" : String(body.projectId)}`);
  const sent = bodyVerdict(body, opts.projectId);
  if (sent) return sent;
  await page.waitForURL(
    (u) => u.pathname === NEW_QUOTE_PATH && u.searchParams.get("draftId") === id,
    { timeout: WAIT_MS },
  );
  const form = await formVerdict(page, {
    chemistry: String(body.chemistry),
    systemVoltage: String(body.systemVoltage),
    minCapacityAh: String(body.minCapacityAh),
  });
  if (form) return form;
  const stored = await storedProjectId(opts, id);
  return stored === opts.projectId ? null : `stored projectId ${String(stored)}, expected A`;
}

/** Checks the Cosmic H2 body: project A, the literal VRLA chemistry, no capacity, no voltage. */
function h2BodyVerdict(body: Json, projectId: string): LegVerdict {
  if (body.projectId !== projectId) return `captured POST projectId ${String(body.projectId)}, expected A`;
  let src: Json;
  try {
    src = JSON.parse(String(body.sourceDataJson)) as Json;
  } catch (err) {
    return `captured sourceDataJson does not parse: ${errorText(err)}`;
  }
  if (src.calculationType !== "h2_venting") return `source calculationType ${String(src.calculationType)}, expected h2_venting`;
  if (String(src.batteryType).toUpperCase() !== H2_CHEMISTRY) {
    return `source batteryType ${String(src.batteryType)}, expected the default ${H2_CHEMISTRY}`;
  }
  if (body.chemistry !== H2_CHEMISTRY) return `captured chemistry=${String(body.chemistry)}, expected ${H2_CHEMISTRY}`;
  if ("minCapacityAh" in body) return `captured POST has minCapacityAh=${String(body.minCapacityAh)} (amendment 2)`;
  if ("systemVoltage" in body) return `captured POST has systemVoltage=${String(body.systemVoltage)} (amendment 2)`;
  return null;
}

async function h2Leg(page: Page, opts: BrowserLegOpts, posts: Json[]): Promise<LegVerdict> {
  await gotoWithProject(page, opts, H2_TOOL_PATH);
  for (const [id, value] of H2_FILLS) {
    const el = page.locator(`#${id}`).first();
    await el.waitFor({ state: "visible", timeout: HYDRATION_TIMEOUT_MS });
    await el.fill(value);
  }
  // The chip lives in the {apiResult && ...} block: proof the interaction-gated compute fired.
  await page.getByTestId("h2-save-chip").waitFor({ state: "visible", timeout: HYDRATION_TIMEOUT_MS });
  const before = posts.length;
  const created = await clickRequestQuote(page);
  if ("fail" in created) return created.fail;
  const { id } = created;
  const body = posts[before];
  if (!body) return `no POST ${QUOTES_PATH} body captured`;
  console.log(`  [RA-783B3] observed chemistry=${String(body.chemistry)} minCapacityAh=${String(body.minCapacityAh)} `
    + `systemVoltage=${String(body.systemVoltage)} projectId ${body.projectId === opts.projectId ? "A" : String(body.projectId)}`);
  const sent = h2BodyVerdict(body, opts.projectId);
  if (sent) return sent;
  await page.waitForURL(
    (u) => u.pathname === NEW_QUOTE_PATH && u.searchParams.get("draftId") === id,
    { timeout: WAIT_MS },
  );
  const stored = await storedProjectId(opts, id);
  return stored === opts.projectId ? null : `stored projectId ${String(stored)}, expected A`;
}

/** RA-783B1–B3. Each fails, naming it, when project A (RA-783a) is missing or Chromium cannot start. */
export async function runBrowserLegs(probe: Probe, opts: BrowserLegOpts): Promise<void> {
  if (!opts.projectId) {
    for (const id of BROWSER_LEG_IDS) probe.fail(id, "prerequisite RA-783a (project A) failed");
    return;
  }
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  } catch (err) {
    const reason = `Chromium did not start: ${errorText(err)}`;
    for (const id of BROWSER_LEG_IDS) probe.fail(id, reason);
    return;
  }
  try {
    const context = await openContext(browser, opts);
    const page = await context.newPage();
    const posts: Json[] = [];
    // Registered before the first goto so no POST can be missed.
    page.on("request", (req) => {
      if (req.method() === "POST" && new URL(req.url()).pathname === QUOTES_PATH) {
        posts.push((req.postDataJSON() ?? {}) as Json);
      }
    });
    await probe.leg("783B1", () => draftLeg(page, opts.draftId));
    await probe.leg("783B2", () => calculatorLeg(page, opts, posts));
    await probe.leg("783B3", () => h2Leg(page, opts, posts));
  } finally {
    await browser.close();
  }
}
