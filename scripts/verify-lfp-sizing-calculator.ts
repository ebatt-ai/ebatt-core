/**
 * EBATT-914 §8.A Runtime Acceptance — the Lithium-Ion calculator path on a REAL
 * Workers preview with a real browser, not a vitest mock of the hook.
 *
 * WHY. The lithium form group and the LFP-1 result summary are rendered through
 * `dynamic(..., { ssr: false })`, so the browser-free page HTML contains neither
 * control. `lithium-sizing-calculator.test.tsx` mocks the state hook, and
 * `LithiumSizingSummary`'s unit test renders a literal result. Neither proves
 * that clicking the tile, typing the LFP-1 figures and pressing Calculate sends
 * the lithium object the route accepts and paints the engine's figures. This is
 * the drawings-500 class: green under mocks, broken at the edge.
 *
 * DEFAULT MODE (browser-free; `.github/ra-legs/4720-…` runs this in CI):
 *   RA-914a  GET /tools/ieee-485-battery-sizing returns 200 text/html, not 500.
 *
 * LITHIUM_BROWSER=1 (Tester-run; the CI job has no Chromium):
 *   RA-914b  lithium tile shows the field group at 10 %, VRLA restores the
 *            ageing field at 15 %, a typed margin survives a switch, and the
 *            ageing value is cleared on a chemistry switch.
 *   RA-914c  36 cells at 120 V (the standard list has no 115.2 V) with the row-6
 *            duty cycle sizes to 330 Ah, current-limited, racks 4/5, 0.75 C,
 *            no provisional stamp.
 *   RA-914d  the same row as VRLA at 120 V sizes to 82 Ah and shows no LFP-1
 *            summary.
 *
 * The two engine literals are checked against production (SPEC amendment C1:
 * 330 / current / racks 4–5 / 0.75 C and VRLA 82). A browser leg that reads
 * anything else points at the form or the wire body — fix the UI, never this
 * probe's literals.
 *
 * The conversion is `cellsInSeries × LITHIUM_DEFAULTS.nominalCellVoltage`
 * (engine-bridge.ts:124): 36 × 3.2 = 115.2 V, so 1.152 kW is 10 A and
 * 34.56 kW is 300 A.
 *
 * Each browser leg runs in a fresh context and a fresh `page.goto`, so a typed
 * margin and the anonymous-use counter cannot leak between legs (each leg makes
 * at most one POST). PW_CHANNEL=chrome uses system Chrome where Playwright's
 * Chromium is absent.
 *
 * Usage: BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-sizing-calculator.ts
 *        LITHIUM_BROWSER=1 BASE_URL=http://localhost:8788 npx tsx scripts/verify-lfp-sizing-calculator.ts
 */
