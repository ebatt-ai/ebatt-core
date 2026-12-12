/**
 * Browser legs RA-4120B1 / B2 for the EBATT-816 §8.A probe
 * (scripts/verify-ebatt-studio-string-voltage.ts). Split out only to keep that probe under the
 * file-length cap; part of the same §8.A artefact, no other caller (the
 * scripts/lib/ebatt-775-browser-legs.ts precedent).
 *
 * Runs only under STRINGVOLT_BROWSER=1, in Playwright Chromium (`PW_CHANNEL` fallback), because the
 * Studio is a client component and the line is derived after the project resolves in the browser:
 * the served HTML carries neither the sentence nor the fields. CI has no Chromium, so these legs are
 * Tester-run.
 *   - RA-4120B1 the hydrated project opens the Studio at 10 blocks × 12 V and the Batteries section
 *     renders the exact OD-5 sentence in `[data-testid="string-voltage-notice"]`, naming 120 V and 125 V.
 *   - RA-4120B2 PATCH the same project to systemVoltageV 120 (200, GET confirms), reload: count 10,
 *     block 12, and no notice node after a settle.
 * No network-idle wait (the Studio's blob: worker never settles); the hydration is awaited by value.
 */
import type { Browser, Page } from "@playwright/test";
import { errorText, type LegVerdict, type Probe } from "./probe-kit";
import { probeFetch } from "./probe-fetch";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export interface BrowserLegOpts {
  baseUrl: string;
  /** The E2E_SESSION_COOKIE value; set as the session cookie, never printed. */
  session: string;
  projectId: string;
  /** The exact OD-5 sentence the rendered paragraph must carry. */
  exact: string;
}

const WAIT_MS = 20_000;
const SETTLE_MS = 2_000;
const VIEWPORT = { width: 1280, height: 800 };
const NOTICE = '[data-testid="string-voltage-notice"]';
const SECTION = "studio-section-batteries";
const COUNT_LABEL = "Battery Count";
const BLOCK_LABEL = "Nominal Block Voltage (V)";
const LEG_IDS = ["4120B1", "4120B2"] as const;
const PROJECTS_PATH = "/api/v1/projects";

const projectPath = (id: string): string => `${PROJECTS_PATH}/${encodeURIComponent(id)}`;

/** Opens the Studio for `projectId` in a fresh context carrying the session cookie. */
async function openStudio(browser: Browser, opts: BrowserLegOpts): Promise<Page> {
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl }]);
  const page = await context.newPage();
  await page.goto(`${opts.baseUrl}/design-studio?projectId=${encodeURIComponent(opts.projectId)}`);
  return page;
}

/**
 * Waits until the labelled number field holds `want` (hydration is async: the form starts on its
 * defaults). Resolves false on timeout so the leg reports which value was missing.
 */
async function waitForValue(page: Page, label: string, want: string): Promise<boolean> {
  await page.getByLabel(label, { exact: true }).waitFor({ state: "visible", timeout: WAIT_MS });
  return page
    .waitForFunction(
      ([text, value]) => {
        const labels = [...document.querySelectorAll("label")];
        const match = labels.find((node) => node.textContent?.trim() === text);
        const id = match?.getAttribute("for");
        const input = id === null || id === undefined ? null : document.getElementById(id);
        return input instanceof HTMLInputElement && input.value === value;
      },
      [label, want],
      { timeout: WAIT_MS },
    )
    .then(() => true, () => false);
}

/** RA-4120B1: the line renders under the System line for a 125 V project holding 10 × 12 V. */
async function renderedLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  const page = await openStudio(browser, opts);
  try {
    const count = await waitForValue(page, COUNT_LABEL, "10");
    const block = await waitForValue(page, BLOCK_LABEL, "12");
    const node = page.locator(NOTICE).first();
    const shown = await node.waitFor({ state: "visible", timeout: WAIT_MS }).then(() => true, () => false);
    const text = shown ? ((await node.textContent()) ?? "") : "";
    const section = (await page.getByTestId(SECTION).textContent()) ?? "";
    const ok = count && block && shown && text === opts.exact
      && section.includes("120 V nominal") && section.includes("125 V");
    return ok
      ? null
      : `count reads 10=${count}, block reads 12=${block}, notice shown=${shown}, sentence ${text === opts.exact ? "matches" : "differs"}, section names 120 V nominal=${section.includes("120 V nominal")}, 125 V=${section.includes("125 V")}`;
  } finally {
    await page.context().close();
  }
}

/** PATCH systemVoltageV and confirm it on a fresh GET; null when both succeeded. */
async function setSystemVoltage(opts: BrowserLegOpts, volts: number): Promise<LegVerdict> {
  const headers = { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` };
  const patched = await probeFetch(
    `${opts.baseUrl}${projectPath(opts.projectId)}`,
    { method: "PATCH", headers, body: JSON.stringify({ systemVoltageV: volts }) },
    { retries: 0, label: `EBATT-816 PATCH systemVoltageV ${volts}` },
  );
  if (patched.status !== 200) return `PATCH systemVoltageV ${volts}: HTTP ${patched.status} (expected 200)`;
  const read = await probeFetch(
    `${opts.baseUrl}${projectPath(opts.projectId)}`,
    { method: "GET", headers },
    { retries: 0, label: `EBATT-816 GET after PATCH ${volts}` },
  );
  if (read.status !== 200) return `GET after PATCH: HTTP ${read.status} (expected 200)`;
  let stored: unknown;
  try {
    const body = JSON.parse(read.text) as { result?: { project?: { systemVoltageV?: unknown } } };
    stored = body.result?.project?.systemVoltageV;
  } catch {
    return "GET after PATCH: body was not JSON";
  }
  return stored === volts ? null : `GET confirms systemVoltageV=${String(stored)} (expected ${volts})`;
}

/** RA-4120B2: once the two voltages agree the line is gone, while the hydrated fields stay. */
async function equalVoltageLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  const patched = await setSystemVoltage(opts, 120);
  if (patched !== null) return patched;
  const page = await openStudio(browser, opts);
  try {
    const count = await waitForValue(page, COUNT_LABEL, "10");
    const block = await waitForValue(page, BLOCK_LABEL, "12");
    // The project resolves after the form hydrates; give the notice one settle window to (not) appear.
    await page.waitForTimeout(SETTLE_MS);
    const nodes = await page.locator(NOTICE).count();
    return count && block && nodes === 0
      ? null
      : `count reads 10=${count}, block reads 12=${block}, ${nodes} notice node(s) after a settle (expected 0)`;
  } finally {
    await page.context().close();
  }
}

/**
 * Runs RA-4120B1/B2 in one Chromium; a leg that throws is that leg's FAIL. If Chromium cannot
 * start — or the probe had no project — both legs FAIL, so an opted-in run never passes without them.
 */
export async function runBrowserLegs(probe: Probe, opts: BrowserLegOpts): Promise<void> {
  if (!opts.projectId) {
    for (const id of LEG_IDS) probe.fail(id, "no project id (4120a failed)");
    return;
  }
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  } catch (err) {
    const reason = `Chromium did not start: ${errorText(err)}`;
    for (const id of LEG_IDS) probe.fail(id, reason);
    return;
  }
  try {
    await probe.leg("4120B1", () => renderedLeg(browser, opts));
    await probe.leg("4120B2", () => equalVoltageLeg(browser, opts));
  } finally {
    await browser.close();
  }
}
