/**
 * EBATT-724 (MT_DV_S8; DV-3, DV-13) §8.A runtime acceptance — Sprint 2's screen test.
 *
 * Proves on a REAL Workers preview (not a vitest mock) that both IEEE 485
 * calculators render the capacity-rating-basis block from the result's
 * `capacityRatingBasis` field, with the sentence A3 (operator, 2026-11-16) selects:
 * case C takes the table-only (A3 (i)) branch, case L the no-voltage branch.
 *
 * WHY THIS FILE HAS TO EXIST. Both calculators arrive through
 * `dynamic(..., { ssr: false })`, so NOTHING this block renders is in the server
 * HTML a `curl` would fetch; the absence of the block in that HTML is meaningless
 * in either direction. The artefact therefore has to be a browser run, collected by
 * filename (`playwright.preview.config.ts`) with no `.github/ra-legs/` file and no
 * workflow/package.json edit.
 *
 * ─── CI POSTURE — READ BEFORE QUOTING A PASS ───────────────────────────────
 *
 * `.github/workflows/e2e-runtime-browser.yml` is path-filtered and its Playwright
 * step ends in `|| true`, so a red run here turns no job red. **A reviewed local
 * "2 passed" from a Workers preview is the only acceptance evidence.** The API-side
 * field is already proven by Sprint 1's probe (`.github/ra-legs/2900-…`), so the DOM
 * assertions below are the only new coverage.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set by
 * `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). **A run where both cases SKIPPED is NOT an acceptance**
 * — the report must read "2 passed", not "2 skipped".
 *
 * One compute per case in its own fresh per-test context, inside the 3-per-anon-jar
 * budget (`ANON_CALC_FREE_USES_BY_SCOPE.ieee485 === 3`); `retries: 0`, so a re-run
 * of the file needs no quota reset.
 *
 * Scope every DOM assertion to the block's `data-testid` nodes — never bare page
 * text (the same sentence vocabulary appears in the engine's `complianceNotes`).
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import {
  IEEE485_CALC_PATH,
  clickCalculateAndAssertAccepted,
} from "./fixtures/ieee485-compute";
import { extractPdfText, normalizePdfText } from "./fixtures/pdf-text";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-440 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

// Case P clicks through the PDF download flow; harmless for cases C and L.
test.use({ acceptDownloads: true });

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

const AUTH_SKIP_REASON =
  "requires a seeded session cookie — set E2E_SESSION_COOKIE to a valid opaque " +
  "ebatt_session value. The Cosmic \"Download PDF\" button is disabled unless " +
  "`authentication.isAuthenticated`, so case P cannot run without it.";

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

const HEADING = "Capacity rating basis";

interface ComputeBody {
  success?: boolean;
  result?: {
    requiredCellCapacity?: number;
    capacityRatingBasis?: {
      rateHours?: number;
      refTempC?: number;
      endCellVoltage?: number | null;
      endVoltageAppliedToCapacity?: boolean;
    };
  };
}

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

/** Put the Legacy variant on screen and prove it IS the Legacy variant. */
async function gotoLegacy(
  page: Page,
  context: BrowserContext,
  baseURL: string,
): Promise<void> {
  await context.addCookies([{ name: "ui", value: "legacy", url: baseURL }]);
  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "the ui=legacy cookie did not select the Legacy variant, so this case " +
      "would have tested Cosmic and passed for the wrong reason",
  ).toHaveAttribute("data-ui", "legacy");
}

/**
 * Click "Calculate Battery Capacity", await the compute POST, and return the
 * parsed body. The waiter is registered BEFORE the click through the shared
 * fixture, so the response cannot be missed (the ebatt-306 idiom).
 */
async function computeAndRead(page: Page): Promise<ComputeBody> {
  const wait = page.waitForResponse(
    (r) =>
      r.request().method() === "POST" &&
      new URL(r.url()).pathname === IEEE485_CALC_PATH,
  );
  await clickCalculateAndAssertAccepted(page); // throws on any non-200 (incl. 429)
  const response = await wait;
  return (await response.json()) as ComputeBody;
}

