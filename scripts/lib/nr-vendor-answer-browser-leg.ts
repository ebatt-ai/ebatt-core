/**
 * EBATT-901 §8.A opt-in Chromium legs `NR2-B1`, `NR2-B2` and `NR2-B3`, part of the same artefact
 * as `scripts/verify-nr-vendor-answer.ts` (precedent `scripts/lib/bs-credit-waiver-ui-browser-leg.ts`,
 * EBATT-899). A7: its own capped file; the verify script imports and calls it.
 *
 * WHAT IT PROVES. The vendor panel and defaults page are client renders, so only a browser sees them:
 *   NR2-B1  on `ra-ec902.test`, `/seller/rfqs/{rfq1}/quote` shows the V-1 heading and V-13
 *           no-share line (the charge legA left `offered`).
 *   NR2-B2  on the same host, `/seller/rfqs/{rfq3}/quote` pre-fills the V-3 charge input with
 *           `4321.00` and the currency select with `AUD` from the default legF wrote (the charge
 *           legD left `requested`).
 *   NR2-B3  on the same host, `/seller/engineering-charge` shows V-14/V-15 and legF's
 *           `4321.00`/`AUD` default, saves `7654.32`, and the reload shows `7654.32` (runs after
 *           B2, which expects the old default).
 *
 * Host aliases map `ra-ec902.test` onto the preview's local port. A leg failure is a reason string
 * through `probe.leg`, never swallowed. CI has no Chromium, so the probe calls this only under
 * `NR2_BROWSER=1`; an import/launch failure is recorded as a FAIL of the browser legs, never a skip.
 */
import type { Browser, BrowserContext, Locator, Page } from "@playwright/test";
import { request as httpRequest } from "node:http";
import { errorText, type Probe } from "./probe-kit";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { VENDOR_COPY } from "../../src/lib/engineering-charge/copy";

const HOST = "ra-ec902.test";
const HOST_RULES = `--host-resolver-rules=MAP ${HOST} 127.0.0.1`;
const READY_TIMEOUT_MS = 20_000;
const POLL_MS = 100;
const HTTP_OK = 200;
/** The tenant's canonical origin that the session-auth Origin gate always allows. */
const ALLOWED_ORIGIN = `https://www.${HOST}`;
/** legF's arbitrary fixture default (`DEFAULT_AMOUNT_MINOR = 432100`), not a price. */
const DEFAULT_AMOUNT_TEXT = "4321.00";
const DEFAULT_CURRENCY = "AUD";
/** The spec's arbitrary `DEFAULT_SAVED_MINOR = 765432` (A$7,654.32), not a price. */
const DEFAULT_SAVED_TEXT = "7654.32";
const PREVIEW_CHARS = 240;

/** The fixture session, the two RFQs whose charges legA/legD left offered/requested, and the site. */
export interface NrVendorBrowserFixtures {
  adminSession: string;
  rfqOffered: string | null;
  rfqRequested: string | null;
  siteDisplayName: string;
}

/** `<origin><path>` for the fixture host on the preview's port. */
function originFor(host: string, baseUrl: string): string {
  const port = new URL(baseUrl).port;
  return port === "" ? `http://${host}` : `http://${host}:${port}`;
}

interface ForwardedPut {
  status: number;
  contentType: string;
  body: string;
}

/**
 * The preview serves the fixture host as `http://ra-ec902.test:<port>`, which the session-auth
 * Origin gate rejects (it allows the tenant's canonical https origins only). Chromium re-derives
 * `Origin` for a fetch even through `route.continue`, and `route.fetch` resolves DNS in Node where
 * the Chromium-only `--host-resolver-rules` alias does not exist. So forward this one Save over
 * Node HTTP with the canonical allowed Origin, keeping the page's cookie and JSON body; the leg
 * still exercises Save → API → D1 → reload, and the gate itself is pinned by its own unit tests.
 */
function forwardDefaultsPut(
  baseUrl: string,
  path: string,
  requestHeaders: Record<string, string>,
  payload: string,
): Promise<ForwardedPut> {
  const base = new URL(baseUrl);
  const port = base.port === "" ? 80 : Number(base.port);
  const headers: Record<string, string> = {};
  for (const [name, value] of Object.entries(requestHeaders)) {
    if (["host", "origin", "content-length", "accept-encoding"].includes(name)) continue;
    headers[name] = value;
  }
  headers.host = HOST;
  headers.origin = ALLOWED_ORIGIN;
  headers["content-length"] = String(Buffer.byteLength(payload));
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { hostname: base.hostname, port, path, method: "PUT", headers },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("error", reject);
        response.on("end", () => resolve({
          status: response.statusCode ?? 0,
          contentType: String(response.headers["content-type"] ?? "application/json"),
          body: Buffer.concat(chunks).toString("utf8"),
        }));
      },
    );
    request.on("error", reject);
    request.end(payload);
  });
}

