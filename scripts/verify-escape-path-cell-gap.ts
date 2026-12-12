/**
 * EBATT-820 §8.A Runtime Acceptance: the Design Studio's 600 mm escape-path warning
 * (EN 50272-2:2001 cl. 10.4.1), the 5 mm enclosure-VRLA cell-gap warning (cl. 10.3.1) and the
 * rewritten aisle help.
 *
 * A cookie-free `GET /design-studio` already server-renders the Design form (the fact
 * `scripts/verify-clearance-defaults.ts` relies on), so the help line and the Between Blocks
 * input are asserted in the raw SSR HTML: browser-free, anonymous, no writes, no seed, no
 * session, no D1 row.
 *
 * Legs (each prints `PASS  RA-820x` / `FAIL  RA-820x`; exit 1 on any FAIL or on zero legs):
 *   820a   200 + text/html; the decoded body carries the new AISLE_HELP verbatim (it names
 *          "10.4.1" and "nothing is enforced").
 *   820b   the same body carries id="design-field-between-blocks-mm" (the field server-renders
 *          inside the closed Clearances details).
 *   820A1  (ESCAPE_BROWSER=1 only; else SKIP) Chromium: inject the IEEE 485 hand-off (VRLA,
 *          depthMm 400) and fill the aisle 590 → the warning names 600 and 10.4.1; 600 → detached;
 *          open Clearances and fill Between Blocks 4 → the warning names 5 mm and 10.3.1; 5 →
 *          detached.
 *   820A2  (ESCAPE_BROWSER=1 only; else SKIP) a fresh page with no hand-off: empty depth and
 *          aisle 590 → the EN warning still shows (amendment 9); open Clearances, fill gap 4,
 *          read it back as "4" and confirm the aisle warning is still visible, then assert the
 *          between-blocks-warning count is 0 (unknown chemistry must not warn).
 *   820A3  (ESCAPE_BROWSER=1 only; else SKIP) Chromium: equipment mode, batteries in the equipment
 *          cabinet, gap 4 → no warning while chemistry is Unknown; VRLA warns naming 5 mm and
 *          10.3.1; VLA detaches; VRLA re-attaches; gap 5 detaches; gap 4 + untick detaches.
 *
 * A SKIP is never a pass. The strings below are literal copies (a probe never imports from `src/`),
 * so a code change cannot move the goalposts.
 *
 * Falsifiability: deleting the gap warning fails 820A1 at 4 mm; moving the EN branch after the
 * 1.5 × check makes 820a/820A1 stop naming 600; reading chemistry only from the project snapshot
 * fails 820A1 (the hand-off path); dropping the VRLA gate fails 820A2 (its page is cabinet mode by
 * default, so 4 mm would warn if unknown chemistry were treated as VRLA).
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- escape-path-cell-gap
 *   ESCAPE_BROWSER=1 PW_CHANNEL=chrome BASE_URL=http://localhost:8788 npm run verify -- escape-path-cell-gap
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";
import { equipmentModeGapLeg } from "./lib/ebatt-826-equipment-leg";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const STUDIO_PATH = "/design-studio";

/** Literal copy of `AISLE_HELP` in src/lib/spatial/clearance-presets.ts (`×` = U+00D7). */
const AISLE_HELP =
  "EN 50272-2:2001 cl. 10.4.1 gives a 600 mm escape-path minimum. Hoppecke Tab. 5-1 recommends an aisle of at least " +
  "1.5 × cell depth (citing IEC 62485-2), and EN 50272-2:2001 Note 1 recommends 1.5 × cell width or 1,200 mm. " +
  "Hoppecke's 500 mm reading is unconfirmed. These are warnings only; nothing is enforced.";
const AISLE_ID = "studio-aisle-width-input";
const GAP_ID = "design-field-between-blocks-mm";
const DEPTH_ID = "design-field-depth-mm";
const AISLE_WARNING_SELECTOR = '[data-testid="aisle-width-warning"]';
const GAP_WARNING_SELECTOR = '[data-testid="between-blocks-warning"]';
const HANDOFF_KEY = "ebatt:battery-system-send";
const HANDOFF = {
  version: 1,
  battery: { model: "RA-820 probe block", manufacturer: "RA-820", chemistry: "VRLA", capacityAh: 100,
    widthMm: 170, depthMm: 400, heightMm: 220, nominalVoltageV: 12, count: 4 },
  systemVoltageV: 48,
};

