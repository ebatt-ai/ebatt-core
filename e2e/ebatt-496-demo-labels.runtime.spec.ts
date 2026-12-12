/**
 * EBATT-496 §8.A browser leg — the two relabelled quantities as a REAL BROWSER
 * renders them, on a real Workers runtime.
 *
 * WHY A BROWSER LEG IS NEEDED AT ALL. Both surfaces arrive through
 * `dynamic(..., { ssr: false })`, so neither string is in the HTML the server
 * returns: a `curl … | grep` against the preview finds nothing, and that absence
 * is meaningless in either direction (the trap
 * `verify-ieee485-baseline-runtime.ts:250-251` warns about). The browser-free
 * probe `scripts/verify-ebatt-496-dc-labels-runtime.ts` proves the API premise
 * and that ZERO numbers moved; only this file can prove what the demo audience
 * on 25 September actually reads.
 *
 * NON-BLOCKING BY SPEC (§8.A "linked, not run"). This spec is registered in the
 * `continue-on-error: true` browser lane and is NEVER a required context. It is
 * NOT run inside the gating tester dispatch — that would need an `opennext
 * build` + Chromium, which false-halts the spec (#333).
 *
 *   A1 — DC configurator: a recommendation card reads "Three-phase" / "Single-
 *        phase", and NO card anywhere renders the old `N V supply`.
 *   A2 — IEEE 485 (Cosmic): after a real compute, the factor tile reads
 *        "Temperature correction factor" and the retired "Temperature Factor
 *        (Kt)" is absent.
 *   A3 — IEEE 485 (Legacy): same claim on the parity oracle.
 *   A4 — BOTH variants: `Kt` appears ONLY inside the duty-cycle worksheet —
 *        the actual point of the spec (one symbol, one meaning, per screen).
 *
 * ─── WHAT THIS FILE DOES NOT PROVE — do not report it as covered ────────────
 *
 * The compliance certificate's two relabelled rows (`IEEE485ComplianceCert.tsx`
 * :102/:171) are `@react-pdf/renderer` nodes. They NEVER enter the DOM, so no
 * `page.locator` can reach them. Their coverage is
 * `src/__tests__/compliance-cert-ieee485.test.ts` (value-level, both rows) and
 * `src/components/tools/__tests__/ieee485-temperature-label.test.tsx` (the
 * shared constant). A STATED gap, not an unnoticed one — do not add a runtime
 * leg that appears to cover it.
 *
 * A1 stubs `/api/v1/dc-systems/recommend` (the `ebatt-305` S6-3 idiom) because
 * this is a pure RENDER claim: the label must be right for whatever the API
 * returns. That the real catalogue only ever returns 2 or 3 is asserted against
 * live D1 by assertion C of the browser-free probe — the two are complementary,
 * and neither alone is the §8.A gate.
 *
 * The recommend button is sign-in gated (`DcConfiguratorStack.tsx`,
 * `recommendDisabled`), so `/api/auth/check` is stubbed authenticated as in
 * every sibling DCSC browser test (`installAuthCheckCounter`).
 *
 * A2/A3 run a REAL compute, so they spend anon quota (the budget
 * `ebatt-413` has to ration). Two computes, one per variant.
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
// Relative (not "@/") import per the e2e house rule. `import type` is erased at
// compile time — no runtime src/ dependency.
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";
import { SIGN_IN_CTA_TEXT } from "./fixtures/dcsc-gate-state";
import {
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const IEEE485_PATH = "/tools/ieee-485-battery-sizing";
const DCSC_PATH = "/tools/dc-system-configurator";

/** A real Workers edge cold-start is slow; these only elapse on failure. */
const VISIBLE_TIMEOUT_MS = 60_000;

/** Pre-click gate assertion budget — the donor idiom (ebatt-463…:59). */
const GATE_ASSERT_TIMEOUT_MS = 10_000;

/** The corrected strings (Phase 2) and the retired one they replaced. */
const CORRECT_TEMP_LABEL = /Temperature correction factor/i;
const RETIRED_TEMP_LABEL = /Temperature\s+Factor\s*\(\s*Kt\s*\)/i;

/** The defect: a phase/pole count rendered as a voltage. */
const VOLTAGE_SUFFIX = /\d+\s*V supply/;

/**
 * Below this, an "absence" assertion is passing because nothing rendered rather
 * than because the copy is correct. The calculator's own visible copy runs to
 * several thousand characters; 500 is far under that and far over an error
 * page's.
 */
