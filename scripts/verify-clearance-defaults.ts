/**
 * EBATT-815 §8.A Runtime Acceptance: the Design Studio's cited 100 mm rear/side default, the
 * practice-value note, the Hoppecke citation and the aisle-width field with its help line.
 *
 * A cookie-free `GET /design-studio` already server-renders the Design form (the fact
 * `scripts/verify-design-studio-runtime.ts` and `verify-dsc-demo-polish.ts` rely on), so every
 * shipped string and the two 100 mm values are asserted in the raw SSR HTML: browser-free,
 * anonymous, no writes, no seed, no session, no D1 row.
 *
 * Legs (each prints `PASS  RA-815x` / `FAIL  RA-815x`; exit 1 on any FAIL or on zero legs):
 *   815a  200 + text/html; the decoded body carries the practice-value note (case-insensitive).
 *   815b  the SSR inputs studio-rear-clearance-input and studio-side-clearance-input carry value="100".
 *   815c  the citation "Battery to wall 100 mm" and "Hoppecke" render.
 *   815d  studio-aisle-width-input exists and AISLE_HELP renders verbatim.
 *   815e  (AISLE_BROWSER=1 only; else SKIP) Chromium: fill #design-field-depth-mm 500 and read it
 *         back as "500"; fill the aisle 700 → the aisle-width-warning shows and contains 750; fill
 *         750 → the element is detached. A SKIP is never a pass (operator amendment 6).
 *
 * Falsifiability: restoring the 25 mm defaults turns RA-815b red; dropping the note turns RA-815a
 * red; dropping the citation turns RA-815c red; dropping the aisle field or its help turns RA-815d
 * red; deleting the warning call turns RA-815e red. The strings below are literal copies (a probe
 * never imports from `src/`), so a code change cannot move the goalposts.
 *
 *   BASE_URL=http://localhost:8788 npm run verify -- clearance-defaults
 *   AISLE_BROWSER=1 BASE_URL=http://localhost:8788 npm run verify -- clearance-defaults
 */
import { createProbe, type LegVerdict } from "./lib/probe-kit";
import { probeFetch } from "./lib/probe-fetch";

// Force module scope (no shared global with sibling scripts/ files).
export {};

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:8788").replace(/\/$/, "");
const STUDIO_PATH = "/design-studio";

const PRACTICE_NOTE = "Practice value; confirm against the manufacturer's installation manual.";
const CITATION = "Battery to wall 100 mm";
const CITATION_HOPPECKE = "Hoppecke";
/** Literal copy of `AISLE_HELP` in src/lib/spatial/clearance-presets.ts (amendment 5, `×` = U+00D7). */
const AISLE_HELP =
  "EN 50272-2:2001 cl. 10.4.1 gives a 600 mm escape-path minimum. Hoppecke Tab. 5-1 recommends an aisle of at least " +
  "1.5 × cell depth (citing IEC 62485-2), and EN 50272-2:2001 Note 1 recommends 1.5 × cell width or 1,200 mm. " +
  "Hoppecke's 500 mm reading is unconfirmed. These are warnings only; nothing is enforced.";
const REAR_ID = "studio-rear-clearance-input";
const SIDE_ID = "studio-side-clearance-input";
const AISLE_ID = "studio-aisle-width-input";
const DEPTH_ID = "design-field-depth-mm";
const AISLE_WARNING_SELECTOR = '[data-testid="aisle-width-warning"]';

const probe = createProbe("EBATT-815");

/**
 * Server rendering escapes `'`, `"` and `&` in text and attributes. `&amp;` is decoded LAST
 * (operator amendment 4) so a literal `&amp;#x27;` in the page cannot become an apostrophe.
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

/** The `value` attribute of an `<input>` tag, or null when it carries none. */
function inputValue(tag: string | null): string | null {
  if (tag === null) return null;
  const found = /(?:^|\s)value="([^"]*)"/.exec(tag);
  return found?.[1] ?? null;
}

interface StudioPage {
  status: number;
  contentType: string;
  html: string;
}

/** One anonymous GET /design-studio, body decoded once for every text match. */
async function fetchStudio(): Promise<StudioPage> {
  const res = await probeFetch(`${BASE_URL}${STUDIO_PATH}`, undefined, {
    label: "EBATT-815 GET /design-studio",
  });
  return {
    status: res.status,
    contentType: res.headers.get("content-type") ?? "",
    html: decodeHtml(res.text),
  };
}

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof import("@playwright/test").chromium.launch>>["newPage"]>>;

