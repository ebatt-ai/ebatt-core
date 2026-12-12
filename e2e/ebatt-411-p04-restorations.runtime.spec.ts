/**
 * EBATT-411 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview (not a vitest mock), that the two P04 surfaces restored by
 * Sprints 1-2 actually work in a browser on the DEFAULT production path of the
 * Cosmic calculator.
 *
 * Green vitest is structurally insufficient here for a specific, mechanical
 * reason: the Sprint 1/2 unit suite mocks `useIEEE485CalculatorState` wholesale
 * (`src/__tests__/tools/cosmic-ieee485-p04-restorations.test.tsx:30-31`), so the
 * component is rendered against a stubbed hook. Those tests assert that markup
 * exists — never that the hook derives the right numbers, that the description
 * survives into the compute payload, or that the selection endpoint is
 * reachable. Those are exactly the three things a user depends on, and only a
 * browser can show them.
 *
 *   RA-1 (anonymous, DEFAULT variant): filling the restored per-load Description
 *        input puts that string into `loads[0].description` of the POST
 *        /api/v1/calculate/ieee485 body, and the restored per-load readout shows
 *        live DERIVED values (not the seeded literals). Proves the Sprint 1
 *        restoration reaches the payload that feeds the paid PDF's props
 *        (`CosmicIEEE485SizingCalculator.tsx:374-384`).
 *   RA-2 (auth stubbed): the Sprint 2 "Find Best Battery for This Requirement"
 *        button appears behind its full five-condition gate
 *        (`CosmicIEEE485SizingCalculator.tsx:1588-1592`), actually POSTs
 *        /api/v1/batteries/select, renders the recommendation, and then hides
 *        itself — the Legacy hide-once-answered parity. This entry point has
 *        never been driven in a browser; that hole is what this case closes.
 *
 * Both cases self-skip unless the Workers-runtime config ran them
 * (E2E_RUNTIME_CONFIG, set by playwright.preview.config.ts:38) or an external
 * preview URL is provided (E2E_PREVIEW_BASE_URL). Auto-discovered by that
 * config's `**\/*.runtime.spec.ts` testMatch (:42).
 *
 * The browser workflow runs this NON-BLOCKING (continue-on-error + `|| true`),
 * so A GREEN CI RUN IS NOT EVIDENCE THAT §8.A PASSED — the Tester must run it
 * and read the per-case result. A run where every case skipped is
 * `outcome: "partial"`, not success (EBATT-410 header :34-37).
 *
 * Neither case needs a seeded session or D1 row: RA-2 stubs auth at the network
 * edge via `page.route`, which is reliable here only because
 * playwright.preview.config.ts:63 sets `serviceWorkers: "block"` (the EBATT-368
 * hazard). Do not edit that config.
 *
 * Every line number cited in this file was measured against `c9040d8c`, the
 * Sprint 2 branch tip, and is stated as such so the next reader re-verifies
 * rather than trusts. Locators anchor on STRINGS and id-prefixes, never on line
 * numbers (spec §2.5).
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// in e2e/ — the ebatt-410-cosmic-deliverables.runtime.spec.ts:40-42 idiom.
import {
  clickCalculateAndAssertAccepted,
  IEEE485_CALC_PATH,
} from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not populate Symbol.for('__cloudflare-context__'), does not " +
  "exercise the live edge, and proves nothing (spec §8.A).";

/** The submit control — same string the shared compute fixture clicks. */
const CALC_BUTTON = "Calculate Battery Capacity";

/** The Sprint 2 entry point, byte-identical to Legacy :1387 for P06's parity
 *  guard (`CosmicIEEE485SizingCalculator.tsx:1600` @ c9040d8c). */
const FIND_BATTERY_LABEL = "Find Best Battery for This Requirement";

/** Distinctive enough that a match cannot be an accident of the seeded row
 *  ("Main DC Load", useIEEE485CalculatorState.ts:156 @ c9040d8c). */
const DESCRIPTION = "E2E Rectifier Bank";

/**
 * Expected per-load readout strings (`CosmicIEEE485SizingCalculator.tsx`
 * :1375-1377 @ c9040d8c). Derivations, so a reviewer can check the arithmetic
 * instead of trusting it — all three verified against source:
 *
 *   Duration = max(0, endTime − startTime) = 180 − 0 = 180
 *              (useIEEE485CalculatorState.ts:565-572)
 *   Current  = (power × 1000) / voltage = 10 × 1000 / 48 = 208.333… → toFixed(1)
 *              (DC branch :239; default systemVoltage "48" at src/lib/config.ts:10)
 *   Energy   = (power × duration) / 60 = 10 × 180 / 60 = 30 → toFixed(2)
 *              (display-only derivation at :1377)
 *
 * The seeded row is `type: "dc"`, so the DC branch applies and the AC
 * kVA-labelled-as-kWh caveat recorded by the Sprint 1 reviewer does not touch
 * these assertions.
 */
