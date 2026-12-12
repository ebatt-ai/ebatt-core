/**
 * EBATT-428 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview with a REAL browser, that the paid Calculation Record states
 * energy capacity in the unit the engine actually returns (#746).
 *
 * WHY A BROWSER LEG IS NOT ENOUGH ON ITS OWN, AND WHY B1 EXISTS. The whole
 * content of #746 is a rendered string on a PDF, and `IEEE485ComplianceCert`'s
 * `@react-pdf/renderer` `<Text>` nodes never enter the DOM. The strongest
 * DOM-only assertion available — A3, "the download fires with the right
 * filename" — CANNOT DISTINGUISH THE FIXED BUILD FROM THE BROKEN ONE: the
 * download fires either way. Shipping A1-A4 alone here would be an assertion
 * that cannot fail on the thing it names, which `ebatt-422`'s header forbids
 * and SPEC §8.A-R ruled against. B1 parses the downloaded bytes with `unpdf`
 * and asserts the string itself.
 *
 *   A1 — GET /tools/ieee-485-battery-sizing is 2xx/3xx and Cosmic hydrates.
 *   A4 — non-vacuity precondition: > 500 characters of visible text render (the
 *        `ebatt-422:139-148` idiom).
 *   A2 — authed, after a real compute: the record mount is visible and
 *        "Download Calculation Record" is enabled.
 *   A3 — clicking it fires a `download` with the record's filename and the
 *        button never enters its error state. A regression guard on blob
 *        generation (the drawings-500 / #304 shape) — NOT on the label.
 *   B1 — extend A3: extract the PDF's text and assert, IN THIS ORDER,
 *        (i) liveness — non-empty text carrying the record title;
 *        (ii) ENERGY_KWH_PATTERN matches; (iii) ENERGY_WH_DEFECT_PATTERN
 *        does not.
 *
 * B1's ORDER IS MANDATORY, NOT STYLISTIC. SPEC §8.A-R: "An absence assertion
 * over an empty extraction passes trivially — that failure mode has already
 * cost this project a false green."
 *
 * `.github/workflows/e2e-runtime-browser.yml` runs this suite with
 * `continue-on-error: true` and `|| true`, and is DELIBERATELY never a required
 * status check (`:8-14`). So B1 is a real ORACLE on a real runtime — it is NOT
 * a blocking gate and must not be reported as one. The blocking coverage of the
 * same logic is `src/__tests__/reports/pdf-text-predicates.test.ts` under
 * `npm test`.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts:38`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). That guard is also what keeps `npm run test:e2e`
 * green: the DEFAULT `playwright.config.ts` matches `**\/*.spec.ts` and
 * collects this file too. A run in which every case SKIPPED is not an
 * acceptance (SPEC §9) — report skip counts from
 * `e2e-results/runtime-results.json`, not just the exit status. The filename
 * must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
// EBATT-371 Sprint 2: the shared owner of the "was the compute accepted?" verdict.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";
import {
  extractPdfText,
  normalizePdfText,
  statesEnergyInKwh,
  statesEnergyInWh,
} from "./fixtures/pdf-text";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path
// alias here, matching the ebatt-410/413/422 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { CALCULATION_RECORD_TITLE } from "../src/lib/reports/calculation-record-naming";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. The Calculation Record is mounted behind " +
  "`ieee485Result && authentication.isAuthenticated` " +
  "(CosmicIEEE485SizingCalculator.tsx:845), so A2/A3/B1 cannot run without it.";

/** User-facing strings — `IEEE485ComplianceCertDownload.tsx:66,74`. */
const CERT_LABEL = "Download Calculation Record";
const CERT_ERROR_LABEL = "Error Generating Calculation Record";
const CERT_MOUNT = "ieee485-calculation-record-mount";
const CERT_FILENAME = /^ieee485-calculation-record-\d+\.pdf$/;

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;
const SETTLE_TIMEOUT_MS = 30_000;
const CASE_TIMEOUT_MS = 120_000;

/**
 * Below this, a "does not state Wh" assertion would be passing because nothing
 * rendered — the `ebatt-422` non-vacuity idiom. The calculator's own visible
 * copy runs to several thousand characters.
 */
const MIN_RENDERED_TEXT_CHARS = 500;

/**
 * Below this, the extracted PDF text is too short to be the record. The real
 * document runs to several thousand characters across its four tables; 200 is
 * far under that and far over an empty or single-glyph extraction.
 */
const MIN_EXTRACTED_TEXT_CHARS = 200;

/**
 * The liveness anchor, DERIVED from the shipped constant so it cannot drift
 * when EBATT-424 §9's "changeable in one pass" naming decision is exercised.
 * Words are rejoined with `\s*` because where pdf.js places item boundaries is
 * a property of the font run, not of the markup.
 */
