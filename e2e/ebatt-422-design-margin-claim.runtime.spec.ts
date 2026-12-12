/**
 * EBATT-422 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers runtime rather than a vitest mock, that the corrected IEEE 485
 * design-margin claim reaches a real browser on BOTH `ui` cookie variants.
 *
 * WHY THIS FILE HAS TO EXIST. `CosmicIEEE485SizingCalculator` arrives through
 * `dynamic(..., { ssr: false })` (`IEEE485SizingCalculator.tsx:14-20`), so the
 * helper text is NOT in the HTML the server returns. A `curl … | grep` against
 * the preview finds nothing and that absence is meaningless in either
 * direction — reporting it as a failure would be a false finding, and reporting
 * the grep as "done" would be the skip-rendered-as-a-pass failure mode
 * `verify-ieee485-baseline-runtime.ts:250-251` warns against. Spec §5.3.1. This
 * is the drawings-500 (#304) discipline in `.claude/rules/quality-gates.md`:
 * mock-green is not done.
 *
 *   A1 — Cosmic (default, no cookie): GET /tools/ieee-485-battery-sizing is
 *        2xx/3xx (not 500), the variant hydrates, and the Design Margin helper
 *        is VISIBLE with text matching CORRECT_RANGE.
 *   A2 — Cosmic: the rendered page carries NO occurrence of the retired range.
 *        Guarded against vacuous passing by a non-trivial-content precondition
 *        (spec §5.3 test case 4).
 *   A3 — Legacy (`ui=legacy` cookie): the `note` under Design Margin matches
 *        CORRECT_RANGE and the body does not match WRONG_RANGE. Legacy is the
 *        parity oracle for the Cosmic cutover (spec §3.2) — it must not be left
 *        divergent on this claim.
 *   A4 — BOTH variants: entering `5` in Design Margin surfaces a `role="alert"`
 *        whose text contains `10-15%` and not `10-25%`. Exercises the §4.2
 *        third site (`useIEEE485CalculatorState.ts` `designMarginError`) — the
 *        one surface with no static render outside an error state. The spec
 *        asks for "either variant"; both are run because the string is shared
 *        and a per-variant render regression is exactly what a browser leg is
 *        for.
 *
 * ─── WHAT THIS FILE DOES **NOT** PROVE — do not report it as covered ─────────
 *
 * The paid PDF surface (`IEEE485PDFReport.tsx:534`, spec §4.5) is a
 * `@react-pdf/renderer` `<Text>` node. It NEVER enters the DOM, so no
 * `page.locator` or body-text assertion can reach it; extracting it would need
 * a PDF text parser, which spec §1.3/§7 forbid, and the download is gated on
 * authentication AND a credit balance besides. Its coverage is Sprint 2's
 * static-source guard `src/__tests__/scripts/ieee485-standard-attribution-guard.test.ts`,
 * which reads the file directly and is unaffected by every one of those
 * obstacles. This is a STATED gap (spec §5.3.4), not an unnoticed one — do not
 * add a runtime leg that appears to cover it, because an assertion that cannot
 * execute the surface it names reads as coverage while proving nothing.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts:38`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. A run where every case SKIPPED is
 * not an acceptance (spec §8.A).
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 *
 * No compute is performed by any case here, so none of them spends the anon
 * quota budget the ebatt-413 spec has to ration.
 */
import { test, expect, type Page } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/**
 * CORRECT_RANGE stays anchored on the on-page copy (`IEEE 485 recommends a
 * 10–15% design margin`) and on the two dash spellings Cosmic (U+2013 EN DASH)
 * and Legacy (U+002D HYPHEN-MINUS) actually ship. It is used POSITIVELY by
 * A1/A3, so widening it would WEAKEN them — the PDF's prose wording
 * (`10% to 15%`) is deliberately NOT folded in here, because the PDF is not
 * reachable from this file at all (§5.3.4). The §5.2 static guard's
 * CORRECT_RANGE *is* widened, for a reason that does not apply here; do not
 * "make them consistent".
 *
 * WRONG_RANGE is used only as an ABSENCE assertion (A2/A3), so widening it is
 * strictly STRONGER: it also matches the prose spelling `10% to 25%`, and so
 * cannot pass vacuously against a rendering that regressed to prose.
 */
