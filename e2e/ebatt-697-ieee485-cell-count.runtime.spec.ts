/**
 * EBATT-697 (#839) §8.A runtime acceptance — proves on a REAL Workers preview
 * (not a vitest mock) that both IEEE 485 calculators show the cell count the
 * engine sized with and the basis it used.
 *
 * WHY THIS FILE HAS TO EXIST. Both calculators arrive through
 * `dynamic(..., { ssr: false })`, so NOTHING this block renders is in the
 * server HTML a `curl` would fetch; the absence of the block in that HTML is
 * meaningless in either direction. The artefact therefore has to be a browser
 * run, collected by filename (`playwright.preview.config.ts:42`) with no
 * `.github/ra-legs/` file and no workflow/package.json edit.
 *
 * ─── CI POSTURE — READ BEFORE QUOTING A PASS ───────────────────────────────
 *
 * The browser-free half of this check already exists as leg **0520**
 * (`scripts/verify-ebatt-441-voltage-window-runtime.ts:303-320`, RA-S4-4b/c):
 * on the live edge the compute returns `cellsInSeries` 23/24 with
 * `voltageWindow.basis.kind` `equalizing`/`nominal`. Steps 3 and 5 below
 * re-assert the same response-level facts, so this file's DOM assertions are
 * the only new coverage.
 *
 * CI swallows browser failures: `.github/workflows/e2e-runtime-browser.yml:767`
 * runs `E2E_PREVIEW_BASE_URL=http://localhost:8788 npm run test:e2e:runtime ||
 * true` (the operator review's `:753` has since shifted). A red run here
 * concludes `success` and turns no job red, so **the Tester's quoted "2 passed"
 * from a Workers preview run is the only acceptance evidence** for this sprint.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). **A run where both cases SKIPPED is NOT an
 * acceptance** — the report must read "2 passed", not "2 skipped".
 *
 * Anon compute budget: each case performs TWO computes in its own fresh
 * per-test context, inside the 3-per-anon-jar budget
 * (`ANON_CALC_FREE_USES_BY_SCOPE.ieee485 === 3`). `retries: 0`
 * (`playwright.preview.config.ts:45`) means that budget cannot silently triple.
 *
 * Scope every assertion to this component's `data-testid` nodes or the response
 * JSON — never bare page text. The nominal-basis sentence is ALSO appended to
 * the engine's `complianceNotes` (`engine-ieee485.ts:913-914`), so a page-wide
 * query for "24 cells" or "NOT IEEE 485 6.2.2 rule 1" reads the wrong node.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import {
  IEEE485_CALC_PATH,
  clickCalculateAndAssertAccepted,
} from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

const COSMIC_EQUALIZE = "#equalize-voltage-input";
const COSMIC_MAX_CHARGE = "#max-charge-voltage-input";

interface ComputeBody {
  success?: boolean;
  result?: {
    cellsInSeries?: number;
    voltageWindow?: { basis?: { kind?: string } } | null;
  };
}

/** Navigate and assert the response is not a 5xx — a route-2xx IS the first
 *  leg of §8.A (green CI ≠ live edge). */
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

/** The five §8.A steps, shared by both variants once the inputs are located. */
async function assertCellCountJourney(
  page: Page,
  equalize: ReturnType<Page["locator"]>,
  maxCharge: ReturnType<Page["locator"]>,
): Promise<void> {
  // Step 2 — NON-VACUITY FIRST: the block must be absent before any compute.
  await expect(page.getByTestId("ieee485-cell-count")).toHaveCount(0);

  // Step 3 — rule 1: 56 V maximum charge ÷ 2.4 V/cell equalize, floored to 23.
  await equalize.fill("2.4");
  await maxCharge.fill("56");
  const ruleOne = await computeAndRead(page);
  expect(ruleOne.success, "the compute did not return success:true").toBe(true);
  expect(ruleOne.result?.cellsInSeries, "cellsInSeries was not 23 (rule 1)").toBe(23);
  expect(
    ruleOne.result?.voltageWindow?.basis?.kind,
    "the verdict was not the rule-1 equalizing basis on the live edge",
  ).toBe("equalizing");

  // Step 4 — the user-observable half.
  const value = page.getByTestId("ieee485-cell-count-value");
  await expect(value).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(value).toHaveText("23 cells");
  const basis = page.getByTestId("ieee485-cell-count-basis");
  await expect(basis).toContainText("§6.2.2 rule 1");
  await expect(basis).toContainText("56 V");
  await expect(basis).toContainText("2.4 V/cell");

  // Step 5 — equalize alone: nominal fallback, ceil(48 / 2.0) = 24.
  await maxCharge.fill("");
  const nominal = await computeAndRead(page);
  expect(nominal.success, "the second compute did not return success:true").toBe(true);
  expect(nominal.result?.cellsInSeries, "cellsInSeries was not 24 (nominal)").toBe(24);
  expect(
    nominal.result?.voltageWindow?.basis?.kind,
    "the verdict was not the nominal basis on the live edge",
  ).toBe("nominal");

  await expect(value).toHaveText("24 cells");
  // The engine's basis.reason verbatim (NOT NO_WINDOW_BASIS: the equalize
  // voltage is still supplied, so a verdict exists).
  await expect(basis).toContainText("NOT IEEE 485 6.2.2 rule 1");
}

test("[§8.A RA-697-C] Cosmic: the cell-count block shows the rule-1 count and its basis", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);
  await expect(
    page.locator("html"),
    "no ui cookie should select the Cosmic variant",
  ).toHaveAttribute("data-ui", "cosmic");

  await assertCellCountJourney(
    page,
    page.locator(COSMIC_EQUALIZE),
    page.locator(COSMIC_MAX_CHARGE),
  );
});

test("[§8.A RA-697-L] Legacy: the cell-count block shows the rule-1 count and its basis", async ({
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

  // Legacy's `NumberInput` has no id/htmlFor (LegacyIEEE485SizingCalculator.tsx:193-227),
  // so locate by the label text. Units live outside the label.
  const equalize = page.locator('div.mb-4:has(> label:text-is("Equalizing Voltage")) input');
  const maxCharge = page.locator('div.mb-4:has(> label:text-is("Maximum Charge Voltage")) input');
  await expect(equalize).toHaveCount(1);
  await expect(maxCharge).toHaveCount(1);

  await assertCellCountJourney(page, equalize, maxCharge);
});
