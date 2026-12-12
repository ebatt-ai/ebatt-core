/**
 * Browser legs RA-775B1–B6 for the EBATT-775 §8.A probe
 * (scripts/verify-ebatt-775-vendor-header.ts). Split out only to keep that probe under the
 * file-length cap; it is part of the same §8.A artefact and has no other caller (precedent
 * scripts/lib/ebatt-544-browser-leg.ts).
 *
 * Runs only under VENDOR_HEADER_BROWSER=1, in Playwright Chromium (`PW_CHANNEL=chrome` fallback),
 * because the header is client-rendered: the server HTML carries neither "Sign in" nor the vendor
 * identity, so only a browser shows what it renders once the buyer and vendor checks resolve.
 * Every locator is rooted at the page's one banner (the site <header>; page content sits in
 * <main>). Each leg gets a fresh context with a `ui` cookie and, except B3, the fixture's
 * ebatt_mfr_session cookie. No network-idle wait (operator amendment 5).
 *   - RA-775B1 ui=cosmic, 1280×800, /manufacturer/portal: identity with the email; 0 Sign in / Sign up.
 *   - RA-775B2 the same with ui=legacy.
 *   - RA-775B3 ui=cosmic, no vendor cookie: 1 Sign in, 1 Sign up, no identity (control leg).
 *   - RA-775B4 ui=cosmic, vendor cookie, `/`: Sign in, no identity, 0 vendor-check requests.
 *   - RA-775B5 ui=cosmic, 390×844: after "Open menu", #mobile-menu holds the identity, no Sign in / up.
 *   - RA-775B6 ui=legacy, 390×844: after "Toggle mobile menu", a visible identity, no Sign in / up.
 */
import type { Browser, Locator, Page } from "@playwright/test";
import { errorText, type LegVerdict, type Probe } from "./probe-kit";
import { MFR_SESSION_CONFIG } from "../../src/lib/manufacturer-auth/session";

export interface BrowserLegOpts {
  baseUrl: string;
  /** The fixture's ebatt_mfr_session value. */
  session: string;
  /** The fixture vendor user's email, which the identity must show. */
  email: string;
}

type Ui = "cosmic" | "legacy";
interface Viewport { width: number; height: number }

const WAIT_MS = 15_000;
const DESKTOP: Viewport = { width: 1280, height: 800 };
const MOBILE: Viewport = { width: 390, height: 844 };
const PORTAL = "/manufacturer/portal";
const MFR_CHECK_PATH = "/api/v1/manufacturer/auth/check";
const IDENTITY = '[data-testid="vendor-header-identity"]';

/** Opens `path` in a fresh context with the `ui` cookie and, when `withVendor`, the vendor cookie. */
async function openPage(
  browser: Browser,
  opts: BrowserLegOpts,
  ui: Ui,
  viewport: Viewport,
  withVendor: boolean,
  path: string,
  onRequest?: (pathname: string) => void,
): Promise<Page> {
  const context = await browser.newContext({ viewport });
  const cookies: { name: string; value: string; url: string }[] = [{ name: "ui", value: ui, url: opts.baseUrl }];
  if (withVendor) cookies.push({ name: MFR_SESSION_CONFIG.COOKIE_NAME, value: opts.session, url: opts.baseUrl });
  await context.addCookies(cookies);
  const page = await context.newPage();
  // Registered before goto, so a vendor check made during the first render is counted.
  if (onRequest) page.on("request", (req) => onRequest(new URL(req.url()).pathname));
  await page.goto(`${opts.baseUrl}${path}`);
  return page;
}

/** Visible links in `scope` whose accessible name is exactly `name`. */
function links(scope: Locator, name: string): Locator {
  return scope.getByRole("link", { name, exact: true });
}

/** The two buyer CTAs in `scope`: a verdict when either is present, else null. */
async function noBuyerCta(scope: Locator, where: string): Promise<LegVerdict> {
  const signIn = await links(scope, "Sign in").count();
  const signUp = await links(scope, "Sign up").count();
  return signIn === 0 && signUp === 0 ? null : `${where}: ${signIn} "Sign in" and ${signUp} "Sign up" link(s), expected 0`;
}

/** Waits for a visible identity in `scope` and checks it names the fixture email. */
async function identityShown(scope: Locator, email: string, where: string): Promise<LegVerdict> {
  const identity = scope.locator(`${IDENTITY}:visible`).first();
  await identity.waitFor({ state: "visible", timeout: WAIT_MS });
  const text = (await identity.textContent()) ?? "";
  return text.includes(email) ? null : `${where}: identity text does not contain the fixture email`;
}

