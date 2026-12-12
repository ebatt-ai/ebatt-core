/**
 * EBATT-899 §8.A opt-in Chromium legs `BS-UI-B1`, `BS-UI-B2` and `BS-UI-B3`, part of the same
 * artefact as `scripts/verify-bs-credit-waiver-ui.ts` (precedent
 * `scripts/lib/ebatt-560-activation-browser-leg.ts`).
 *
 * WHAT IT PROVES. The waived tier modal and the setting-off/default modal are client renders, so
 * only a browser sees them:
 *   BS-UI-B1  on the `ra-bs-ui.test` fixture the H2 page's modal shows S-14, offers no
 *             `Buy Credits`/`Buy More Credits`, selects the Submission Report at 0 credits and
 *             enables `Download Report`.
 *   BS-UI-B2  on the same fixture the account menu has no `Credits` menuitem (Sign out present)
 *             and the mobile drawer has no `a[href="/credits"]`.
 *   BS-UI-B3  on `kereru.example` and `ebatt.ai` the same modal shows `Costs 1 Credit` and
 *             `Buy Credits — from $49`, and `Download Report` stays disabled at 0 credits.
 *
 * REACHING THE MODAL (EBATT-899 Sprint 2 repair). The H2 Download button only renders after a
 * calculation and inside the collapsed `Calculation Results` accordion, and a fixture-host
 * calculation POST is 403'd by the Host/Origin guard. So before navigation each page intercepts
 * `POST /api/v1/calculate/h2-venting` with a canned result, types in the first number input, and
 * expands `Calculation Results`. The modal stays the real client render; no fixture tenant row is
 * written for the control hosts.
 *
 * ISOLATION. A fresh context per site, with the site's fixture session cookie and `ui=legacy`
 * (the cosmic H2 shell hides Download PDF until a calculation runs; the legacy shell renders it
 * once hydrated). B2 instead uses the default cosmic shell, because the account menu and the
 * `#mobile-menu` drawer it asserts live in `CosmicHeader`. Host aliases map all three fixture
 * hosts onto the preview's local port. A leg failure is returned as a reason string through
 * `probe.leg`, never swallowed. CI has no Chromium, so the probe calls this only under
 * `WAIVER_UI_BROWSER=1`; an import/launch failure is recorded as a FAIL of every leg, never a skip.
 */
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { errorText, type Probe } from "./probe-kit";
import { SESSION_CONFIG } from "../../src/lib/auth/types";

const H2_PATH = "/tools/hydrogen-venting-calculator";
const HOST_RULES =
  "--host-resolver-rules=MAP ra-bs-ui.test 127.0.0.1, MAP kereru.example 127.0.0.1, MAP ebatt.ai 127.0.0.1";
const READY_TIMEOUT_MS = 20_000;
/** How long the download button may take to settle after the tier click. */
const SETTLE_TIMEOUT_MS = 3_000;
const SETTLE_POLL_MS = 100;
const PREVIEW_CHARS = 240;

const S14 = "No charge on this site";
const COST_ONE = "Costs 1 Credit";
const BUY_FROM = "Buy Credits — from $49";

/** A canned EN 50272-2 result, so the fixture-page calculation never hits the Host/Origin guard. */
const INTERCEPTED_RESULT = {
  success: true,
  result: {
    hydrogenProduction: 0.001234,
    ventilationFlow: 12.345,
    apertureAreaStandard: 150,
    apertureAreaEnhanced: 150,
    equivalentDiameter: 13.8,
    safetyDistanceMm: 300,
    airChangesPerHour: 0.21,
    gasEvolutionCurrent: 1.234,
    recommendations: [],
    complianceNotes: [],
    warnings: [],
  },
  metadata: {
    standard: "EN 50272-2",
    apiVersion: "v1",
    calculatedAt: "2026-01-01T00:00:00.000Z",
    responseTimeMs: 1,
    requestId: "ra-bs-ui",
  },
};

