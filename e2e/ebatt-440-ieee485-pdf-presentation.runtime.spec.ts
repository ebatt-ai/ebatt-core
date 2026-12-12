/**
 * EBATT-440 §8.A RA-4 runtime acceptance (Sprint 4, FINAL) — proves, on a REAL
 * Workers runtime and a REAL browser PDF render, that the Load Details column
 * headers Sprint 1 marked `fixed` actually repeat onto continuation pages.
 *
 * WHY THIS NEEDS A BROWSER AT ALL. Sprint 1's guard
 * (`src/__tests__/reports/ieee485-table-header-repetition.test.ts`) renders with
 * `@react-pdf/renderer`'s NODE `renderToBuffer`. The paid download renders
 * through the BROWSER build of the same library, and whether `fixed` repeats a
 * table header there is the one unverified mechanism in this spec —
 * `e2e/fixtures/pdf-text.ts` records that gap in this repo's own words. Mock-green
 * is not done (`.claude/rules/quality-gates.md`, the drawings-500 #304
 * discipline). This file is the only thing that closes it.
 *
 * WHY IT IS A SEPARATE FILE, against SPEC §5 Sprint 4's instruction to append to
 * `ebatt-413…[§8.A #3b]`. That test's `fillDutyCycle` enters ONE load row and
 * SPEC §3.1 measures the Load Details table paginating from ~21. Seeding 24 loads
 * into it would change the artifact EBATT-413's OWN assertions run against, and a
 * failure inside a file named `ebatt-413-…` sends the next reader to the wrong
 * spec. Plan decision D-440-S4-2.
 *
 * ─── WHAT THIS FILE DOES NOT PROVE (honest caveat) ──────────────────────────
 *
 * The 24 loads are seeded by STUBBING `GET /api/v1/project-workflow/:id/state`
 * with `page.route()`. This file therefore proves NOTHING about that API, its
 * persistence, or its auth. What it proves is narrower and is exactly what RA-4
 * claims: the real browser, running the real edge bundle, renders a real
 * multi-page PDF whose Load Details headers repeat on every page carrying rows,
 * and on no page that carries none. The stub is a fixture for the renderer, not
 * a subject.
 *
 * The seam is real, not invented: `useWorkflowState.ts:73-91` reads
 * `?workflow=<id>` and fetches that route, `CosmicIEEE485SizingCalculator.tsx:291-306`
 * maps the response through `mapWorkflowToIEEE485Inputs`
 * (`src/lib/project-workflow/calculator-bridge.ts:39-61`, no length cap on
 * `params.loads`) and calls `setLoads` directly, bypassing `+ Add Load`.
 * `playwright.preview.config.ts:63` sets `serviceWorkers: "block"`, so
 * `page.route()` genuinely intercepts this same-origin request.
 *
 * ─── SKIP IS NOT PASS (SPEC §8.A) ───────────────────────────────────────────
 *
 * Self-skips unless a Workers-runtime config ran it. A run where this case
 * SKIPPED is not an acceptance, and the tester must report it as
 * SKIPPED-with-reason rather than green. Separately: if the seed fails to
 * paginate the table, this test FAILS LOUDLY with the observed counts — it does
 * not skip and does not pass. A single-page Load Details table means RA-4 was
 * never exercised, which is indistinguishable from not running it.
 *
 * QUOTA: one compute + one DRAFT download in this file's own cookie jar. Draft
 * costs 0 credits (`useAuthenticatedPDFDownload.ts:102-108`), so no credit gate.
 * Draft is also the correct tier for RA-4: both header rows carry no tier
 * condition (`IEEE485PDFReport.tsx:451-455`, `:699-703`).
 *
 * Filename must end exactly `.runtime.spec.ts` or `testMatch`
 * (`playwright.preview.config.ts:42`) never collects it — silently.
 */
import { test, expect } from "@playwright/test";
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-413/410/323/335 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import type { LoadStep } from "../src/lib/calculations/shared/types";
import {
  extractPdfPageTexts,
  headerRepetitionArms,
  normalizePdfText,
  DUTY_HEADER_NEEDLE,
  LOAD_HEADER_NEEDLE,
} from "./fixtures/pdf-text";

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
  "so EBATT-440 §8.A RA-4 cannot run without it.";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;
const SETTLE_TIMEOUT_MS = 30_000;

/**
 * More rows than ONE A4 page can hold wherever the table starts: 841.89 pt minus
 * 2 × 30 pt padding (IEEE485PDFReport.tsx `styles.page`) over the 24 pt
 * `minHeight` of every wrap={false} row (`styles.tableRow`) is 32 rows, one of
 * them the fixed header, so at most 31 load rows per page. 24 stopped
 * paginating once the content above the table grew (#804 / EBATT-693: nightly
 * 43311304414, 8 pages, rows on 1). A count derived from page capacity cannot
 * go stale that way.
 */