/** Flattened page text, short enough for one marker line. */
function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** A fresh context with the admin fixture's session cookie. */
async function openContext(browser: Browser, origin: string, session: string): Promise<BrowserContext> {
  const context = await browser.newContext();
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: session, url: origin }]);
  return context;
}

/** NR2-B1: the seller quote page renders the engineering-charge heading and no-share line. */
async function panelVisible(browser: Browser, baseUrl: string, session: string, rfqId: string): Promise<string | null> {
  const origin = originFor(HOST, baseUrl);
  const context = await openContext(browser, origin, session);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/seller/rfqs/${encodeURIComponent(rfqId)}/quote`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    await page.getByRole("heading", { name: VENDOR_COPY.heading, exact: true })
      .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const text = await page.locator("body").innerText();
    if (!text.includes(VENDOR_COPY.noShare)) {
      return `seller quote page does not show V-13 ${JSON.stringify(VENDOR_COPY.noShare)}: ${preview(text)}`;
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** NR2-B2: the form pre-fills legF's site default once its GET resolves after hydration. */
async function defaultsPrefilled(browser: Browser, baseUrl: string, session: string, rfqId: string): Promise<string | null> {
  const origin = originFor(HOST, baseUrl);
  const context = await openContext(browser, origin, session);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/seller/rfqs/${encodeURIComponent(rfqId)}/quote`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    // `exact` matters: the default substring match also hits the V-4 terms textarea whose label
    // contains "charge", and the section's `Engineering charge` aria-label, so the locator is
    // ambiguous and `inputValue` throws a strict-mode violation (EBATT-901 review, finding 1).
    const amount = page.getByLabel(VENDOR_COPY.chargeLabel, { exact: true });
    const currency = page.getByLabel(VENDOR_COPY.currencyLabel, { exact: true });
    const deadline = Date.now() + READY_TIMEOUT_MS;
    let amountCount = 0;
    let currencyCount = 0;
    for (;;) {
      amountCount = await amount.count();
      currencyCount = await currency.count();
      if (amountCount === 1 && currencyCount === 1) {
        const amountValue = await amount.inputValue({ timeout: POLL_MS }).catch(() => "");
        const currencyValue = await currency.inputValue({ timeout: POLL_MS }).catch(() => "");
        if (amountValue === DEFAULT_AMOUNT_TEXT && currencyValue === DEFAULT_CURRENCY) return null;
        if (Date.now() >= deadline) {
          return `form not pre-filled: charge=${JSON.stringify(amountValue)} currency=${JSON.stringify(currencyValue)} after ${READY_TIMEOUT_MS}ms`;
        }
      } else if (Date.now() >= deadline) {
        // Report the match counts rather than timing out silently: an ambiguous locator used to
        // be swallowed by the read's catch and surface only as "form not pre-filled".
        return `form not shown: ${VENDOR_COPY.chargeLabel} matched ${amountCount} elements, ${VENDOR_COPY.currencyLabel} matched ${currencyCount} elements after ${READY_TIMEOUT_MS}ms`;
      }
      await page.waitForTimeout(POLL_MS);
    }
  } finally {
    await context.close().catch(() => undefined);
  }
}

/**
 * Bounded-poll the charge/currency fields until they read `expected`/`AUD`, or return the actual
 * values on timeout. `exact` on the labels matters here for the same reason as B2: the V-14
 * heading and the V-4 terms copy also contain "charge".
 */
async function pollChargeFields(
  page: Page,
  amount: Locator,
  currency: Locator,
  expected: string,
): Promise<string | null> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  for (;;) {
    const amountCount = await amount.count();
    const currencyCount = await currency.count();
    if (amountCount === 1 && currencyCount === 1) {
      const amountValue = await amount.inputValue({ timeout: POLL_MS }).catch(() => "");
      const currencyValue = await currency.inputValue({ timeout: POLL_MS }).catch(() => "");
      if (amountValue === expected && currencyValue === DEFAULT_CURRENCY) return null;
      if (Date.now() >= deadline) {
        return `defaults page shows charge=${JSON.stringify(amountValue)} currency=${JSON.stringify(currencyValue)}, expected ${JSON.stringify(expected)}/${JSON.stringify(DEFAULT_CURRENCY)} after ${READY_TIMEOUT_MS}ms`;
      }
    } else if (Date.now() >= deadline) {
      return `defaults page fields not shown: ${VENDOR_COPY.chargeLabel} matched ${amountCount}, ${VENDOR_COPY.currencyLabel} matched ${currencyCount} after ${READY_TIMEOUT_MS}ms`;
    }
    await page.waitForTimeout(POLL_MS);
  }
}