/** B1/B2: a signed-in vendor on the portal sees the identity and no buyer links (desktop). */
async function desktopVendorLeg(browser: Browser, opts: BrowserLegOpts, ui: Ui): Promise<LegVerdict> {
  const page = await openPage(browser, opts, ui, DESKTOP, true, PORTAL);
  try {
    const banner = page.getByRole("banner");
    return (await identityShown(banner, opts.email, `ui=${ui} desktop`)) ?? (await noBuyerCta(banner, `ui=${ui} desktop`));
  } finally {
    await page.context().close();
  }
}

/** B3: no vendor cookie on the portal: exactly one Sign in and one Sign up, no identity. */
async function signedOutControlLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  const page = await openPage(browser, opts, "cosmic", DESKTOP, false, PORTAL);
  try {
    const banner = page.getByRole("banner");
    await links(banner, "Sign in").first().waitFor({ state: "visible", timeout: WAIT_MS });
    await links(banner, "Sign up").first().waitFor({ state: "visible", timeout: WAIT_MS });
    const signIn = await links(banner, "Sign in").count();
    const signUp = await links(banner, "Sign up").count();
    const identity = await banner.locator(IDENTITY).count();
    return signIn === 1 && signUp === 1 && identity === 0
      ? null
      : `signed-out portal: ${signIn} "Sign in", ${signUp} "Sign up", ${identity} identity, expected 1, 1, 0`;
  } finally {
    await page.context().close();
  }
}

/** B4: the vendor off the portal sees today's header and the page never asks the vendor check. */
async function offPortalLeg(browser: Browser, opts: BrowserLegOpts): Promise<LegVerdict> {
  let checks = 0;
  const page = await openPage(browser, opts, "cosmic", DESKTOP, true, "/", (pathname) => {
    if (pathname === MFR_CHECK_PATH) checks += 1;
  });
  try {
    const banner = page.getByRole("banner");
    await links(banner, "Sign in").first().waitFor({ state: "visible", timeout: WAIT_MS });
    const identity = await banner.locator(IDENTITY).count();
    return identity === 0 && checks === 0
      ? null
      : `off portal: ${identity} identity, ${checks} request(s) to ${MFR_CHECK_PATH}, expected 0 and 0`;
  } finally {
    await page.context().close();
  }
}

/**
 * B5/B6: at 390 px, open the drawer and find the identity in it with no buyer links. The identity
 * is awaited (attached; the desktop copy is display:none at this width) before the click, so the
 * drawer is not judged while both checks are still pending.
 */
async function mobileVendorLeg(browser: Browser, opts: BrowserLegOpts, ui: Ui): Promise<LegVerdict> {
  const page = await openPage(browser, opts, ui, MOBILE, true, PORTAL);
  try {
    const banner = page.getByRole("banner");
    await banner.locator(IDENTITY).first().waitFor({ state: "attached", timeout: WAIT_MS });
    const toggle = ui === "cosmic" ? "Open menu" : "Toggle mobile menu";
    await banner.getByRole("button", { name: toggle, exact: true }).click();
    const scope = ui === "cosmic" ? banner.locator("#mobile-menu") : banner;
    const where = ui === "cosmic" ? "#mobile-menu" : `ui=${ui} mobile banner`;
    return (await identityShown(scope, opts.email, where)) ?? (await noBuyerCta(scope, where));
  } finally {
    await page.context().close();
  }
}

const BROWSER_LEG_IDS = ["775B1", "775B2", "775B3", "775B4", "775B5", "775B6"] as const;

/**
 * Runs RA-775B1–B6 in one Chromium; a leg that throws is recorded as that leg's FAIL. If Chromium
 * cannot start, all six legs FAIL, so an opted-in run never passes without them.
 */
export async function runBrowserLegs(probe: Probe, opts: BrowserLegOpts): Promise<void> {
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
    await probe.leg("775B1", () => desktopVendorLeg(browser, opts, "cosmic"));
    await probe.leg("775B2", () => desktopVendorLeg(browser, opts, "legacy"));
    await probe.leg("775B3", () => signedOutControlLeg(browser, opts));
    await probe.leg("775B4", () => offPortalLeg(browser, opts));
    await probe.leg("775B5", () => mobileVendorLeg(browser, opts, "cosmic"));
    await probe.leg("775B6", () => mobileVendorLeg(browser, opts, "legacy"));
  } finally {
    await browser.close();
  }
}
