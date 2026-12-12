/**
 * EBATT-413 §8.A runtime acceptance (Sprint 4, FINAL) — proves, on a REAL
 * Workers runtime rather than a vitest mock, that the Aging Factor control
 * shipped by Sprint 3 exists in a browser and actually moves the headline
 * number.
 *
 * WHY THIS FILE HAS TO EXIST. Every vitest file that renders
 * `CosmicIEEE485SizingCalculator` mocks `@/hooks/useIEEE485CalculatorState`
 * wholesale, so under jsdom there is no real request body and no real compute.
 * And the component arrives through `dynamic(..., { ssr: false })`, so the
 * browser-free probe `scripts/verify-ebatt-413-aging-factor-runtime.ts` cannot
 * see `input#aging-factor-input` either — it lives in a lazy chunk the served
 * HTML never references. Only a real browser against a real edge closes that
 * gap. This is the drawings-500 (#304) discipline in
 * `.claude/rules/quality-gates.md`: mock-green is not done.
 *
 *   §8.A #1  — GET /tools/ieee-485-battery-sizing is 2xx (not 500), the Cosmic
 *              variant hydrates, and `input#aging-factor-input` is VISIBLE,
 *              ENABLED and carries the shipped min/max/step. Catches the control
 *              being tree-shaken, boundary-broken, or lost to a hydration error.
 *   §8.A #2  — THE regression assertion: a real compute at the VRLA default
 *              (1.25) and a second at 1.5 must move the displayed required
 *              capacity by the ratio 1.5/1.25 = 1.2. A control that renders but
 *              never reaches the engine passes every unit test and fails here.
 *   §8.A #3a — the value survives the Workers runtime: POST
 *              /api/v1/calculate/ieee485 with `agingFactor: 1.5` returns 200 and
 *              echoes `result.agingFactor === 1.5`.
 *   §8.A #3b — the paid deliverable downloads AND its extracted TEXT carries the
 *              corrected IEEE 485 provenance (auth-gated, self-skipping).
 *
 * ─── RETIRED NOTE: "no PDF parser exists in this repo" ──────────────────────
 *
 * This file used to carry a "WHAT THIS FILE DOES **NOT** PROVE" block stating
 * that the PDF's TEXT could not be asserted because the repo carried no PDF
 * text-extraction library and EBATT-413 §1.3/§7 forbade adding one. That was
 * TRUE when it was written and is NOT true now, so it is retired rather than
 * edited into a half-truth (the treatment EBATT-436 Sprint 2 gave the parity
 * test's equivalent note, for the same reason). What changed:
 *
 *   - `unpdf@^1.8.1` is a devDependency (added by EBATT-428 Sprint 3);
 *   - `e2e/fixtures/pdf-text.ts:158` exports `extractPdfText(download)`;
 *   - test 4 below now asserts RA-4/RA-5/RA-6 over that extracted text
 *     (EBATT-436 Sprint 3) — non-vacuity, absence of the retired claims,
 *     presence of Kt's real clause.
 *
 * STILL TRUE, and deliberately NOT widened: EBATT-413's own retired-arithmetic
 * needles (`0.0043`, `e^(-0.005`, `Adjusted Peukert N`,
 * `no capacity derating required`) are NOT asserted here. They remain held by
 * `src/__tests__/tools/ieee485-pdf-claim-parity.test.ts`, a SOURCE guard. Do not
 * report EBATT-413's text surface as covered by this file.
 *
 * ─── QUOTA BUDGET (load-bearing) ────────────────────────────────────────────
 *
 * The compute route is `authenticateRequestAllowAnon` and meters 3 free uses per
 * anon id; the id is minted per cookie jar (`auth-middleware.ts:216-218`), so a
 * fresh browser context or a fresh APIRequestContext gets a fresh budget. Test 2
 * spends 2 of its context's 3, Test 3 spends 1 of the `request` fixture's own,
 * Test 4 spends 1 of its context's. A 4th call in any one jar returns 429 and
 * fails for a reason unrelated to this feature. Keep `retries: 0`
 * (`playwright.preview.config.ts:43`) — a retry re-spends the same jar's budget.
 *
 * Self-skips unless a Workers-runtime config ran it (`E2E_RUNTIME_CONFIG`, set
 * by `playwright.preview.config.ts:38`) or an external preview URL is supplied
 * (`E2E_PREVIEW_BASE_URL`). A `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. A run where every case SKIPPED is
 * not an acceptance.
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 */
import { test, expect, type Page } from "@playwright/test";
// EBATT-371 Sprint 2: the shared owner of the "was the compute accepted?"
// verdict, so the specs driving this calculator cannot drift apart.
import {
  clickCalculateAndAssertAccepted,
  IEEE485_CALC_PATH,
} from "./fixtures/ieee485-compute";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-410/323/335 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
// EBATT-436 Sprint 3: extraction + the two pure claim predicates. The predicates
// are the SAME ones executed under vitest over a real renderToBuffer extraction
// (src/__tests__/reports/ieee485-pdf-claim-content.test.ts), so this browser leg
// supplies bytes rather than a second, drifting copy of the assertion logic.
// EBATT-464 Sprint 3 adds `statesAgingClause` + `normalizePdfText` to this same
// import, for RA-7/RA-8 on the SAME download (no second auth-gated download and
// no second browser context — see the QUOTA BUDGET note above).
import {
  extractPdfText,
  findRetiredIeee485Claim,
  normalizePdfText,
  statesAgingClause,
  statesKtClause,
  statesMaxDodDefect,
  IEEE485_AGING_CLAUSE_NEEDLE,
  IEEE485_KT_CLAUSE_NEEDLE,
} from "./fixtures/pdf-text";
// EBATT-458 (P10) Sprint 4.
import { CHECKED_NOT_SIZED_NOTE } from "../src/lib/calculations/shared/reference-only-parameters";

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
  "ebatt_session value. Download PDF is disabled unless " +
  "`authentication.isAuthenticated` (CosmicIEEE485SizingCalculator.tsx:809-811), " +
  "so §8.A #3b cannot run without it.";