const EXPECTED_DURATION = "Duration: 180 min";
const EXPECTED_CURRENT = "Current: 208.3 A";
const EXPECTED_ENERGY = "Energy: 30.00 kWh";

/** Heading rendered by the real BatterySelectionResults.tsx:270. Deliberately
 *  NOT `data-testid="battery-selection-results"` — that testid exists only in
 *  the vitest STUB used by the unit suites; the production component renders no
 *  such attribute, so copying the unit locator would yield a case that can only
 *  ever fail. */
const RECOMMENDATION_HEADING = "Recommended Battery";

const STUB_MODEL_NAME = "E2E-STUB-VRLA-100";

/**
 * The selection stub envelope. `handleFindBestBattery` checks `data.success`
 * then assigns `data.result` WITHOUT re-validating, so this carries only the
 * fields BatterySelectionResults actually reads — deliberately NOT
 * schema-complete (spec §4.3). Field-by-field justification:
 *   recommendation.battery.*        — RecommendationCard
 *   recommendation.score.*          — ScoreBreakdown + composite badge
 *   recommendation.configuration.*  — RecommendationCard; capacityMarginPercent
 *                                     and totalWeightKg are `.toFixed()`'d so
 *                                     they MUST be numbers (totalWeightKg may be
 *                                     null, guarded)
 *   recommendation.reasoning        — RecommendationCard guards on `.length`
 *   alternatives                    — BatterySelectionResults guards on `.length`
 *   excluded                        — ExclusionExplanations → NoMatchesNotice.tsx
 *                                     `excluded.length`, unguarded; REQUIRED by
 *                                     selectionResultSchema (#804)
 *   metadata.criteriaUsed           — BatterySelectionResults reads
 *                                     `criteriaUsed.systemVoltage`, unguarded
 *   metadata.*                      — the "N of M batteries matched · …ms" line
 *
 * If `[RA-2]` fails with the heading missing, check first for a newly unguarded
 * field of `SelectionResult` (#804).
 */
const SELECTION_ENVELOPE = {
  success: true,
  result: {
    recommendation: {
      battery: {
        id: "e2e-stub-battery-1",
        model_name: STUB_MODEL_NAME,
        manufacturer: "E2E Stub Co",
        chemistry: "VRLA",
        nominal_voltage: 12,
        nominal_capacity_ah: 100,
      },
      score: {
        composite: 87,
        capacityFit: 90,
        dischargeRateAdequacy: 85,
        weightEfficiency: 80,
      },
      configuration: {
        cellsInSeries: 4,
        stringsInParallel: 2,
        totalUnits: 8,
        capacityMarginPercent: 18.5,
        totalWeightKg: 240,
      },
      reasoning: [],
    },
    alternatives: [],
    excluded: [],
    metadata: {
      // BatterySelectionResults.tsx reads criteriaUsed.systemVoltage with no
      // guard; 48 is the hook's own fallback in the select request body.
      criteriaUsed: { systemVoltage: 48 },
      candidatesEvaluated: 12,
      candidatesFiltered: 3,
      processingTimeMs: 42,
    },
  },
};

/** Navigate and assert the response is not a 5xx — a route-2xx is itself part
 *  of the §8.A guard (ebatt-410-cosmic-deliverables.runtime.spec.ts:78-87). */