const SEEDED_LOAD_COUNT = 40;

const WORKFLOW_ID = "ebatt-440-ra4";

/**
 * ─── THE ROW MARKER MUST LAND IN A TABLE CELL ───────────────────────────────
 *
 * The per-page oracle's `hasRows` arm answers "did Load Details TABLE ROWS land
 * on this page". The marker must therefore be a string the row itself prints.
 * `IEEE485PDFReport.tsx:463-476` renders exactly six cells per row — type,
 * `power.toFixed(2)`, `current.toFixed(1)`, `startTime`, `endTime`,
 * `duration` — and NO description cell. The load `description` is rendered in a
 * separate "Load Descriptions:" bullet list (`:478-493`) which is a SIBLING of
 * the table container (closed at `:477`), so description markers label the
 * BULLET pages, not the row pages. That is the mistake this file previously
 * made, and it would have reported a Sprint-1 browser-renderer defect that did
 * not exist.
 *
 * `power` is the cell chosen, following the `ieee485-pdf-report-fixture.ts:60-78`
 * idiom of picking the one numeric field whose value can be made
 * collision-proof by construction:
 *
 *   - It is rendered ONCE in the whole document (`load.power.toFixed(2)`, the
 *     only `load.power` reference in `IEEE485PDFReport.tsx`), and we control it
 *     exactly — the seed passes through `mapWorkflowToIEEE485Inputs`
 *     (`calculator-bridge.ts:47,59`) as the same `LoadStep[]`, unmodified.
 *   - The `.13` fingerprint keeps the token off round numbers. The other 2-dp
 *     figures in this document are ampere-hour capacities
 *     (`cellSizeContribution`, `cumulativeCellSize`, `uncorrectedCellSize`),
 *     which at 48 V and these powers land in the thousands, far from 100-215;
 *     `Kt (h)` renders 5 dp (EBATT-788) and `current` 1 dp.
 *   - `headerRepetitionArms` matches markers as whole space-delimited tokens,
 *     so even an exact digit run inside a longer number cannot count as a row.
 *
 * The marker string is derived from the SAME function that produces the seeded
 * value, so a float-representation surprise cannot desynchronise the two.
 */
const LOAD_POWER_BASE_KW = 100.13;
const LOAD_POWER_STEP_KW = 5;

/** The kW value seeded into row `i` (0-based). */
function loadPowerKw(i: number): number {
  return LOAD_POWER_BASE_KW + i * LOAD_POWER_STEP_KW;
}

/** That row's Power (kW) cell, exactly as `IEEE485PDFReport.tsx:468` prints it. */
function powerCellMarker(i: number): string {
  return loadPowerKw(i).toFixed(2);
}

/**
 * Human-readable per-row label, carried in `description`. NOT the row oracle —
 * see above; it renders only in the bullet list. It is kept because it makes a
 * failing artifact readable by hand, and because a real report carries them.
 */
function loadDescription(index: number): string {
  return `EBATT-440-LOAD-${index}-OF-${SEEDED_LOAD_COUNT}`;
}

/**
 * `n` staggered `LoadStep`s. Field list is from
 * `src/lib/calculations/shared/types.ts:35-46` — the OWNER of this type;
 * `generated/types.ts` only re-exports it (#646).
 *
 * Staggered start/end times keep the duty-cycle worksheet from collapsing every
 * row into one period, so the second table has a chance to paginate too.
 *
 * `current: 0` is deliberate and inert: the engine derives the load current
 * from power itself (`engine-ieee485.ts:103`, `(load.power * 1000) /
 * systemVoltage`), so the seeded field feeds nothing but the report's own
 * Current (A) cell.
 */
function seededLoads(n: number): LoadStep[] {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    type: "dc" as const,
    power: loadPowerKw(i),
    current: 0,
    startTime: i * 5,
    endTime: 60 + i * 5,
    duration: 60,
    powerFactor: 1,
    inverterEfficiency: 0.95,
    description: loadDescription(i + 1),
  }));
}

test.use({ acceptDownloads: true });