/** The Sprint 3 control — `CosmicIEEE485SizingCalculator.tsx:1300`. */
const AGING_INPUT = "#aging-factor-input";

/**
 * The override, and the chemistry default it must beat. Deliberately NOT equal
 * to the VRLA default: an override equal to the default would pass whether or
 * not the field was threaded through, which is the whole thing §8.A #2 exists to
 * detect. `BATTERY_SPECS_DISPLAY.vrla.agingFactor = 1.25`
 * (`shared/constants-public.ts:168`) and `batteryType` defaults to `"vrla"`
 * (`useIEEE485CalculatorState.ts:127`).
 */
const AGING_OVERRIDE = 1.5;
const VRLA_DEFAULT_AGING = 1.25;
const EXPECTED_RATIO = AGING_OVERRIDE / VRLA_DEFAULT_AGING; // 1.2

/** The kicker above the headline number — `CosmicIEEE485SizingCalculator.tsx:1738`. */
const CAPACITY_KICKER = "REQUIRED BATTERY CAPACITY";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;
const SETTLE_TIMEOUT_MS = 30_000;

// Playwright defaults `acceptDownloads` to true; pinned explicitly so Test 4
// does not silently depend on that default. Set HERE, not in the shared
// playwright.preview.config.ts — editing that shared config is out of scope.
test.use({ acceptDownloads: true });

/** Navigate and assert the response is not a 5xx — a route-2xx IS §8.A #1's
 *  first leg (green CI ≠ live edge). */