test("[§8.A RA-724-C] Cosmic: the rating-basis block states the 8-hour / 25 °C / 1.80 V basis", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "no ui cookie should select the Cosmic variant",
  ).toHaveAttribute("data-ui", "cosmic");

  // NON-VACUITY FIRST: the block must be absent before any compute.
  await expect(page.getByTestId("ieee485-rating-basis")).toHaveCount(0);

  await page.locator("#eodv-input").fill("1.80");
  const body = await computeAndRead(page);
  expect(body.success, "the compute did not return success:true").toBe(true);
  expect(body.result?.capacityRatingBasis).toEqual({
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: false,
  });
  // The calculators' default load (DC 10 kW / 60 min) is not the probe's
  // 500 W / 480 min REQUEST_A, so 120 is not the value here — assert a real
  // capacity was sized, and leave the 120 pin to RA-724a.
  const capacity = body.result?.requiredCellCapacity;
  expect(
    typeof capacity === "number" && Number.isFinite(capacity) && capacity > 0,
    `requiredCellCapacity was ${String(capacity)}`,
  ).toBe(true);

  // The user-observable half: the A3 (i) branch (no governing period took the
  // curve — no battery was selected, so the table sized every period).
  const block = page.getByTestId("ieee485-rating-basis");
  await expect(block).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(block).toContainText(HEADING);
  const lines = page.getByTestId("ieee485-rating-basis-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.first()).toContainText("1.80 V per cell");
  await expect(lines.first()).toContainText("the basis this calculation used");
  await expect(lines.nth(1)).toContainText(
    "The capacity table used does not vary with end voltage",
  );
  await expect(lines.nth(1)).toContainText("was not computed at it");
});

test("[§8.A RA-724-L] Legacy: the rating-basis block states that no end voltage was applied", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await gotoLegacy(page, context, baseURL);

  // NON-VACUITY FIRST: the block must be absent before any compute.
  await expect(page.getByTestId("ieee485-rating-basis")).toHaveCount(0);

  // Defaults, no voltage field filled: `optionalVoltage` drops the blank control,
  // so the engine evaluates no voltage window and applies no end voltage.
  const body = await computeAndRead(page);
  expect(body.success, "the compute did not return success:true").toBe(true);
  expect(body.result?.capacityRatingBasis?.endCellVoltage).toBeNull();
  expect(body.result?.capacityRatingBasis?.endVoltageAppliedToCapacity).toBe(false);

  const block = page.getByTestId("ieee485-rating-basis");
  await expect(block).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(block).toContainText(HEADING);
  const lines = page.getByTestId("ieee485-rating-basis-line");
  await expect(lines).toHaveCount(2);
  await expect(lines.nth(1)).toHaveText(
    "No end-of-discharge voltage was applied to this calculation, so the basis " +
      "states none.",
  );
});

test("[§8.A RA-724-P] Cosmic: the downloaded PDF report carries the rating-basis block", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(180_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "no ui cookie should select the Cosmic variant",
  ).toHaveAttribute("data-ui", "cosmic");

  await page.locator("#eodv-input").fill("1.80");
  const body = await computeAndRead(page);
  expect(body.success, "the compute did not return success:true").toBe(true);
  // A3 (i): no battery was selected, so every period sized off the table.
  expect(body.result?.capacityRatingBasis).toEqual({
    rateHours: 8,
    refTempC: 25,
    endCellVoltage: 1.8,
    endVoltageAppliedToCapacity: false,
  });

  const downloadButton = page.getByRole("button", { name: "Download PDF" });
  await expect(downloadButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(
    downloadButton,
    "Download PDF stayed disabled — it is gated on " +
      "`authentication.isAuthenticated`, so E2E_SESSION_COOKIE was set but not " +
      "accepted by the edge",
  ).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  // The ebatt-440 download flow, verbatim in shape.
  await downloadButton.click();
  await page.getByText("Draft Report", { exact: true }).click();

  const confirm = page.getByRole("button", { name: /Download Report/i });
  await expect(confirm).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: VISIBLE_TIMEOUT_MS }),
    confirm.click(),
  ]);

  const text = normalizePdfText(await extractPdfText(download));
  expect(text, "the paid PDF is missing the rating-basis heading").toContain(
    HEADING,
  );
  expect(text).toContain("1.80 V per cell");
  expect(text, "the paid PDF is missing the A3 (i) caveat").toContain(
    "was not computed at it",
  );
});