/** What a fixture site browses: the host to open and the session id its cookie carries. */
export interface BrowserSite {
  host: string;
  session: string;
}

/** The three seeded sites the two legs browse. */
export interface WaiverBrowserFixtures {
  waived: BrowserSite;
  kereru: BrowserSite;
  ebatt: BrowserSite;
}

/** `<origin><path>` for a fixture host on the preview's port. */
function originFor(host: string, baseUrl: string): string {
  const port = new URL(baseUrl).port;
  return port === "" ? `http://${host}` : `http://${host}:${port}`;
}

/** Flattened page text, short enough for one marker line. */
function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** Polls `isEnabled()` so a React state settle cannot race the assertion. */
async function becomesEnabled(page: Page, locator: Locator, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    if (await locator.isEnabled().catch(() => false)) return true;
    if (Date.now() >= deadline) return false;
    await page.waitForTimeout(SETTLE_POLL_MS);
  }
}

/** A fresh context with the site's session and, for the modal legs, the `ui=legacy` cookie. */
async function openContext(
  browser: Browser,
  origin: string,
  session: string,
  legacy = true,
): Promise<BrowserContext> {
  const context = await browser.newContext();
  const cookies: { name: string; value: string; url: string }[] = [
    { name: SESSION_CONFIG.COOKIE_NAME, value: session, url: origin },
  ];
  if (legacy) cookies.push({ name: "ui", value: "legacy", url: origin });
  await context.addCookies(cookies);
  return context;
}

/** Opens the H2 page and the tier modal, returning the visible dialog. */
async function openModal(context: BrowserContext, origin: string): Promise<{ page: Page; dialog: Locator }> {
  const page = await context.newPage();
  // Keep the calculation server-side out of this leg: a fixture-host POST is 403'd by the
  // Host/Origin guard. Route before navigation so the page's first debounced request is answered.
  await page.route("**/api/v1/calculate/h2-venting", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(INTERCEPTED_RESULT),
    }),
  );
  await page.goto(`${origin}${H2_PATH}`, { waitUntil: "load", timeout: READY_TIMEOUT_MS });
  // One interaction fires `hasUserInteracted`; the first number input is Number of Cells in the
  // Battery accordion, which starts expanded (the NumberInput label has no htmlFor).
  await page.locator('input[type="number"]').first().fill("25", { timeout: READY_TIMEOUT_MS });
  // The Results accordion starts collapsed, so open it, then wait for the action button.
  await page.getByRole("button", { name: /Calculation Results/i }).click({ timeout: READY_TIMEOUT_MS });
  await page
    .getByRole("button", { name: /Download PDF Report/i })
    .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  await page.getByRole("button", { name: /Download PDF Report/i }).click({ timeout: READY_TIMEOUT_MS });
  const dialog = page.getByRole("dialog");
  await dialog.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
  return { page, dialog };
}