const probe = createProbe("EBATT-820");

/**
 * Server rendering escapes `'`, `"` and `&` in text and attributes. `&amp;` is decoded LAST
 * so a literal `&amp;#x27;` in the page cannot become an apostrophe.
 */
function decodeHtml(html: string): string {
  return html
    .replace(/&#x27;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");
}

/**
 * The `<input>` tag whose `id` attribute equals `id`, or null. Attributes are matched regardless
 * of order, and the leading `(?:^|\s)` stops `data-value=` (or `data-id=`) from matching.
 */
function inputTag(html: string, id: string): string | null {
  for (const match of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = match[0];
    const found = /(?:^|\s)id="([^"]*)"/.exec(tag);
    if (found?.[1] === id) return tag;
  }
  return null;
}

interface StudioPage {
  status: number;
  contentType: string;
  html: string;
}

/** One anonymous GET /design-studio, body decoded once for every text match. */
async function fetchStudio(): Promise<StudioPage> {
  const res = await probeFetch(`${BASE_URL}${STUDIO_PATH}`, undefined, {
    label: "EBATT-820 GET /design-studio",
  });
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    html: decodeHtml(res.text),
  };
}

type Browser = Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>;
type Page = Awaited<ReturnType<Browser["newPage"]>>;

const VIEW = { width: 1280, height: 800 };
const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;