const TITLE_ANCHOR = new RegExp(
  CALCULATION_RECORD_TITLE.split(/\s+/)
    .map((word) => word.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&"))
    .join("\\s*"),
  "i",
);

// Playwright defaults `acceptDownloads` to true; pinned explicitly so A3/B1 do
// not silently depend on that default. Set HERE, not in the shared
// playwright.preview.config.ts — editing that shared config is out of scope.
test.use({ acceptDownloads: true });

/** Navigate and assert the response is not a 5xx — a route-2xx IS the first leg
 *  of §8.A (green CI ≠ live edge). */
async function gotoAndAssertOk(page: Page): Promise<void> {
  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${PAGE_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

/**
 * Drive a real single-load VRLA duty cycle. 500 W over the 0-180 min span
 * `ebatt-410`/`413` already prove the form accepts, so the record carries a
 * physically meaningful figure. The NUMBER is deliberately not pinned — that is
 * `ieee485-characterization.test.ts`'s business; this file asserts the UNIT.
 */
async function fillDutyCycle(page: Page): Promise<void> {
  await page
    .locator('input[id^="load-power-"]')
    .first()
    .fill("500", { timeout: VISIBLE_TIMEOUT_MS });
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
}

/** Seed the session cookie the Calculation Record is gated on. */
async function authenticate(
  context: BrowserContext,
  baseURL: string,
): Promise<void> {
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);
}

test("[§8.A A1] the calculator route answers on the live edge and Cosmic hydrates", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(CASE_TIMEOUT_MS);

  await gotoAndAssertOk(page);
  await expect(page.locator("html")).toHaveAttribute("data-ui", "cosmic");
});

test("[§8.A A4] the page renders enough text for an absence assertion to mean anything", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(CASE_TIMEOUT_MS);

  await gotoAndAssertOk(page);
  // Wait for the ssr:false chunk before scraping, or the measurement is of the
  // pre-hydration shell and proves nothing.
  await expect(
    page.getByRole("button", { name: "Calculate Battery Capacity" }),
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const rendered = await page.locator("body").innerText();
  expect(
    rendered.length,
    `the page rendered only ${rendered.length} characters, so any "does not ` +
      'state Wh" assertion made against this runtime would pass vacuously. ' +
      "The variant did not hydrate — that is the failure, not the absence.",
  ).toBeGreaterThan(MIN_RENDERED_TEXT_CHARS);
});

test("[§8.A A2] authed: the Calculation Record mounts and its download is enabled", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(CASE_TIMEOUT_MS);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await authenticate(context, baseURL);
  await gotoAndAssertOk(page);
  await fillDutyCycle(page);
  await clickCalculateAndAssertAccepted(page);

  await expect(page.getByTestId(CERT_MOUNT)).toBeVisible({
    timeout: VISIBLE_TIMEOUT_MS,
  });

  // PDFDownloadLink renders the button DISABLED, labelled "Generating
  // Calculation Record...", until the blob is ready
  // (IEEE485ComplianceCertDownload.tsx:66,74) — so waiting for the ENABLED
  // final label is what keeps A3/B1's click from racing the client-side render.
  const certButton = page.getByRole("button", { name: CERT_LABEL });
  await expect(certButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(
    certButton,
    "the Calculation Record button never became enabled — either the session " +
      "cookie was not accepted by the edge, or the client-side @react-pdf " +
      "render never completed on the real bundle (the drawings-500 / #304 shape)",
  ).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });
});

test("[§8.A A3+B1] authed: the downloaded PDF states energy capacity in kWh, not Wh", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(CASE_TIMEOUT_MS);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await authenticate(context, baseURL);
  await gotoAndAssertOk(page);
  await fillDutyCycle(page);
  await clickCalculateAndAssertAccepted(page);

  const certButton = page.getByRole("button", { name: CERT_LABEL });
  await expect(certButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(certButton).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  // ── A3: the blob really generates and really downloads ──────────────────
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    certButton.click(),
  ]);

  expect(
    download.suggestedFilename(),
    "the download fired but not with the Calculation Record's filename",
  ).toMatch(CERT_FILENAME);

  // The client-side render must not have failed on the real bundle.
  await expect(page.getByText(CERT_ERROR_LABEL)).toHaveCount(0);

  // ── B1 (i): LIVENESS, before any absence assertion ──────────────────────
  const raw = await extractPdfText(download);
  const text = normalizePdfText(raw);

  expect(
    text.length,
    `unpdf extracted only ${text.length} characters from ` +
      `"${download.suggestedFilename()}". THE EXTRACTOR FAILED — this says ` +
      "nothing about the rendered unit. Do not read the absence leg below as " +
      "a pass (SPEC §8.A-R).",
  ).toBeGreaterThan(MIN_EXTRACTED_TEXT_CHARS);

  expect(
    text,
    "the extracted text does not carry the Calculation Record title " +
      `(${JSON.stringify(CALCULATION_RECORD_TITLE)}), so the bytes parsed are ` +
      "not this document and the assertions below would be about the wrong " +
      `file. Got: ${JSON.stringify(text.slice(0, 300))}`,
  ).toMatch(TITLE_ANCHOR);

  // ── B1 (ii): the corrected unit is present ──────────────────────────────
  expect(
    statesEnergyInKwh(text),
    "the Calculation Record does NOT state energy capacity in kWh. The engine " +
      "returns kilowatt-hours (engine-ieee485.ts:337-338 divides by 1000), so " +
      "this is the #746 defect on the paid deliverable, or the row was " +
      `removed. Extracted: ${JSON.stringify(text.slice(0, 600))}`,
  ).toBe(true);

  // ── B1 (iii): the defect label is absent ────────────────────────────────
  expect(
    statesEnergyInWh(text),
    "the Calculation Record still carries the #746 watt-hour label on the " +
      "Energy Capacity row — a 1000x unit error on a paid document. " +
      `Extracted: ${JSON.stringify(text.slice(0, 600))}`,
  ).toBe(false);
});
