/**
 * Browser legs RA-4130B1 / B2 for the EBATT-817 §8.A probe
 * (scripts/verify-ebatt-studio-reload-notice.ts). Split out only to keep that probe under the
 * file-length cap; part of the same §8.A artefact, no other caller (the
 * scripts/lib/ebatt-816-browser-legs.ts precedent).
 *
 * Runs only under RELOAD_BROWSER=1, in Playwright Chromium (`PW_CHANNEL` fallback), because the Studio is a
 * client component whose state resolves after the project loads in the browser: the served HTML carries
 * neither the notice nor the error line. CI has no Chromium, so these legs are Tester-run.
 *   - RA-4130B1 the legacy /room-layout-3d?projectId=…&panel=drawings link is followed to /design-studio,
 *     and `[data-testid="restore-blocked-notice"]` renders exactly SAVED_DC_NOTICE on a DC-saved project.
 *   - RA-4130B2 a fresh project (room dims + the EBATT-816 10 × 12 V snapshot) is generated, then the DXF
 *     route is forced to 400: exactly one request, `[data-testid="export-dxf-error"]` has role="alert" and
 *     names HTTP 400, and the button re-enables. Red on the base ref (a non-2xx rendered nothing).
 * No network-idle wait (the Studio's blob: worker never settles); each leg awaits the node it asserts.
 */
import type { Browser, BrowserContext, Page } from "@playwright/test";
import { errorText, type LegVerdict, type Probe } from "./probe-kit";
import { probeFetch } from "./probe-fetch";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

export interface BrowserLegOpts {
  baseUrl: string;
  /** The E2E_SESSION_COOKIE value; set as the session cookie, never printed. */
  session: string;
  /** The DC-saved project RA-4130a created. */
  projectId: string;
  /** The exact DC sentence the rendered notice must carry. */
  savedDcNotice: string;
}

const WAIT_MS = 20_000;
const VIEWPORT = { width: 1280, height: 800 };
const NOTICE = '[data-testid="restore-blocked-notice"]';
const DXF_BUTTON = '[data-testid="export-dxf-button"]';
const DXF_ERROR = '[data-testid="export-dxf-error"]';
const LEG_IDS = ["4130B1", "4130B2"] as const;
const PROJECTS_PATH = "/api/v1/projects";

/**
 * The EBATT-816 snapshot literal (scripts/verify-ebatt-studio-string-voltage.ts:59-77), copied because the
 * Studio needs a complete selectedBattery to generate a layout; every key is required by
 * selectedBatterySchema / batterySnapshotSchema (`.strict()`).
 */
const SELECTED_BATTERY = {
  batteryId: null,
  userBatteryId: null,
  quantity: 10,
  seriesGroups: null,
  parallelGroups: null,
  snapshot: {
    batteryId: "ra-816-block",
    model: "RA-816 block",
    manufacturer: "RA-816",
    chemistry: "VRLA",
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 100,
    dimensionsMm: { lengthMm: 330, widthMm: 173, heightMm: 220 },
    weightKg: 31.5,
    capturedAt: "2026-11-25T00:00:00Z",
  },
};

const projectPath = (id: string): string => `${PROJECTS_PATH}/${encodeURIComponent(id)}`;