/** Opens `path`, then clicks the "Design" tab when it shows (exact: "Design Room" also matches). */
async function openDesign(page: Page, path: string): Promise<void> {
  await page.goto(`${BASE_URL}${path}`, { timeout: NAV_TIMEOUT_MS });
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/** Opens the "Clearances (mm)" details so its inputs are visible. */
async function openClearances(page: Page): Promise<void> {
  await page.locator("summary", { hasText: "Clearances (mm)" }).first().click({ timeout: VALUE_TIMEOUT_MS });
}

/** Waits for a warning to detach; returns whether it did. */
async function detached(page: Page, selector: string): Promise<boolean> {
  return page.locator(selector)
    .waitFor({ state: "detached", timeout: VALUE_TIMEOUT_MS })
    .then(() => true, () => false);
}

/** RA-820A1: the hand-off path sets VRLA chemistry and a depth usable by both checks. */
async function handoffLeg(page: Page): Promise<LegVerdict> {
  await page.addInitScript(({ key, data }) => { // savedAt is the browser's clock, so the 30-min TTL holds
    sessionStorage.setItem(key, JSON.stringify({ ...data, savedAt: Date.now() }));
  }, { key: HANDOFF_KEY, data: HANDOFF });
  await openDesign(page, STUDIO_PATH);

  await page.fill(`#${AISLE_ID}`, "590");
  const aisle = page.locator(AISLE_WARNING_SELECTOR);
  await aisle.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const aisleText = (await aisle.textContent()) ?? "";
  if (!aisleText.includes("600") || !aisleText.includes("10.4.1")) {
    return `the aisle warning reads ${JSON.stringify(aisleText)}; expected it to name 600 and 10.4.1`;
  }
  await page.fill(`#${AISLE_ID}`, "600");
  if (!(await detached(page, AISLE_WARNING_SELECTOR))) return "the aisle warning is still shown at 600 mm";

  await openClearances(page);
  await page.fill(`#${GAP_ID}`, "4");
  const gap = page.locator(GAP_WARNING_SELECTOR);
  await gap.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const gapText = (await gap.textContent()) ?? "";
  if (!gapText.includes("5 mm") || !gapText.includes("10.3.1")) {
    return `the gap warning reads ${JSON.stringify(gapText)}; expected it to name 5 mm and 10.3.1`;
  }
  await page.fill(`#${GAP_ID}`, "5");
  if (!(await detached(page, GAP_WARNING_SELECTOR))) return "the gap warning is still shown at 5 mm";
  return null;
}

/** RA-820A2: no hand-off, so no chemistry is known and the gap warning must stay absent. */
async function noChemistryLeg(page: Page): Promise<LegVerdict> {
  await openDesign(page, STUDIO_PATH);
  await page.fill(`#${DEPTH_ID}`, "");
  await page.fill(`#${AISLE_ID}`, "590");
  const aisle = page.locator(AISLE_WARNING_SELECTOR);
  await aisle.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
  const aisleText = (await aisle.textContent()) ?? "";
  if (!aisleText.includes("600") || !aisleText.includes("10.4.1")) {
    return `the aisle warning reads ${JSON.stringify(aisleText)} with no depth; expected it to name 600 and 10.4.1`;
  }

  await openClearances(page);
  await page.fill(`#${GAP_ID}`, "4");
  const readBack = await page.locator(`#${GAP_ID}`).inputValue();
  if (readBack !== "4") return `the gap field reads ${JSON.stringify(readBack)}; expected "4"`;
  const aisleStillVisible = await aisle.isVisible().catch(() => false);
  if (!aisleStillVisible) return "the aisle warning vanished after typing the gap; the page did not re-render";
  const gaps = await page.locator(GAP_WARNING_SELECTOR).count();
  if (gaps !== 0) return `${gaps} between-blocks-warning element(s) rendered with unknown chemistry; expected 0`;
  return null;
}

async function browserLegs(): Promise<void> {
  let chromium: typeof import("@playwright/test").chromium;
  try {
    ({ chromium } = await import("@playwright/test"));
  } catch (error: unknown) {
    const detail = error instanceof Error ? error.message : String(error);
    probe.fail("820A1", `Chromium unavailable: ${detail}`);
    probe.fail("820A2", `Chromium unavailable: ${detail}`);
    probe.fail("820A3", `Chromium unavailable: ${detail}`);
    return;
  }
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  const viewport = { viewport: VIEW, deviceScaleFactor: 1 };
  try {
    await probe.leg("820A1", async (): Promise<LegVerdict> => {
      const context = await browser.newContext(viewport);
      const page = await context.newPage();
      try {
        return await handoffLeg(page);
      } finally {
        await context.close().catch(() => undefined);
      }
    });
    await probe.leg("820A2", async (): Promise<LegVerdict> => {
      const context = await browser.newContext(viewport);
      const page = await context.newPage();
      try {
        return await noChemistryLeg(page);
      } finally {
        await context.close().catch(() => undefined);
      }
    });
    await probe.leg("820A3", async (): Promise<LegVerdict> => {
      const context = await browser.newContext(viewport);
      const page = await context.newPage();
      try {
        return await equipmentModeGapLeg(page, BASE_URL);
      } finally {
        await context.close().catch(() => undefined);
      }
    });
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const studio = await fetchStudio();

  await probe.leg("820a", async (): Promise<LegVerdict> => {
    if (studio.status !== 200) return `GET ${STUDIO_PATH} returned ${studio.status}`;
    if (!studio.contentType.includes("text/html")) {
      return `content-type is ${JSON.stringify(studio.contentType)}, not text/html`;
    }
    if (!studio.html.includes(AISLE_HELP)) {
      const start = studio.html.indexOf(AISLE_ID);
      const excerpt = start === -1 ? studio.html.slice(0, 200) : studio.html.slice(start, start + 700);
      return `AISLE_HELP is absent verbatim; aisle field excerpt: ${JSON.stringify(excerpt)}`;
    }
    return null;
  });

  await probe.leg("820b", async (): Promise<LegVerdict> => {
    if (inputTag(studio.html, GAP_ID) === null) {
      return `no <input id="${GAP_ID}"> in the SSR HTML`;
    }
    return null;
  });

  if (process.env.ESCAPE_BROWSER === "1") {
    await browserLegs();
  } else {
    console.log("SKIP  RA-820A1  set ESCAPE_BROWSER=1");
    console.log("SKIP  RA-820A2  set ESCAPE_BROWSER=1");
    console.log("SKIP  RA-820A3  set ESCAPE_BROWSER=1");
  }
}

main()
  .catch((err: unknown) => probe.fail("820-main", `probe aborted: ${err instanceof Error ? err.message : String(err)}`))
  .finally(() => probe.finish());