async function gotoAndAssertOk(page: Page, path: string): Promise<number> {
  const resp = await page.goto(path);
  expect(resp, `GET ${path} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${path} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
  return status;
}

/**
 * Drive the single SEEDED row. Do NOT click "+ Add Load" — it appends a
 * zero-power row the server rejects at `loads.1.power`
 * (`addLoad` at useIEEE485CalculatorState.ts:535, `power: 0` at :539 @ c9040d8c).
 *
 * FILL ORDER IS LOAD-BEARING AND MUST NOT BE REORDERED (spec §7.2). The seeded
 * `current: 208.33` is a hard-coded literal (useIEEE485CalculatorState.ts:145-158)
 * that `updateLoad` only recomputes on a power/type/powerFactor/inverterEfficiency
 * edit (:576-587). Filling `power` FIRST is what makes the readout assertion read
 * a RECOMPUTED value rather than the seeded literal.
 */
async function fillSeededLoad(page: Page): Promise<void> {
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  await page.locator('input[id^="load-desc-"]').first().fill(DESCRIPTION);
}

test("[RA-1] anonymous → the restored Description reaches the compute payload", async ({
  page,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // DELIBERATELY NO `ui` COOKIE. Its absence IS part of the assertion: it proves
  // the DEFAULT path serves these controls, not a variant nobody is served.
  await gotoAndAssertOk(page, PAGE_PATH);

  // Non-vacuity guard: prove the calculator hydrated before asserting on it.
  // Without this a blank page or a 500 could make later locators fail for the
  // wrong reason.
  await expect(page.getByRole("button", { name: CALC_BUTTON })).toBeVisible({
    timeout: 60_000,
  });

  await fillSeededLoad(page);

  // The Sprint 1 readout, showing DERIVED values.
  const readout = page.locator('[data-testid^="load-readout-"]').first();
  await expect(readout).toContainText(EXPECTED_DURATION, { timeout: 30_000 });
  await expect(readout).toContainText(EXPECTED_CURRENT, { timeout: 30_000 });
  await expect(readout).toContainText(EXPECTED_ENERGY, { timeout: 30_000 });

  // Register BEFORE the click — page.waitForRequest only starts listening when
  // called, so registering after clickCalculateAndAssertAccepted would race it.
  const computeRequest = page.waitForRequest(
    (r) =>
      r.method() === "POST" && new URL(r.url()).pathname === IEEE485_CALC_PATH,
    { timeout: 30_000 },
  );

  // Throws a named error unless the POST was accepted 200, reading the body on
  // refusal — reused rather than hand-rolled precisely so an HTML 500 page is
  // reported as text instead of being swallowed by a JSON.parse (the defect the
  // EBATT-409 reviewer found in a hand-rolled probe).
  await clickCalculateAndAssertAccepted(page);

  const postData = (await computeRequest).postData() ?? "{}";
  const body = JSON.parse(postData);

  // The point of RA-1. On failure, name the ACTUAL payload shape rather than
  // weakening the assertion to toBeDefined() (plan fallback F3).
  expect(
    body.loads?.[0]?.description,
    `loads[0].description should carry the restored Description input. ` +
      `Actual payload: ${postData.slice(0, 400)}`,
  ).toBe(DESCRIPTION);
});

test("[RA-2] authed (stubbed) → Find Best Battery appears and drives the engine", async ({
  page,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Auth is stubbed at the network edge, NOT via a seeded session — so this case
  // needs no seeded D1 row and no E2E_SESSION_COOKIE (spec §5 Sprint 3 honesty
  // note). `authentication.isAuthenticated` is read from this response's
  // `authenticated`/`user` fields (useAuthenticatedPDFDownload.ts:126-140 @
  // c9040d8c). The fetch fires ON MOUNT, so the route MUST be registered before
  // goto.
  let authCheckCount = 0;
  await page.route("**/api/auth/check", (route) => {
    authCheckCount += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
      }),
    });
  });

  let selectPostCount = 0;
  await page.route("**/api/v1/batteries/select", (route) => {
    selectPostCount += 1;
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify(SELECTION_ENVELOPE),
    });
  });

  // NOTE: /api/credits/balance is deliberately NOT stubbed. It will 401 against
  // this stub and the hook handles a non-ok response gracefully — it only reads
  // the body when `response.ok`, and swallows a throw in its catch
  // (useAuthenticatedPDFDownload.ts:164-186 @ c9040d8c). Nothing here asserts
  // on it; it is called out only because it adds mount latency, which is what
  // the 60 s locator timeouts below absorb.
  await gotoAndAssertOk(page, PAGE_PATH);

  await expect(page.getByRole("button", { name: CALC_BUTTON })).toBeVisible({
    timeout: 60_000,
  });

  // If the stub were bypassed, the gate could never open and the failure below
  // would be misread as a Sprint 2 defect. Name the harness explicitly instead
  // (plan fallback F4).
  expect(
    authCheckCount,
    "the /api/auth/check stub must have been intercepted — if this is 0 the " +
      "auth stub was bypassed and any gate failure below is a HARNESS finding, " +
      "not a Sprint 2 defect",
  ).toBeGreaterThan(0);

  await fillSeededLoad(page);

  // The button is gated on `ieee485Result` too, so a real accepted compute is a
  // precondition, not decoration.
  await clickCalculateAndAssertAccepted(page);

  const findBtn = page.getByRole("button", { name: FIND_BATTERY_LABEL });
  await expect(findBtn).toBeVisible({ timeout: 60_000 });
  await findBtn.click();

  await expect(page.getByText(RECOMMENDATION_HEADING)).toBeVisible({
    timeout: 30_000,
  });
  await expect(page.getByText(STUB_MODEL_NAME)).toBeVisible({ timeout: 30_000 });

  // The click must have really driven the engine, not just flipped local state.
  expect(
    selectPostCount,
    "the button must actually POST /api/v1/batteries/select",
  ).toBe(1);

  // `!selectionResult` is one of the gate conditions
  // (CosmicIEEE485SizingCalculator.tsx:1590 @ c9040d8c), so the button hides
  // once answered — the Legacy :1380 parity.
  await expect(findBtn).toHaveCount(0);
});