import { createProbe, errorText, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const PAGE = "/tools/ieee-485-battery-sizing";
const BROWSER = process.env.LITHIUM_BROWSER === "1";
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;

const probe = createProbe("EBATT-914 §8.A LFP-1 calculator");

/** The Playwright page type, without importing the package at module scope. */
type BrowserPage = Awaited<
  ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>
>;

/** The tile's accessible name starts with its emoji icon, so /VRLA/ is unanchored. */
async function openTile(page: BrowserPage, name: RegExp): Promise<void> {
  await page.getByRole("button", { name }).click();
}

async function marginValue(page: BrowserPage): Promise<string> {
  return page.locator("#design-margin-input").inputValue();
}

async function ageValue(page: BrowserPage): Promise<string> {
  return page.locator("#aging-factor-input").inputValue();
}

/** Text of the headline plate that owns the `REQUIRED BATTERY CAPACITY` kicker. */
async function headlineText(page: BrowserPage): Promise<string> {
  const kicker = page.getByText("REQUIRED BATTERY CAPACITY", { exact: true });
  await kicker.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  return (await kicker.locator("xpath=..").textContent()) ?? "";
}

/** RA-914b: the chemistry-switch rules (margin, ageing, field group). */
async function legB(page: BrowserPage): Promise<LegVerdict> {
  await openTile(page, /Lithium-Ion/);
  await page.locator("#lithium-cells-in-series").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const lithiumMargin = await marginValue(page);
  if (lithiumMargin !== "10") {
    return `lithium design margin reads ${JSON.stringify(lithiumMargin)}; expected "10"`;
  }

  await openTile(page, /VRLA/);
  await page.locator("#lithium-cells-in-series").waitFor({ state: "detached", timeout: VALUE_TIMEOUT_MS });
  await page.locator("#aging-factor-input").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const vrlaMargin = await marginValue(page);
  if (vrlaMargin !== "15") {
    return `VRLA design margin reads ${JSON.stringify(vrlaMargin)}; expected "15"`;
  }

  await page.fill("#design-margin-input", "20");
  await openTile(page, /Lithium-Ion/);
  await page.locator("#lithium-cells-in-series").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const typedMargin = await marginValue(page);
  if (typedMargin !== "20") {
    return `a typed margin reads ${JSON.stringify(typedMargin)} after the switch; expected "20"`;
  }

  await openTile(page, /VRLA/);
  await page.locator("#aging-factor-input").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await page.fill("#aging-factor-input", "1.5");
  await openTile(page, /Lithium-Ion/);
  await page.locator("#aging-factor-input").waitFor({ state: "detached", timeout: VALUE_TIMEOUT_MS });
  await openTile(page, /VRLA/);
  await page.locator("#aging-factor-input").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const clearedAge = await ageValue(page);
  if (clearedAge !== "") {
    return `the ageing field reads ${JSON.stringify(clearedAge)} after a switch away and back; expected ""`;
  }
  return null;
}

/** RA-914c: 36 cells at 120 V with the row-6 duty cycle sizes to 330 Ah. */
async function legC(page: BrowserPage): Promise<LegVerdict> {
  await openTile(page, /Lithium-Ion/);
  await page.locator("#lithium-cells-in-series").waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  await page.selectOption("#voltage-select", "120");
  await page.fill("#lithium-cells-in-series", "36");
  await page.fill("#load-power-1", "1.152");
  await page.fill("#load-start-1", "0");
  await page.fill("#load-end-1", "60");
  await page.getByRole("button", { name: /Add Load/ }).click();
  await page.fill("#load-power-2", "34.56");
  await page.fill("#load-start-2", "60");
  await page.fill("#load-end-2", "61");
  await page.getByRole("button", { name: /Calculate Battery Capacity/ }).click();

  const summary = page.getByTestId("lithium-sizing-summary");
  await summary.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const headline = await headlineText(page);
  if (!headline.includes("330")) {
    return `the headline reads ${JSON.stringify(headline)}; expected it to contain "330"`;
  }
  const text = (await summary.textContent()) ?? "";
  for (const expected of [
    "LFP-2",
    "Sized by: the current limit",
    "4 required / 5 installed",
    "0.75 C",
  ]) {
    if (!text.includes(expected)) {
      return `the summary reads ${JSON.stringify(text)}; expected it to contain ${JSON.stringify(expected)}`;
    }
  }
  if (text.includes("no cold derate applied")) {
    return `the summary carries the provisional stamp; expected none at 25 °C`;
  }
  return null;
}

/** RA-914d: the same row as VRLA at 120 V sizes to 82 Ah, with no LFP-1 summary. */
async function legD(page: BrowserPage): Promise<LegVerdict> {
  await openTile(page, /VRLA/);
  await page.selectOption("#voltage-select", "120");
  await page.fill("#load-power-1", "1.2");
  await page.fill("#load-start-1", "0");
  await page.fill("#load-end-1", "60");
  await page.getByRole("button", { name: /Add Load/ }).click();
  await page.fill("#load-power-2", "36");
  await page.fill("#load-start-2", "60");
  await page.fill("#load-end-2", "61");
  await page.getByRole("button", { name: /Calculate Battery Capacity/ }).click();

  const headline = await headlineText(page);
  if (!headline.includes("82")) {
    return `the headline reads ${JSON.stringify(headline)}; expected it to contain "82"`;
  }
  const summaries = await page.getByTestId("lithium-sizing-summary").count();
  if (summaries !== 0) {
    return `the LFP-1 summary is present (${summaries}) on a VRLA result; expected 0`;
  }
  return null;
}

async function main(): Promise<void> {
  await probe.leg("914a", async (): Promise<LegVerdict> => {
    const res = await probeFetch(`${BASE_URL}${PAGE}`, {}, { label: "EBATT-914 GET calculator" });
    const contentType = res.headers.get("content-type") ?? "";
    if (res.status !== 200) return `GET ${PAGE} returned ${res.status}; expected 200`;
    if (!contentType.includes("text/html")) {
      return `content-type is ${JSON.stringify(contentType)}, not text/html`;
    }
    return null;
  });

  if (!BROWSER) {
    console.log("SKIP  RA-914b/c/d  set LITHIUM_BROWSER=1");
    return;
  }

  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  try {
    const legs: Array<[string, (page: BrowserPage) => Promise<LegVerdict>]> = [
      ["914b", legB],
      ["914c", legC],
      ["914d", legD],
    ];
    for (const [id, run] of legs) {
      await probe.leg(id, async (): Promise<LegVerdict> => {
        const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
        try {
          const page = await context.newPage();
          await page.goto(`${BASE_URL}${PAGE}`, { timeout: NAV_TIMEOUT_MS });
          return await run(page);
        } finally {
          await context.close();
        }
      });
    }
  } finally {
    await browser.close();
  }
}

main()
  .catch((err: unknown) => probe.fail("914-main", `probe aborted: ${errorText(err)}`))
  .finally(() => probe.finish());