async function gotoAndAssertOk(page: Page): Promise<void> {
  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${PAGE_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

/** Drive a minimal single-load VRLA duty cycle. Prefix locators keep this
 *  fragile UI leg resilient to markup churn — the ebatt-410/323 idiom. */
async function fillDutyCycle(page: Page): Promise<void> {
  await page
    .locator('input[id^="load-power-"]')
    .first()
    .fill("10", { timeout: VISIBLE_TIMEOUT_MS });
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
}

/**
 * Read the headline required capacity.
 *
 * SCOPED to the `REQUIRED BATTERY CAPACITY` Plate rather than scraping
 * `body.innerText()` for the first `/([\d,]+)\s*Ah/` (the ebatt-412:225-226
 * idiom), because the first `Ah` on this page is only the headline one by luck
 * and this spec compares two readings — a silent retarget would invalidate the
 * ratio. The number has no data-testid: `calculatedCapacity.toLocaleString()`
 * renders inside a `Num` with `Ah` in a SIBLING span
 * (`CosmicIEEE485SizingCalculator.tsx:1740-1743`), both children of the Plate
 * whose first child is the kicker. `xpath=..` from the kicker is that Plate.
 */
async function readRequiredCapacity(page: Page): Promise<number> {
  const kicker = page.getByText(CAPACITY_KICKER, { exact: true });
  await expect(
    kicker,
    "the results Plate never rendered — the compute was accepted but " +
      "`calculatedCapacity` stayed null, so nothing downstream can be read",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const plateText = await kicker.locator("xpath=..").innerText();
  const match = plateText.match(/([\d,]+)\s*Ah/);
  if (!match) {
    throw new Error(
      `no "<number> Ah" inside the ${CAPACITY_KICKER} plate. Plate text was: ` +
        JSON.stringify(plateText),
    );
  }
  const value = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`parsed a non-positive capacity: ${match[1]}`);
  }
  return value;
}

test("[§8.A #1] the aging-factor control survives the edge, visible and editable", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);

  const input = page.locator(AGING_INPUT);
  await expect(
    input,
    "input#aging-factor-input did not render on the live edge. If the rest of " +
      "the calculator IS present, the control was tree-shaken or lost to a " +
      "client-boundary/hydration error jsdom cannot reproduce (this is the " +
      "assertion §8.A #1 exists for). If NOTHING renders, the edge is serving " +
      "a Worker without EBATT-413 Sprint 3 — route to the deployer.",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(input).toBeEnabled();

  // The bounds shipped at CosmicIEEE485SizingCalculator.tsx:1307-1309, which
  // mirror ieee485InputSchema's 1.0-2.0 (shared/schemas.ts:36). React renders
  // min={1.0}/max={2.0} as "1"/"2".
  await expect(input).toHaveAttribute("min", "1");
  await expect(input).toHaveAttribute("max", "2");
  await expect(input).toHaveAttribute("step", "0.05");

  // Editable in fact, not just by attribute: a readonly/controlled-but-dead
  // input would satisfy toBeEnabled().
  await input.fill(String(AGING_OVERRIDE));
  await expect(input).toHaveValue(String(AGING_OVERRIDE));
});

test("[§8.A #2] setting the aging factor to 1.5 raises the displayed capacity by 1.2x", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await gotoAndAssertOk(page);
  await fillDutyCycle(page);

  // Compute 1 of this context's 3 — the chemistry default (blank control).
  await clickCalculateAndAssertAccepted(page);
  const baseline = await readRequiredCapacity(page);

  await page.locator(AGING_INPUT).fill(String(AGING_OVERRIDE));

  // Compute 2 of 3.
  await clickCalculateAndAssertAccepted(page);

  // The POST is awaited by the helper, but React still has to commit the new
  // state, so poll rather than read once. A value that never moves is the exact
  // #638 defect class recurring at the UI boundary: the control renders but
  // never reaches the engine.
  await expect
    .poll(() => readRequiredCapacity(page), {
      timeout: SETTLE_TIMEOUT_MS,
      message:
        `the displayed capacity never rose above the baseline ${baseline} Ah ` +
        `after setting the aging factor to ${AGING_OVERRIDE}. The control ` +
        "renders but its value is not reaching the engine — that is the " +
        "failure this assertion exists to catch, not a flake.",
    })
    .toBeGreaterThan(baseline);

  const raised = await readRequiredCapacity(page);

  // `requiredCellCapacity` is `Math.ceil(uncorrected * K_temp * K_age * K_dm)`
  // (engine-ieee485.ts:365) and only K_age moved, so the ratio is exactly 1.2
  // before rounding. Allow +/-1 Ah at EACH end to absorb the ceil on both reads.
  const low = Math.floor(baseline * EXPECTED_RATIO) - 1;
  const high = Math.ceil(baseline * EXPECTED_RATIO) + 1;
  expect(
    raised,
    `expected ~${(baseline * EXPECTED_RATIO).toFixed(1)} Ah ` +
      `(${baseline} x ${AGING_OVERRIDE}/${VRLA_DEFAULT_AGING}), got ${raised}. ` +
      "A raised-but-wrong number means the value reached the engine as " +
      "something other than the entered one.",
  ).toBeGreaterThanOrEqual(low);
  expect(raised).toBeLessThanOrEqual(high);
});

