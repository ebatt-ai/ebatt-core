/**
 * EBATT-907 §8.A opt-in Chromium leg `NR6-e`, part of the same artefact as
 * `scripts/verify-nr-statement-entries.ts` (precedent `scripts/lib/nr-vendor-answer-browser-leg.ts`,
 * EBATT-901). The verify script imports and calls it.
 *
 * WHAT IT PROVES. The vendor statement page is a client render, so only a browser sees it: on
 * `ra-ec907.test` with the fixture month `2026-11`, `/vendor/statements` shows the three entries
 *   NR6-e  "Engineering charge received", `q_ra907_credit`, "Engineering charge credit",
 *           `+$1,234.56`, `+$5,500.00`, `-$1,234.56` and a `Net total (AUD)` row of `+$5,500.00`.
 *
 * Host aliases map `ra-ec907.test` onto the preview's local port. A leg failure is a reason string
 * through `probe.leg`, never swallowed. CI has no Chromium, so the probe calls this only under
 * `NR6_BROWSER=1`; an import/launch failure is recorded as a FAIL of this leg, never a skip.
 */
import type { Browser } from "@playwright/test";
import { errorText, type Probe } from "./probe-kit";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { CREDIT_LINE_DESCRIPTION } from "../../src/lib/engineering-charge/copy";

const HOST = "ra-ec907.test";
const HOST_RULES = `--host-resolver-rules=MAP ${HOST} 127.0.0.1`;
const READY_TIMEOUT_MS = 30_000;
const PREVIEW_CHARS = 240;
/** The fixture month the probe seeds (November 2026), and its arbitrary amounts (R3), not prices. */
const PERIOD = "2026-11";
const ORDER_REF = "q_ra907_credit";
const AMOUNTS = ["+$1,234.56", "+$5,500.00", "-$1,234.56"];
const NET_TOTAL = "Net total (AUD)";

export interface NrStatementBrowserFixtures {
  adminSession: string;
}

/** `<origin><path>` for the fixture host on the preview's port. */
function originFor(host: string, baseUrl: string): string {
  const port = new URL(baseUrl).port;
  return port === "" ? `http://${host}` : `http://${host}:${port}`;
}

/** Flattened page text, short enough for one marker line. */
function preview(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_CHARS ? `${flat.slice(0, PREVIEW_CHARS)}…` : flat;
}

/** NR6-e: the statement page renders the three signed rows and the AUD net total. */
async function ledgerVisible(
  browser: Browser, baseUrl: string, session: string,
): Promise<string | null> {
  const origin = originFor(HOST, baseUrl);
  const context = await browser.newContext();
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: session, url: origin }]);
  try {
    const page = await context.newPage();
    await page.goto(`${origin}/vendor/statements`, { waitUntil: "load", timeout: READY_TIMEOUT_MS });
    const month = page.getByLabel("Month");
    await month.waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    if ((await month.inputValue().catch(() => "")) !== PERIOD) await month.fill(PERIOD, { timeout: READY_TIMEOUT_MS });
    await page.getByText("Engineering charge received", { exact: true }).first()
      .waitFor({ state: "visible", timeout: READY_TIMEOUT_MS });
    const text = await page.locator("body").innerText();
    for (const needle of ["Engineering charge received", ORDER_REF, CREDIT_LINE_DESCRIPTION, ...AMOUNTS, NET_TOTAL]) {
      if (!text.includes(needle)) {
        return `the statement page does not show ${JSON.stringify(needle)}: ${preview(text)}`;
      }
    }
    return null;
  } finally {
    await context.close().catch(() => undefined);
  }
}

/** Runs NR6-e through `probe.leg`; an import/launch failure records NR6-e as FAIL, never a skip. */
export async function runBrowserLegs(
  probe: Probe, baseUrl: string, fixtures: NrStatementBrowserFixtures,
): Promise<void> {
  let browser: Browser;
  try {
    const { chromium } = await import("@playwright/test");
    browser = await chromium.launch({
      ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
      args: [HOST_RULES],
    });
  } catch (err) {
    probe.fail("NR6-e", `Chromium unavailable (NR6_BROWSER=1 is set): ${errorText(err)}`);
    return;
  }
  try {
    await probe.leg("NR6-e", async () => ledgerVisible(browser, baseUrl, fixtures.adminSession));
  } finally {
    await browser.close().catch(() => undefined);
  }
}