test("[EBATT-440 §8.A RA-4] the Load Details column headers repeat onto continuation pages at the edge", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  // Higher than #3b's 120s: this adds a seeded navigation and computes 24 loads
  // rather than one.
  test.setTimeout(180_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  // Registered BEFORE navigation: `useWorkflowState`'s fetch fires from a mount
  // effect, so a route registered after `goto` would miss it.
  await page.route("**/api/v1/project-workflow/*/state*", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        result: {
          workflowId: WORKFLOW_ID,
          workflowState: "active",
          // The consumer gate at CosmicIEEE485SizingCalculator.tsx:293 accepts
          // exactly ready | running | complete.
          stepStatus: "ready",
          requirements: null,
          inputParams: {
            batteryType: "vrla",
            systemVoltage: 48,
            temperature: 25,
            designMargin: 1.15,
            loads: seededLoads(SEEDED_LOAD_COUNT),
          },
        },
      }),
    }),
  );

  const resp = await page.goto(`${PAGE_PATH}?workflow=${WORKFLOW_ID}`);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${PAGE_PATH} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  // The seed landed in the FORM before anything else is asserted. Without this,
  // a silently-ignored stub would surface later as "the table did not paginate",
  // pointing at the renderer instead of at the seam.
  await expect(
    page.locator('input[id^="load-power-"]'),
    `the ?workflow= seed did not reach the calculator — expected ` +
      `${SEEDED_LOAD_COUNT} load rows. Check the consumer gate at ` +
      "CosmicIEEE485SizingCalculator.tsx:293 and mapWorkflowToIEEE485Inputs " +
      "(calculator-bridge.ts:39-61).",
  ).toHaveCount(SEEDED_LOAD_COUNT, { timeout: VISIBLE_TIMEOUT_MS });

  await clickCalculateAndAssertAccepted(page);

  const downloadButton = page.getByRole("button", { name: "Download PDF" });
  await expect(downloadButton).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(
    downloadButton,
    "Download PDF stayed disabled — it is gated on " +
      "`authentication.isAuthenticated` (CosmicIEEE485SizingCalculator.tsx:809-811), " +
      "so E2E_SESSION_COOKIE was set but not accepted by the edge",
  ).toBeEnabled({ timeout: VISIBLE_TIMEOUT_MS });

  // The #3b download flow, verbatim in shape.
  await downloadButton.click();
  await page.getByText("Draft Report", { exact: true }).click();

  const confirm = page.getByRole("button", { name: /Download Report/i });
  await expect(confirm).toBeEnabled({ timeout: SETTLE_TIMEOUT_MS });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: SETTLE_TIMEOUT_MS }),
    confirm.click(),
  ]);

  const pages = await extractPdfPageTexts(download);
  const rowMarkers = Array.from({ length: SEEDED_LOAD_COUNT }, (_, i) =>
    powerCellMarker(i),
  );
  const arms = headerRepetitionArms(pages, LOAD_HEADER_NEEDLE, rowMarkers);
  const rowPages = arms.filter((a) => a.hasRows).length;
  console.log(
    `[EBATT-440 RA-4] per-page arms: ${arms
      .map((a, i) => `p${i + 1}:${a.hasRows ? "R" : "-"}${a.hasHeader ? "H" : "-"}`)
      .join(" ")}`,
  );

  // ─── MEASURE-FIRST GATE ─────────────────────────────────────────────────────
  // Every assertion below is over `arms`, and `[].every(...)` is TRUE. Non-vacuity
  // is established BEFORE the repetition claim, not after it.
  expect(
    pages.length,
    "unpdf extracted no pages from the downloaded report — an EXTRACTOR " +
      "failure, not evidence about the document",
  ).toBeGreaterThan(0);
  expect(
    rowPages,
    `none of the ${pages.length} extracted pages carried a seeded Power (kW) ` +
      `cell (${powerCellMarker(0)}…${powerCellMarker(SEEDED_LOAD_COUNT - 1)}). ` +
      "Either the seeded powers did not reach the PDF or the extraction stopped " +
      "space-separating cells — an EXTRACTOR/SEED complaint, not evidence about " +
      "the renderer. The header assertion below would be vacuous.",
  ).toBeGreaterThan(0);

  if (rowPages < 2) {
    // NOT a skip. A single-page Load Details table means RA-4's subject —
    // a CONTINUATION page — does not exist in this artifact, so the assertion
    // would be green without ever having been exercised. SPEC §8.A: "Skip is
    // not pass." Raising SEEDED_LOAD_COUNT is the fix, not relaxing this.
    expect(
      rowPages,
      `the Load Details table did not paginate: ${SEEDED_LOAD_COUNT} seeded ` +
        `loads produced ${pages.length} PDF page(s) with rows on ${rowPages} of ` +
        "them. RA-4 asserts a property of CONTINUATION pages, so a single-page " +
        "table cannot exercise it. Raise SEEDED_LOAD_COUNT (plan risk R2) and " +
        "re-run — do not weaken this gate.",
    ).toBeGreaterThanOrEqual(2);
  }

  // RA-4 POSITIVE ARM — the Sprint 1 fix: every page carrying rows carries the
  // header above them.
  const missingHeader = arms
    .map((a, i) => ({ ...a, page: i + 1 }))
    .filter((a) => a.hasRows && !a.hasHeader);
  expect(
    missingHeader.map((a) => a.page),
    `Load Details rows continued onto ${missingHeader.length} page(s) with no ` +
      `column-header row above them (pages ${missingHeader
        .map((a) => a.page)
        .join(", ")} of ${pages.length}). This is the EBATT-440 defect 1 ` +
      "signature: `fixed` on IEEE485PDFReport.tsx:451-455 did not repeat the " +
      "header in the BROWSER renderer, though it does under renderToBuffer. Do " +
      "NOT weaken this assertion — it is a finding about Sprint 1's mechanism.",
  ).toEqual([]);

  // RA-4 NEGATIVE ARM — and no header leaked onto a page carrying no rows, the
  // "wrong `fixed`" shape. Without this, stamping the header onto every page
  // (including the cover) would satisfy the positive arm.
  //
  // The "Load Descriptions:" bullet list (`IEEE485PDFReport.tsx:478-493`) is the
  // page shape this arm has to be right about, because 24 bullets can spill onto
  // a page of their own AFTER the table ends. Such a page carries no Power (kW)
  // cell, so `hasRows` is correctly false, and it must carry no header either:
  // the `fixed` header's parent is the table container closed at `:477`, which
  // the bullet list sits outside, and Sprint 1 MEASURED "0 pages WITHOUT rows
  // carry it" under `renderToBuffer` (`IEEE485PDFReport.tsx:436-443`). So a hit
  // here is a genuine finding — the browser build repeating a `fixed` element
  // beyond its parent's page span — and not an artefact of marker choice.
  const strandedHeader = arms
    .map((a, i) => ({ ...a, page: i + 1 }))
    .filter((a) => !a.hasRows && a.hasHeader);
  expect(
    strandedHeader.map((a) => a.page),
    `a Load Details column-header row rendered on ${strandedHeader.length} ` +
      "page(s) that carry no load rows — the header is repeating beyond its own " +
      "table (its parent View closes at IEEE485PDFReport.tsx:477).",
  ).toEqual([]);

  // ─── THE DUTY CYCLE WORKSHEET IS NOT MEASURED HERE, AND WHY ─────────────────
  //
  // The worksheet header (`IEEE485PDFReport.tsx:699-712`) carries the same
  // Sprint 1 `fixed`, and an earlier draft of this file asserted it — over the
  // LOAD row markers. That was wrong twice over: it selected Load Details pages
  // and then demanded the worksheet's header on them, and because the gate above
  // has already forced those pages to number >= 2, its "not paginated" branch
  // could never run. A guaranteed-RED assertion is worse than no assertion.
  //
  // It is not fixable from this vehicle. A worksheet row prints only
  // engine-computed figures (`:713-748`: periodNumber, startTime, loadAtEnd,
  // loadChange, timeToEnd, Kt, cellSizeContribution, cumulativeCellSize), and
  // the periods are derived from the seeded loads by
  // `calculateIEEE485BatterySize`. Nothing here can pin an exact rendered string
  // to a row the way `powerCellMarker` pins the Load Details rows, so there is no
  // honest `hasRows` arm to build — the node-side guard can only do it because
  // `ieee485-pdf-report-fixture.ts:70` INJECTS `cumulativeCellSize: 1000 + i`.
  //
  // So: observation only, no assertion. The worksheet's header repetition stays
  // covered under `renderToBuffer` by
  // `src/__tests__/reports/ieee485-table-header-repetition.test.ts`, and remains
  // UNMEASURED in the browser renderer. The tester must report it that way — an
  // assertion that did not run is not an assertion that passed.
  const dutyHeaderPages = pages.filter((p) =>
    normalizePdfText(p).includes(DUTY_HEADER_NEEDLE),
  ).length;
  console.log(
    "[EBATT-440 RA-4] Duty Cycle Worksheet header repetition NOT MEASURED in " +
      "the browser renderer (no per-row marker is constructible from a seeded " +
      `input — see the comment above). Observed only: ${dutyHeaderPages} of ` +
      `${pages.length} page(s) carry "${DUTY_HEADER_NEEDLE}". Report as ` +
      "NOT MEASURED, not as passed.",
  );

  console.log(
    `[EBATT-440 RA-4] EXECUTED — ${SEEDED_LOAD_COUNT} seeded loads produced ` +
      `${pages.length} PDF page(s), ${rowPages} carrying Load Details rows.`,
  );
});