const MIN_RENDERED_TEXT_CHARS = 500;

/** Navigate and assert the response is not a 5xx — a route-2xx IS the first leg
 *  of §8.A (green CI ≠ live edge). */
async function gotoAndAssertOk(page: Page, path: string): Promise<void> {
  const resp = await page.goto(path);
  expect(resp, `GET ${path} returned no response`).not.toBeNull();
  const status = resp!.status();
  expect(
    status >= 200 && status < 400,
    `GET ${path} returned ${status} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);
}

/* ───────────────────────── A1 — the DC card ───────────────────────── */

/** Canned fixture, local by design (the `ebatt-305` plan-D1 convention).
 *  `chargerInputSupply` is the ONLY field under test. */
function mkPayload(
  id: number,
  chargerInputSupply: number,
): DcRecommendApiResult["recommendation"]["cheapest"] {
  return {
    system: {
      id,
      batteryVoltage: 108,
      chargerAmps: 198,
      batteryCapacityAmpHours: 750,
      chargerEnclosureHeightMm: 2000,
      chargerEnclosureWidthMm: 800,
      chargerEnclosureDepthMm: 600,
      chargerEnclosureDescription: "Freestanding charger cabinet",
      batteryEnclosureHeightMm: 1600,
      batteryEnclosureWidthMm: 800,
      batteryEnclosureDepthMm: 600,
      batteryEnclosureDescription: "Battery stand",
      chargerInputSupply,
      chargerInputMcbPolesCount: chargerInputSupply,
      chargerInputMcbPolesRating: 63,
      vendorDescription: `Vendor system ${id}`,
      countryOfOrigin: "Australia",
      originLatitudeDeg: -33.92101,
      originLongitudeDeg: 151.184037,
      totalPrice: 38500,
      currencyType: "AUD",
    },
    surplusChargingCapacity: 0.0759,
    surplusBatteryCapacity: 0.06479,
    typicalHeatLoadW: 2673,
    footprintSqMm: 1640000,
    genericSystemId: `GS-${id}`,
    landedCostCurrencyConversion: 0.65,
    deliveryCostFactor: 1.05,
    estimatedLandedCost: 26280,
    landedCostCurrency: "USD",
    reviewStatus: "unreviewed",
    dataVintage: "2019-2020",
    priceIndicative: true,
  };
}

const REQUIREMENT: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 500,
  totalEnergyDemandWh: 4000,
  designEnergyDemandWh: 4800,
  optimumBatteryCapacityAh: 71.9,
  continuousLoadCurrentA: 4.63,
  optimumChargerContinuousRatingA: 11.8,
};

/** One card per phase count, so BOTH branches of `inputSupplyLabel` render. */
const RECOMMEND_RESULT: DcRecommendApiResult = {
  requirement: REQUIREMENT,
  recommendation: {
    cheapest: mkPayload(12956, 3),
    smallest: mkPayload(12622, 2),
    candidateCount: 978,
    deliveryEstimated: true,
  },
  skippedOriginRows: 0,
};

test("[A1] DC recommendation cards name the phase, never a voltage", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const authProbe = await installAuthCheckCounter(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: REQUIREMENT, metadata: {} }),
    }),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: RECOMMEND_RESULT, metadata: {} }),
    }),
  );

  await gotoAndAssertOk(page, DCSC_PATH);
  // The §2.3 defaults leave exactly these two fields empty.
  await page.locator("#dc-load-power-1").fill("500");
  await page.locator("#dc-load-duration-1").fill("480");

  await withAuthProbeDiagnostics(authProbe, async () => {
    await expect(
      page.getByRole("link", { name: SIGN_IN_CTA_TEXT, exact: true }),
      "DCSC right panel shows the anonymous sign-in CTA despite the stubbed authenticated /api/auth/check — the gate is held by auth, not validation",
    ).toHaveCount(0, { timeout: GATE_ASSERT_TIMEOUT_MS });
    await expect(
      page.getByRole("button", { name: "Get recommendations", exact: true }),
      "the recommend button never became enabled; read the settled disjunct (auth, validation, or an in-flight recommend) off the attached failure snapshot",
    ).toBeEnabled({ timeout: GATE_ASSERT_TIMEOUT_MS });
  }, page);

  await page.getByRole("button", { name: "Get recommendations", exact: true }).click();

  await expect(page.getByText("Three-phase")).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
  await expect(page.getByText("Single-phase")).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  // The defect itself, as an absence — guarded against a vacuous pass by the
  // two positive assertions above, which prove cards actually rendered.
  const body = (await page.locator("body").innerText()) ?? "";
  expect(
    body,
    "a recommendation card still renders chargerInputSupply as a voltage (EBATT-496 defect 1)",
  ).not.toMatch(VOLTAGE_SUFFIX);
});

/* ─────────────── A2/A3/A4 — the IEEE 485 temperature tile ─────────────── */

/**
 * Drive a real compute, then assert the tile's copy and the `Kt` containment.
 *
 * The factor tiles live inside `{calculationDetails && (` — they do NOT exist
 * before a successful compute, so the compute must be AWAITED (not just
 * clicked) or every assertion below races an unmounted subtree. That await is
 * exactly what `clickCalculateAndAssertAccepted` provides, and a refusal is
 * reported as a refusal rather than as "element not found" 60 s later.
 */
async function assertTemperatureTile(page: Page, variant: string): Promise<void> {
  await clickCalculateAndAssertAccepted(page);

  await expect(
    page.getByText(CORRECT_TEMP_LABEL).first(),
    `${variant}: the factor tile does not read "Temperature correction factor"`,
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });

  const body = (await page.locator("body").innerText()) ?? "";

  // Non-vacuity precondition: without it the two absence assertions below pass
  // against an error page or an unmounted result block.
  expect(
    body.length,
    `${variant}: page rendered only ${body.length} chars — the absence assertions ` +
      "below would pass because nothing rendered, not because the copy is correct",
  ).toBeGreaterThan(MIN_RENDERED_TEXT_CHARS);

  expect(
    body,
    `${variant}: the retired "Temperature Factor (Kt)" label is still rendered`,
  ).not.toMatch(RETIRED_TEMP_LABEL);
}

/**
 * A4 — the SPEC'S ACTUAL POINT: `Kt` must appear only where it means the
 * capacity rating factor, i.e. inside the duty-cycle worksheet.
 *
 * Split across two helpers, so read them together. The ABSENCE half lives in
 * `assertTemperatureTile` above (the retired "Temperature Factor (Kt)" label is
 * body-wide absent); this helper asserts only the PRESENCE half — the worksheet
 * still has its `Kt (h)` column (EBATT-788: K_t in hours). Pinning the worksheet positively matters: deleting
 * the column would also satisfy a naive "Kt not in the tile" check while
 * destroying the very thing the relabel exists to protect.
 *
 * Neither helper alone is A4. A case tagged `[A4]` must call BOTH, for the
 * variant it names — the Legacy worksheet has its own `Kt (h)` header
 * (`LegacyIEEE485SizingCalculator.tsx:1671`), so the over-correction this
 * guards against is just as reachable there as on Cosmic.
 */
async function assertKtConfinedToWorksheet(page: Page, variant: string): Promise<void> {
  const worksheet = page.locator("table").filter({ hasText: "Period" }).first();
  await expect(
    worksheet.getByText("Kt (h)", { exact: true }).first(),
    `${variant}: the duty-cycle worksheet lost its Kt (h) column — that is the REAL Kt ` +
      "(the capacity rating factor) and EBATT-496 must not remove it",
  ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
}

test("[A2][A4] Cosmic IEEE 485 panel: tile reads 'Temperature correction factor', Kt only in the worksheet", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  await gotoAndAssertOk(page, IEEE485_PATH);
  await assertTemperatureTile(page, "Cosmic");
  await assertKtConfinedToWorksheet(page, "Cosmic");
});

test("[A3][A4] Legacy IEEE 485 panel: same claim on the parity oracle", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  if (baseURL === undefined) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // The cookie idiom from cosmic-008a-ieee485-happy-path.spec.ts:172.
  await context.addCookies([{ name: "ui", value: "legacy", url: baseURL }]);
  await gotoAndAssertOk(page, IEEE485_PATH);
  // Without this the case could silently re-run A2 against Cosmic and pass.
  await expect(
    page.locator("html"),
    "the ui=legacy cookie did not select the Legacy variant, so this case would " +
      "have re-tested Cosmic and passed for the wrong reason",
  ).toHaveAttribute("data-ui", "legacy");

  await assertTemperatureTile(page, "Legacy");
  await assertKtConfinedToWorksheet(page, "Legacy");
});