const NAV_TIMEOUT_MS = 45_000;
const VALUE_TIMEOUT_MS = 15_000;

/** RA-815e: the interactive proof of the 1.5 × depth warning, Chromium only. */
async function browserLeg(): Promise<LegVerdict> {
  const { chromium } = await import("@playwright/test");
  const browser = await chromium.launch(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {});
  let page: Page | null = null;
  try {
    page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await page.goto(`${BASE_URL}${STUDIO_PATH}`, { timeout: NAV_TIMEOUT_MS });
    await page.fill(`#${DEPTH_ID}`, "500");
    const depth = await page.locator(`#${DEPTH_ID}`).inputValue();
    if (depth !== "500") return `the depth field reads ${JSON.stringify(depth)}; expected "500"`;
    await page.fill(`#${AISLE_ID}`, "700");
    const warning = page.locator(AISLE_WARNING_SELECTOR);
    await warning.waitFor({ state: "visible", timeout: VALUE_TIMEOUT_MS });
    const text = (await warning.textContent()) ?? "";
    if (!text.includes("750")) return `the warning reads ${JSON.stringify(text)}; expected it to name 750`;
    await page.fill(`#${AISLE_ID}`, "750");
    const detached = await warning
      .waitFor({ state: "detached", timeout: VALUE_TIMEOUT_MS })
      .then(() => true, () => false);
    if (!detached) return "the warning is still shown at 750 mm";
    return null;
  } finally {
    if (page) await page.close().catch(() => undefined);
    await browser.close();
  }
}

async function main(): Promise<void> {
  const studio = await fetchStudio();

  await probe.leg("815a", async (): Promise<LegVerdict> => {
    if (studio.status !== 200) return `GET ${STUDIO_PATH} returned ${studio.status}`;
    if (!studio.contentType.includes("text/html")) {
      return `content-type is ${JSON.stringify(studio.contentType)}, not text/html`;
    }
    if (!studio.html.toLowerCase().includes(PRACTICE_NOTE.toLowerCase())) {
      return `the practice-value note ${JSON.stringify(PRACTICE_NOTE)} is absent from the SSR HTML`;
    }
    return null;
  });

  await probe.leg("815b", async (): Promise<LegVerdict> => {
    const rear = inputValue(inputTag(studio.html, REAR_ID));
    const side = inputValue(inputTag(studio.html, SIDE_ID));
    if (rear === null) return `no <input id="${REAR_ID}"> with a value attribute in the SSR HTML`;
    if (side === null) return `no <input id="${SIDE_ID}"> with a value attribute in the SSR HTML`;
    if (rear !== "100" || side !== "100") {
      return `rear=${JSON.stringify(rear)} side=${JSON.stringify(side)}; expected "100" on both`;
    }
    return null;
  });

  await probe.leg("815c", async (): Promise<LegVerdict> => {
    if (!studio.html.includes(CITATION)) return `the citation ${JSON.stringify(CITATION)} is absent`;
    if (!studio.html.includes(CITATION_HOPPECKE)) return `"Hoppecke" is absent from the SSR HTML`;
    return null;
  });

  await probe.leg("815d", async (): Promise<LegVerdict> => {
    if (inputTag(studio.html, AISLE_ID) === null) return `no <input id="${AISLE_ID}"> in the SSR HTML`;
    if (!studio.html.includes(AISLE_HELP)) {
      const start = studio.html.indexOf(AISLE_ID);
      const excerpt = start === -1 ? studio.html.slice(0, 200) : studio.html.slice(start, start + 700);
      return `AISLE_HELP is absent verbatim; aisle field excerpt: ${JSON.stringify(excerpt)}`;
    }
    return null;
  });

  if (process.env.AISLE_BROWSER === "1") {
    await probe.leg("815e", browserLeg);
  } else {
    console.log("SKIP  RA-815e  set AISLE_BROWSER=1");
  }
}

main()
  .catch((err: unknown) => probe.fail("815-main", `probe aborted: ${err instanceof Error ? err.message : String(err)}`))
  .finally(() => probe.finish());