/** NR2-B3: the defaults page shows legF's default, saves 7654.32, and a reload shows it persisted. */
async function defaultsSaved(
  browser: Browser,
  baseUrl: string,
  session: string,
  siteDisplayName: string,
): Promise<string | null> {
  const origin = originFor(HOST, baseUrl);
  const context = await openContext(browser, origin, session);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/seller/engineering-charge`, {
      waitUntil: "load", timeout: READY_TIMEOUT_MS,
    });
    const heading = page.getByRole("heading", {
      name: VENDOR_COPY.defaultsHeading(siteDisplayName), exact: true,
    });
    await heading.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const text = await page.locator("body").innerText();
    if (!text.includes(VENDOR_COPY.defaultsHelp)) {
      return `defaults page does not show V-15 ${JSON.stringify(VENDOR_COPY.defaultsHelp)}: ${preview(text)}`;
    }
    const amount = page.getByLabel(VENDOR_COPY.chargeLabel, { exact: true });
    const currency = page.getByLabel(VENDOR_COPY.currencyLabel, { exact: true });
    const prefill = await pollChargeFields(page, amount, currency, DEFAULT_AMOUNT_TEXT);
    if (prefill !== null) return prefill;
    await amount.fill(DEFAULT_SAVED_TEXT, { timeout: READY_TIMEOUT_MS });
    const save = page.getByRole("button", { name: "Save", exact: true });
    // The preview serves the fixture host on http://ra-ec902.test:<port>, which is not one of the
    // tenant's production origins, so the session-auth Origin gate (`auth-middleware.ts`) rejects
    // the Save's browser Origin with 403 and nothing persists. Forward that one PUT with the
    // canonical allowed Origin (see `forwardDefaultsPut`) so this leg exercises Save → D1 → reload.
    await page.route(`${origin}/api/v1/engineering-charges/defaults`, async (route) => {
      const request = route.request();
      if (request.method() !== "PUT") {
        await route.continue();
        return;
      }
      const url = new URL(request.url());
      try {
        const response = await forwardDefaultsPut(
          baseUrl, `${url.pathname}${url.search}`, request.headers(), request.postData() ?? "",
        );
        await route.fulfill({
          status: response.status,
          headers: { "content-type": response.contentType },
          body: response.body,
        });
      } catch (error) {
        await route.fulfill({
          status: 599,
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ error: errorText(error) }),
        });
      }
    });
    // Wait for the PUT response before reloading: the input already holds the typed text, so the
    // reload would otherwise race the write and read legF's old default.
    const put = page.waitForResponse(
      (res) => res.url().endsWith("/api/v1/engineering-charges/defaults")
        && res.request().method() === "PUT",
      { timeout: READY_TIMEOUT_MS },
    );
    await save.click({ timeout: READY_TIMEOUT_MS });
    const putResponse = await put;
    if (putResponse.status() !== HTTP_OK) {
      return `defaults Save returned HTTP ${putResponse.status()}: ${preview(await putResponse.text().catch(() => ""))}`;
    }
    const saved = await pollChargeFields(page, amount, currency, DEFAULT_SAVED_TEXT);
    if (saved !== null) return saved;
    await page.reload({ waitUntil: "load", timeout: READY_TIMEOUT_MS });
    await heading.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    // Await the poll: a bare `return pollChargeFields(...)` lets `finally` close the context as soon
    // as the promise is created, so the post-reload assertion dies on a closed page.
    return await pollChargeFields(page, amount, currency, DEFAULT_SAVED_TEXT);
  } finally {
    await context.close().catch(() => undefined);
  }
}

/**
 * Runs the three browser legs through `probe.leg`. An import/launch failure records B1, B2 and B3
 * as FAIL with the launch error; it never skips. B3 runs after B2, which expects legF's default.
 */
export async function runBrowserLegs(
  probe: Probe,
  baseUrl: string,
  fixtures: NrVendorBrowserFixtures,
): Promise<void> {
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch({
      ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      args: [HOST_RULES],
    });
  } catch (err) {
    const detail = `Chromium unavailable (NR2_BROWSER=1 is set): ${errorText(err)}`;
    probe.fail("NR2-B1", detail);
    probe.fail("NR2-B2", detail);
    probe.fail("NR2-B3", detail);
    return;
  }
  try {
    await probe.leg("NR2-B1", async () =>
      fixtures.rfqOffered === null
        ? "leg a did not run"
        : panelVisible(browser, baseUrl, fixtures.adminSession, fixtures.rfqOffered),
    );
    await probe.leg("NR2-B2", async () =>
      fixtures.rfqRequested === null
        ? "leg d did not run"
        : defaultsPrefilled(browser, baseUrl, fixtures.adminSession, fixtures.rfqRequested),
    );
    await probe.leg("NR2-B3", async () =>
      defaultsSaved(browser, baseUrl, fixtures.adminSession, fixtures.siteDisplayName),
    );
  } finally {
    await browser.close().catch(() => undefined);
  }
}