/** BS-UI-B1: the waived modal shows S-14, no purchase affordance, and a usable submission tier. */
async function waivedModal(browser: Browser, baseUrl: string, site: BrowserSite): Promise<string | null> {
  const origin = originFor(site.host, baseUrl);
  const context = await openContext(browser, origin, site.session);
  try {
    const { page, dialog } = await openModal(context, origin);
    const text = await dialog.innerText();
    if (!text.includes(S14)) return `waived modal does not show ${JSON.stringify(S14)}: ${preview(text)}`;
    if (text.includes("Buy Credits")) return `waived modal shows "Buy Credits": ${preview(text)}`;
    if (text.includes("Buy More Credits")) return `waived modal shows "Buy More Credits": ${preview(text)}`;

    await dialog.getByText("Submission Report", { exact: true }).click();
    const download = dialog.getByRole("button", { name: /Download Report/i });
    if (!(await becomesEnabled(page, download, SETTLE_TIMEOUT_MS))) {
      return `Download Report stayed disabled after selecting Submission Report at 0 credits: ${preview(await dialog.innerText())}`;
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** BS-UI-B3: one setting-off/default site keeps today's prices and the disabled submission tier. */
async function controlModal(browser: Browser, baseUrl: string, site: BrowserSite): Promise<string | null> {
  const origin = originFor(site.host, baseUrl);
  const context = await openContext(browser, origin, site.session);
  try {
    const { page, dialog } = await openModal(context, origin);
    const text = await dialog.innerText();
    if (!text.includes(COST_ONE)) return `${site.host} modal does not show ${JSON.stringify(COST_ONE)}: ${preview(text)}`;
    if (!text.includes(BUY_FROM)) return `${site.host} modal does not show ${JSON.stringify(BUY_FROM)}: ${preview(text)}`;

    await dialog.getByText("Submission Report", { exact: true }).click();
    await page.waitForTimeout(SETTLE_POLL_MS);
    if (await dialog.getByRole("button", { name: /Download Report/i }).isEnabled()) {
      return `${site.host}: Download Report enabled for a 0-credit submission tier: ${preview(await dialog.innerText())}`;
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/**
 * BS-UI-B2: the waived site's account menu and mobile drawer carry no Credits link, while the
 * account menu keeps Sign out.
 */
async function creditsLinksAbsent(browser: Browser, baseUrl: string, site: BrowserSite): Promise<string | null> {
  const origin = originFor(site.host, baseUrl);
  // B2 exercises CosmicHeader (the account menu and the #mobile-menu drawer), so it uses the
  // default cosmic shell rather than the ui=legacy cookie the tier-modal legs need.
  const context = await openContext(browser, origin, site.session, false);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}${H2_PATH}`, { waitUntil: "load", timeout: READY_TIMEOUT_MS });

    const accountTrigger = page.getByRole("button", { name: /account menu/i });
    await accountTrigger.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    await accountTrigger.click({ timeout: READY_TIMEOUT_MS });
    const creditsItem = page.getByRole("menuitem", { name: "Credits" });
    if ((await creditsItem.count()) !== 0) {
      return `account menu still shows a Credits menuitem: ${preview(await page.getByRole("menu").innerText())}`;
    }
    if (!(await page.getByRole("menuitem", { name: "Sign out" }).isVisible())) {
      return "account menu has no visible Sign out menuitem";
    }

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole("button", { name: "Open menu" }).click({ timeout: READY_TIMEOUT_MS });
    const drawer = page.locator("#mobile-menu");
    await drawer.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const drawerCredits = await drawer.locator('a[href="/credits"]').count();
    if (drawerCredits !== 0) return `mobile drawer still shows ${drawerCredits} /credits link(s)`;
    if (!(await drawer.getByRole("button", { name: "Sign out" }).isVisible())) {
      return "mobile drawer has no visible Sign out button";
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/**
 * Runs every browser leg through `probe.leg`. An import/launch failure records B1, B2 and B3 as
 * FAIL with the launch error; it never skips.
 */
export async function runBrowserLegs(
  probe: Probe,
  baseUrl: string,
  fixtures: WaiverBrowserFixtures,
): Promise<void> {
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch({
      ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      args: [HOST_RULES],
    });
  } catch (err) {
    const detail = `Chromium unavailable (WAIVER_UI_BROWSER=1 is set): ${errorText(err)}`;
    probe.fail("BS-UI-B1", detail);
    probe.fail("BS-UI-B2", detail);
    probe.fail("BS-UI-B3", detail);
    return;
  }
  try {
    await probe.leg("BS-UI-B1", () => waivedModal(browser, baseUrl, fixtures.waived));
    await probe.leg("BS-UI-B2", () => creditsLinksAbsent(browser, baseUrl, fixtures.waived));
    await probe.leg("BS-UI-B3", async () => {
      const kereru = await controlModal(browser, baseUrl, fixtures.kereru);
      if (kereru !== null) return `kereru: ${kereru}`;
      return controlModal(browser, baseUrl, fixtures.ebatt);
    });
  } finally {
    await browser.close().catch(() => undefined);
  }
}