test("[§8.A #3a] the API echoes agingFactor 1.5 back from the Workers runtime", async ({
  request,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // The `request` fixture is a standalone APIRequestContext with its own cookie
  // jar, so this mints a FRESH anon id and spends none of Test 2's budget.
  const response = await request.post(IEEE485_CALC_PATH, {
    headers: { "content-type": "application/json" },
    data: {
      loads: [
        {
          id: 1,
          type: "ac",
          power: 10,
          current: 0,
          startTime: 0,
          endTime: 480,
          duration: 480,
          powerFactor: 1,
          inverterEfficiency: 1,
          description: "EBATT-413 §8.A #3a",
        },
      ],
      batteryType: "vrla",
      temperature: 25,
      designMargin: 1.15,
      systemVoltage: 48,
      agingFactor: AGING_OVERRIDE,
    },
  });

  // Strict 200, not "< 500": a 429 means the anon quota engaged and the sizing
  // arithmetic never ran, so a loose check would prove nothing.
  const bodyText = await response.text();
  expect(
    response.status(),
    `POST ${IEEE485_CALC_PATH} → ${response.status()}: ${bodyText.slice(0, 400)}`,
  ).toBe(200);

  const body = JSON.parse(bodyText) as {
    result?: { agingFactor?: number; requiredCellCapacity?: number };
  };
  expect(
    body.result?.agingFactor,
    `expected the override to survive the round trip. A value of ` +
      `${VRLA_DEFAULT_AGING} means it was dropped by Zod's .optional() or by ` +
      "the route's body mapping and the chemistry default was applied.",
  ).toBe(AGING_OVERRIDE);
  expect(body.result?.requiredCellCapacity).toBeGreaterThan(0);
});

test("[§8.A #3b] the downloaded PDF's TEXT carries the corrected IEEE 485 provenance (auth-gated)", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  await gotoAndAssertOk(page);
  await fillDutyCycle(page);
  await page.locator(AGING_INPUT).fill(String(AGING_OVERRIDE));

  // The only compute this context spends.
  await clickCalculateAndAssertAccepted(page);

  const downloadButton = page.getByRole("button", { name: "Download PDF" });
  await expect(downloadButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(
    downloadButton,
    "Download PDF stayed disabled — it is gated on " +
      "`authentication.isAuthenticated` (CosmicIEEE485SizingCalculator.tsx:809-811), " +
      "so E2E_SESSION_COOKIE was set but not accepted by the edge",
  ).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  // `initiateDownload` does NOT download: it opens TierSelectionModal
  // (useAuthenticatedPDFDownload.ts:202-219). Draft Report costs 0 credits
  // (`:102-108`), so `canAfford` holds at any balance and the credit gate at
  // `:246` — which applies to the Submission tier only — is not on this path.
  await downloadButton.click();
  await page.getByText("Draft Report", { exact: true }).click();

  const confirm = page.getByRole("button", { name: /Download Report/i });
  await expect(confirm).toBeEnabled({ timeout: SETTLE_TIMEOUT_MS });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    confirm.click(),
  ]);

  // RA-3 — RETAINED. The download fired, and with the sizing report's filename
  // (pattern from CosmicIEEE485SizingCalculator.tsx:377), so what is extracted
  // below is this spec's document and not some other deliverable.
  expect(
    download.suggestedFilename(),
    "the download fired but not with the sizing report's filename",
  ).toMatch(/^battery-sizing-report-\d+Ah-[\d.]+V-\d{4}-\d{2}-\d{2}-[A-Za-z_]+(?:-[A-Za-z_]+)*\.pdf$/);

  // RA-4 — NON-VACUITY FIRST. Every absence assertion below passes trivially
  // over "" and over a truncated extract. `extractPdfText` throws on 0 BYTES
  // (pdf-text.ts:160-166) but not on a short extraction, so anchor on content
  // the report must carry before asserting anything is missing.
  const text = await extractPdfText(download);
  expect(
    text.length,
    "unpdf extracted no text from the downloaded report — an EXTRACTOR " +
      "failure, not evidence about the document",
  ).toBeGreaterThan(0);
  expect(
    text,
    "the downloaded PDF has no Engineering Notes block — the block that " +
      "carries the provenance bullets did not render (IEEE485PDFReport.tsx:696)",
  ).toContain("Engineering Notes");

  // RA-5 — the retired claims must be gone from the artifact a paying customer
  // actually receives. Reported as the offending needle, not a boolean, so a
  // failure names which claim survived.
  expect(
    findRetiredIeee485Claim(text),
    "the paid deliverable downloaded from the edge still renders a retired " +
      "IEEE 485 provenance claim",
  ).toBeNull();

  // RA-6 — and the corrected provenance reached the artifact. Without this,
  // RA-5 would also pass over a report that dropped the bullets entirely.
  expect(
    statesKtClause(text),
    `the downloaded PDF does not cite Kt's real clause ` +
      `(${IEEE485_KT_CLAUSE_NEEDLE}) — RA-5 passing without this would mean ` +
      "the claim was deleted, not corrected",
  ).toBe(true);

  // ─── EBATT-464 §8.A RA-C / RA-D, appended to this SAME download ─────────────
  //
  // RA-7/RA-8 continue EBATT-413's own numbering (RA-3…RA-6 above); the
  // EBATT-440 block below keeps its independent scheme for the reason it states.
  // Both ride the download already in hand — a second one would spend another
  // free use out of this context's quota (QUOTA BUDGET, header).
  //
  // NOT THE BLOCKING GUARD, stated so this leg is never over-cited: this file
  // runs only in e2e-runtime-browser.yml (job `ebatt-269-browser`), which is
  // path-filtered, `continue-on-error: true` and deliberately never a required
  // context. The blocking assertion on this text is
  // src/__tests__/reports/ieee485-pdf-claim-content.test.ts:148-181, under
  // `unit-tests`. What this pair adds is the same logic over a document a real
  // browser downloaded from a real edge, rather than one renderToBuffer produced
  // in-process.

  // RA-7 (ADR-017 §3.11 / EBATT-425 §4.2) — the POSITIVE mapping. RA-5's absence
  // checks and RA-6 both pass over a report whose aging bullet cites §6.3.3, the
  // defect EBATT-464 exists to remove; only this asserts the aging factor
  // carries its OWN clause and is not recombined with the design margin.
  expect(
    statesAgingClause(text),
    `the downloaded PDF does not state the aging factor with its own clause ` +
      `(${IEEE485_AGING_CLAUSE_NEEDLE}), or it recombined the two factors into ` +
      "one bullet — the misattribution ADR-017 §3.11.1 rules a DEFECT and " +
      "EBATT-425 §4.2 specified the split for",
  ).toBe(true);

  // RA-8 (EBATT-464 SPEC §2.5 do-not-touch) — the §2.4 Design Margin body prose
  // is UNCHANGED by the bullet split. The string is broken across source lines
  // by JSX wrapping (IEEE485PDFReport.tsx:753-754), so it is contiguous only
  // after normalisation: assert over `normalizePdfText(text)`, never raw `text`,
  // and never over source.
  expect(
    normalizePdfText(text),
    "the §2.4 Design Margin rationale prose lost its aging clause — EBATT-464 " +
      "splits the Engineering Notes BULLET only (SPEC §2.5 do-not-touch); this " +
      "prose correctly describes design margin as covering aging and must not " +
      "be edited by this spec",
  ).toContain("and aging of the battery");

  // ─── EBATT-440 §8.A, appended to this download ──────────────────────────────
  //
  // TWO NUMBERING SCHEMES COEXIST IN THIS TEST. The RA-3…RA-6 labels above are
  // EBATT-413's own. The two below are EBATT-440's, and are prefixed with the
  // spec id for that reason. EBATT-413's labels are NOT renumbered.
  //
  // Both ride this existing download rather than adding a second auth-gated one
  // (EBATT-440 plan D-440-S4-3). EBATT-440's RA-4 (header repetition) needs ~21
  // load rows and `fillDutyCycle` above enters ONE, so it lives in its own file,
  // `ebatt-440-ieee485-pdf-presentation.runtime.spec.ts`. EBATT-440's RA-5
  // (report-ID integrity) is DROPPED, not deferred: no production producer
  // assigns `reportId` into `IEEE485PDFReport`, so the prop is `undefined` on
  // every runtime path and the footer branch that renders it
  // (`watermark.tsx:161`) never executes. See docs/architecture-status/EBATT-440.md.

  // EBATT-440 RA-3 — non-vacuity anchor for RA-6 below: the tier footer rendered
  // at all. This CORRECTS the needle SPEC §8.A states. The spec asks for
  // "Generated by eBatt.ai Professional Reports", which `getTierFooter` emits
  // only on the SUBMISSION branch (`watermark.tsx:157-159`); this test clicks
  // Draft Report (`:367` above), whose branch emits the string below instead
  // (`watermark.tsx:135-137`). Asserting the spec's literal needle here would go
  // RED for a reason unrelated to any of EBATT-440's three defects.
  expect(
    text,
    "the downloaded draft PDF carries no tier footer — `getTierFooter`'s draft " +
      "branch (watermark.tsx:120-144) did not render, so the EBATT-440 RA-6 " +
      "absence check below would pass vacuously",
  ).toContain("DRAFT EVALUATION COPY");

  // EBATT-440 RA-6 — the percentage-convention maxDOD signature (`8000%`) is
  // absent from the artifact. REGRESSION-SHAPED, and deliberately so: this leg
  // was never observed RED on THIS path, because the calculator sources maxDOD
  // from the fraction-convention table (`constants-public.ts:168-171`) via
  // `CosmicIEEE485SizingCalculator.tsx:387`. It guards against a FUTURE producer
  // reintroducing the percentage convention Sprint 3 removed from four of them
  // (commit 5233cbcf) — it is not evidence that Sprint 3 fixed a live defect on
  // the calculator download. The falsifiable coverage of the predicate itself is
  // `src/__tests__/reports/pdf-text-predicates.test.ts`.
  expect(
    statesMaxDodDefect(text),
    "the downloaded PDF renders a four-digit percentage — the signature of a " +
      "maxDOD carried as 80 rather than 0.8 into `(maxDOD * 100).toFixed(0)` " +
      "(IEEE485PDFReport.tsx:359)",
  ).toBe(false);

  // EBATT-458 (P10) Sprint 4 — the paid PDF must DISCLOSE that `maxDOD` is
  // checked against the sized result rather than sizing it (SPEC.md §2.5,
  // ADR-018 b.11). Sibling of the maxDOD-convention leg above: that one asserts
  // the number is not malformed, this one asserts the claim beside it is true.
  expect(
    text,
    "the downloaded PDF prints Maximum Depth of Discharge without the " +
      "checked-not-sized disclosure — the customer cannot tell it apart from " +
      "the engine-read parameters listed beside it",
  ).toContain(CHECKED_NOT_SIZED_NOTE);
});