const CORRECT_RANGE = /IEEE\s*485\s*recommends\s*a?\s*10\s*[-–—]\s*15\s*%/i;
const WRONG_RANGE = /10\s*%?\s*(?:[-–—]|to)\s*25\s*%/;

/** The §4.2 third site's rendered text — shared by both variants. */
const ALERT_CORRECT = /10\s*-\s*15\s*%/;
const ALERT_WRONG = /10\s*-\s*25\s*%/;

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

/**
 * Below this, a "does not match WRONG_RANGE" assertion is passing because
 * nothing rendered, not because the copy is correct — spec §5.3 test case 4.
 * The calculator's own visible copy runs to several thousand characters; 500 is
 * far under that and far over an error page's.
 */
const MIN_RENDERED_TEXT_CHARS = 500;

/**
 * Content-anchored locators, never line numbers (spec §2.4). The wrapper div is
 * identified by the control it labels, so markup churn around it does not
 * silently retarget the assertion at some other paragraph.
 *
 * Cosmic (`CosmicIEEE485SizingCalculator.tsx:1249-1285`):
 *   <div><label for="design-margin-input">…</label><NumberInput/>
 *        <p>helper</p>{error && <div role="alert">}</div>
 * Legacy (`LegacyIEEE485SizingCalculator.tsx:881-904`) — the local NumberInput
 * renders no id, so the field is anchored on its label text instead:
 *   <div class="mb-4"><label>Design Margin (IEEE 485)</label>
 *        <div class="relative"><input/></div><p>note</p></div>
 */
const COSMIC_FIELD = "div:has(> label[for='design-margin-input'])";
const LEGACY_FIELD =
  'div:has(> label:text-is("Design Margin (IEEE 485)")):has(input[type="number"])';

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

/**
 * Read the hydrated, user-visible page text — and refuse to return a string too
 * short to make an absence assertion mean anything. `innerText` rather than
 * `page.content()` on purpose: this spec is about what a human reads, and
 * `content()` also serialises the flight-data script tags, whose contents no
 * user ever sees.
 */
async function readRenderedText(page: Page, what: string): Promise<string> {
  const text = await page.locator("body").innerText();
  expect(
    text.length,
    `${what}: the page rendered only ${text.length} characters, so a ` +
      '"does not contain the retired range" assertion would pass vacuously. ' +
      "The variant did not hydrate — that is the failure, not the absence.",
  ).toBeGreaterThan(MIN_RENDERED_TEXT_CHARS);
  return text;
}

/** Put the shared `designMarginError` on screen by entering an out-of-range
 *  margin, then assert on the alert. `5` is below the 10% client bound
 *  (`useIEEE485CalculatorState.ts:203`), which is unchanged by this spec. */