/** `result.project.id` of a create response, or "" plus the reason it failed. */
async function createProject(opts: BrowserLegOpts, name: string): Promise<{ id: string; verdict: LegVerdict }> {
  const headers = { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` };
  const created = await probeFetch(
    `${opts.baseUrl}${PROJECTS_PATH}`,
    { method: "POST", headers, body: JSON.stringify({ name }) },
    { retries: 0, label: `EBATT-817 POST project (${name})` },
  );
  if (created.status !== 201) return { id: "", verdict: `POST ${PROJECTS_PATH}: HTTP ${created.status} (expected 201)` };
  try {
    const body = JSON.parse(created.text) as { result?: { project?: { id?: unknown } } };
    const id = body.result?.project?.id;
    return typeof id === "string" && id ? { id, verdict: null } : { id: "", verdict: "POST 201 carried no project id" };
  } catch {
    return { id: "", verdict: "POST 201 body was not JSON" };
  }
}

/** PATCH a project; null when it answered 200. */
async function patchProject(opts: BrowserLegOpts, id: string, patch: unknown): Promise<LegVerdict> {
  const headers = { "content-type": "application/json", cookie: `${SESSION_CONFIG.COOKIE_NAME}=${opts.session}` };
  const patched = await probeFetch(
    `${opts.baseUrl}${projectPath(id)}`,
    { method: "PATCH", headers, body: JSON.stringify(patch) },
    { retries: 0, label: `EBATT-817 PATCH ${id}` },
  );
  return patched.status === 200 ? null : `PATCH ${projectPath(id)}: HTTP ${patched.status} (expected 200)`;
}

/** A fresh browser context carrying the session cookie. */
async function openContext(browser: Browser, opts: BrowserLegOpts): Promise<BrowserContext> {
  const context = await browser.newContext({ viewport: VIEWPORT });
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl }]);
  return context;
}

/** RA-4130B1: the legacy deep link lands on the Studio and its notice names the DC reason. */
async function renderedNoticeLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  const context = await openContext(browser, opts);
  const page: Page = await context.newPage();
  try {
    await page.goto(
      `${opts.baseUrl}/room-layout-3d?projectId=${encodeURIComponent(opts.projectId)}&panel=drawings`,
      { waitUntil: "domcontentloaded", timeout: WAIT_MS },
    );
    const landed = new URL(page.url());
    const pathOk = landed.pathname === "/design-studio";
    const panelOk = landed.searchParams.get("panel") === "drawings";
    const node = page.locator(NOTICE).first();
    const shown = await node.waitFor({ state: "visible", timeout: WAIT_MS }).then(() => true, () => false);
    const text = shown ? ((await node.textContent()) ?? "") : "";
    const role = shown ? await node.getAttribute("role") : null;
    return pathOk && panelOk && shown && role === "status" && text === opts.savedDcNotice
      ? null
      : `landed ${landed.pathname} (expected /design-studio), panel=${panelOk}, notice shown=${shown}, role=${String(role)}, sentence ${text === opts.savedDcNotice ? "matches" : "differs"}`;
  } finally {
    await context.close();
  }
}

/** RA-4130B2: a forced 400 on the DXF route renders the alert and re-enables the button. */
async function dxfErrorLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  const created = await createProject(opts, "RA-817 DXF error");
  if (created.verdict !== null) return created.verdict;
  const patched = await patchProject(opts, created.id, {
    roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
    systemVoltageV: 120,
    selectedBattery: SELECTED_BATTERY,
  });
  if (patched !== null) return patched;
  const context = await openContext(browser, opts);
  const page: Page = await context.newPage();
  try {
    await page.goto(`${opts.baseUrl}/design-studio?projectId=${encodeURIComponent(created.id)}`, {
      waitUntil: "domcontentloaded", timeout: WAIT_MS,
    });
    const design = page.getByRole("button", { name: "Design Room" });
    if ((await design.count()) > 0) await design.first().click().catch(() => undefined);
    const generate = page.getByRole("button", { name: "Generate Layout" });
    await generate.waitFor({ state: "visible", timeout: WAIT_MS });
    await generate.click();
    const dxf = page.locator(DXF_BUTTON);
    await dxf.waitFor({ state: "visible", timeout: WAIT_MS });

    let intercepted = 0;
    const envelope = { success: false, error: { type: "validation_error", message: "Forced failure (4130B2)" }, metadata: {} };
    await page.route("**/api/v1/projects/*/drawings/dxf", async (route) => {
      intercepted += 1;
      await route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify(envelope) });
    });
    await dxf.click();
    const alert = page.locator(DXF_ERROR).first();
    const shown = await alert.waitFor({ state: "visible", timeout: WAIT_MS }).then(() => true, () => false);
    const text = shown ? ((await alert.textContent()) ?? "") : "";
    const role = shown ? await alert.getAttribute("role") : null;
    const enabled = await page
      .waitForFunction(
        (selector) => {
          const el = document.querySelector(selector);
          return el instanceof HTMLButtonElement && !el.disabled;
        },
        DXF_BUTTON,
        { timeout: WAIT_MS },
      )
      .then(() => true, () => false);
    return intercepted === 1 && shown && role === "alert"
      && text.includes("DXF export failed") && text.includes("HTTP 400") && enabled
      ? null
      : `intercepted=${intercepted} (expected 1), alert shown=${shown}, role=${String(role)}, text names DXF=${text.includes("DXF export failed")}, HTTP 400=${text.includes("HTTP 400")}, button re-enabled=${enabled}`;
  } finally {
    await context.close();
  }
}

/**
 * Runs RA-4130B1/B2 in one Chromium; a leg that throws is that leg's FAIL. If Chromium cannot
 * start — or the probe had no project — both legs FAIL, so an opted-in run never passes without them.
 */
export async function runBrowserLegs(probe: Probe, opts: BrowserLegOpts): Promise<void> {
  if (!opts.projectId) {
    for (const id of LEG_IDS) probe.fail(id, "no project id (4130a failed)");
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
    await probe.leg("4130B1", () => renderedNoticeLeg(browser, opts));
    await probe.leg("4130B2", () => dxfErrorLeg(browser, opts));
  } finally {
    await browser.close();
  }
}