async function assertOutOfRangeAlert(
  page: Page,
  input: ReturnType<Page["locator"]>,
  variant: string,
): Promise<void> {
  await input.fill("5");

  const alert = page
    .getByRole("alert")
    .filter({ hasText: /Enter a margin between/i });
  await expect(
    alert,
    `${variant}: no out-of-range alert appeared after entering 5. Either the ` +
      "field is not wired to `designMarginError`, or the client bound was " +
      "narrowed/removed — spec §4.4 forbids changing it.",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const alertText = await alert.innerText();
  expect(
    alertText,
    `${variant}: the alert must state the range IEEE485-SOURCES.md §6.3.3 ` +
      `records (10-15%). Got: ${JSON.stringify(alertText)}`,
  ).toMatch(ALERT_CORRECT);
  expect(
    alertText,
    `${variant}: the alert still states the retired 10-25% range. ` +
      `Got: ${JSON.stringify(alertText)}`,
  ).not.toMatch(ALERT_WRONG);
  // The accepted client bound (BUG-FIX-196) is untouched by EBATT-422 — if
  // these two go missing the bound was narrowed to the recommendation, which
  // spec §4.4 explicitly forbids.
  expect(alertText).toMatch(/10\s*%/);
  expect(alertText).toMatch(/50\s*%/);
}

test("[§8.A A1] Cosmic: the Design Margin helper states the 10-15% range on the live edge", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);
  await expect(page.locator("html")).toHaveAttribute("data-ui", "cosmic");

  const helper = page.locator(COSMIC_FIELD).locator("> p");
  await expect(
    helper,
    "the Cosmic Design Margin helper <p> did not render on the live edge. If " +
      "the rest of the calculator IS present, the helper was removed or the " +
      "field markup changed; if NOTHING renders, the edge is serving a Worker " +
      "without EBATT-422 Sprint 1 — route to the deployer.",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const helperText = await helper.innerText();
  expect(
    helperText,
    "the helper must state the range IEEE485-SOURCES.md §6.3.3 records " +
      `(10–15%). Got: ${JSON.stringify(helperText)}`,
  ).toMatch(CORRECT_RANGE);
});

test("[§8.A A2] Cosmic: the retired 10-25% range appears nowhere on the rendered page", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);
  // Wait for the ssr:false chunk before scraping, or the absence is the
  // pre-hydration absence and proves nothing.
  await expect(page.locator(COSMIC_FIELD).locator("> p")).toBeVisible({
    timeout: VISIBLE_TIMEOUT_MS,
  });

  const rendered = await readRenderedText(page, "Cosmic");
  expect(
    rendered,
    "the retired 10-25% design-margin range is still rendered somewhere on " +
      "the Cosmic page. IEEE485-SOURCES.md §6.3.3 records 10% to 15%.",
  ).not.toMatch(WRONG_RANGE);
});

test("[§8.A A3] Legacy (ui=legacy): the parity oracle carries the same corrected claim", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // The cookie idiom from cosmic-008a-ieee485-happy-path.spec.ts:172.
  await context.addCookies([{ name: "ui", value: "legacy", url: baseURL }]);
  await gotoAndAssertOk(page);
  // Without this the test could silently re-run A1 against Cosmic and pass.
  await expect(
    page.locator("html"),
    "the ui=legacy cookie did not select the Legacy variant, so this case " +
      "would have re-tested Cosmic and passed for the wrong reason",
  ).toHaveAttribute("data-ui", "legacy");

  const note = page.locator(LEGACY_FIELD).locator("> p");
  await expect(
    note,
    "the Legacy Design Margin note did not render. Legacy is the parity " +
      "oracle for the Cosmic cutover (spec §3.2) and must not be deleted.",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const noteText = await note.innerText();
  expect(
    noteText,
    "the Legacy note must state the same corrected range as Cosmic — a " +
      `divergent oracle is the defect this case exists for. Got: ${JSON.stringify(noteText)}`,
  ).toMatch(CORRECT_RANGE);

  const rendered = await readRenderedText(page, "Legacy");
  expect(
    rendered,
    "the retired 10-25% design-margin range is still rendered somewhere on " +
      "the Legacy page.",
  ).not.toMatch(WRONG_RANGE);
});

test("[§8.A A4] Cosmic: the out-of-range alert recommends 10-15%, not 10-25%", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);

  const input = page.locator("#design-margin-input");
  await expect(input).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await assertOutOfRangeAlert(page, input, "Cosmic");
});

test("[§8.A A4] Legacy: the out-of-range alert recommends 10-15%, not 10-25%", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([{ name: "ui", value: "legacy", url: baseURL }]);
  await gotoAndAssertOk(page);
  await expect(page.locator("html")).toHaveAttribute("data-ui", "legacy");

  const input = page.locator(LEGACY_FIELD).locator('input[type="number"]');
  await expect(input).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await assertOutOfRangeAlert(page, input, "Legacy");
});
