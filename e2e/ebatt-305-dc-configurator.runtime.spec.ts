/**
 * EBATT-305 §8.3 browser checklist — three Playwright tests against a REAL
 * Workers runtime (non-blocking CI: e2e-runtime-acceptance.yml picks this
 * file up via the `**\/*.runtime.spec.ts` glob in playwright.preview.config.ts;
 * best-effort there per that workflow's header).
 *
 *   1 — builder interaction (anonymous): the single-scroll form (2026-08-14
 *       flatten) renders the load table AND the environment form — voltage
 *       select included — with zero clicks; "Add load step" adds a row;
 *       clicking the new row's Continuous radio moves the checked state
 *       (structural exactly-one, live).
 *   2 — sign-in CTA (anonymous): the right panel links to
 *       /auth/login?returnTo=… (the anonymous /api/auth/check is non-ok →
 *       unauthenticated → CTA).
 *   3 — flag visibility (route-intercepted): stub /api/auth/check +
 *       /api/v1/dc-systems/recommend (+ calculate, plan D5a — once auth is
 *       stubbed authenticated, the debounced calculate effect fires against
 *       the real route WITHOUT a real session and would 401; stubbing it
 *       removes a nondeterministic error state from the flag assertion);
 *       run the recommend flow (the cards render below the form since the
 *       2026-08-14 flatten); assert the INDICATIVE pill and the
 *       review-status notice on both cards.
 *
 * No FIXTURE/SESSION_CONFIG import (plan D5): tests 1–2 are anonymous by
 * design and test 3 stubs auth via page.route — no cookie forging anywhere,
 * so this spec runs without a seeded D1.
 *
 * This spec MUST NOT run against the default `next dev` config — it
 * self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is
 * provided.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import per the e2e house rule (auto-update.runtime.spec.ts
// L38–40). `import type` is erased at compile time — no runtime src/ dependency.
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
// Sprint 2 owns the CTA literal; import it rather than re-declaring a second
// copy that can drift from the component (EBATT-368 Sprint 4 plan §3 Phase 2).
import { SIGN_IN_CTA_TEXT } from "./fixtures/dcsc-gate-state";
// Sprint 5 owns the counting auth stub + its byte-identical body, shared with
// ebatt-330 so the two rows cannot drift apart (EBATT-368 Sprint 5 plan §4 P1).
import {
  installAuthCheckCounter,
  withAuthProbeDiagnostics,
} from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/dc-system-configurator";
/** Pre-click gate assertion budget — see the [S6-3] comment (EBATT-368 §3 P2). */
const GATE_ASSERT_TIMEOUT_MS = 10_000;
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

type RecPayload = NonNullable<DcRecommendApiResult["recommendation"]["cheapest"]>;

/** Canned fixture (plan D1 — local by design, duplicated from the vitest
 *  file; distinct ids so two cards render). */
function mkPayload(id: number, overrides: Partial<RecPayload> = {}): RecPayload {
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
      chargerInputSupply: 415,
      chargerInputMcbPolesCount: 3,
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
    ...overrides,
  };
}

const REQUIREMENT: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.37,
  totalLoadWatts: 5000,
  totalEnergyDemandWh: 25000,
  designEnergyDemandWh: 30250,
  optimumBatteryCapacityAh: 700,
  continuousLoadCurrentA: 104.2,
  optimumChargerContinuousRatingA: 116.4,
};

const RECOMMEND_RESULT: DcRecommendApiResult = {
  requirement: REQUIREMENT,
  recommendation: {
    cheapest: mkPayload(12956),
    smallest: mkPayload(12622, { deliveryCostFactor: 1.3, estimatedLandedCost: 34550 }),
    candidateCount: 676,
    deliveryEstimated: true,
  },
  skippedOriginRows: 0,
};

test("[S6-1] anonymous builder interaction — voltage + load fields co-visible with zero clicks, add row, structural exactly-one continuous radio", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);
  // The flatten's acceptance (2026-08-14): the shared DcConfiguratorStack
  // renders the load table AND the environment form together — no section
  // navigation, no clicks. #dc-env-voltage was previously reachable only via
  // the stepper's "Environment & Margins" rail item, which rendered
  // pre-checked from first paint (the "no voltage field" owner report,
  // falsified here at runtime).
  await expect(page.locator("#dc-load-power-1")).toBeVisible();
  await expect(page.locator("#dc-env-voltage")).toBeVisible();
  const radio1 = page.getByRole("radio", { name: "Mark load 1 as the continuous load" });
  const radio2 = page.getByRole("radio", { name: "Mark load 2 as the continuous load" });
  await expect(radio1).toBeChecked();
  await page.getByRole("button", { name: "Add load step" }).click();
  await expect(radio2).toBeVisible();
  await radio2.click();
  await expect(radio2).toBeChecked();
  await expect(radio1).not.toBeChecked();
});

test("[S6-2] anonymous sign-in CTA — right panel links to /auth/login?returnTo=", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(PAGE_PATH);
  const cta = page.getByRole("link", { name: "Sign in to run the sizing calculation" });
  await expect(cta).toBeVisible();
  await expect(cta).toHaveAttribute("href", /\/auth\/login\?returnTo=/);
});

test("[S6-3] flag visibility — stubbed recommend renders the INDICATIVE pill + review-status notice on both cards", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // The exact useAuthCheck contract (useAuthCheck.ts L28–45): 200 +
  // authenticated + complete user object. EBATT-368 Sprint 5 replaces the bare
  // fulfil with a COUNTING handler serving that same body byte-for-byte — the
  // stub is unchanged as an input, it is now also an instrument.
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

  await page.goto(PAGE_PATH);
  // The §2.3 defaults leave exactly these two fields empty — filling them
  // makes the form valid, which (with stubbed auth) enables the button.
  await page.locator("#dc-load-power-1").fill("5000");
  await page.locator("#dc-load-duration-1").fill("300");

  // EBATT-368: name a closed gate in 10 s instead of burning the whole 120 s
  // budget inside `.click()` on a permanently disabled button (run 30415225549
  // failed here at 120 122 ms with no statement of the cause). One-way probe,
  // not a partition: the CTA renders only under `s.auth === "unauthenticated"`
  // (CosmicDcSystemConfigurator's right-panel chain) while the button's gate is
  // the wider `s.auth !== "authenticated"` (DcConfiguratorStack, shared with
  // the Add Charger drawer since the 2026-08-14 flatten). CTA presence
  // therefore PROVES the auth
  // disjunct; its absence does not refute it, because an auth still "loading"
  // closes the gate with no CTA on screen and this count-0 check passes on its
  // first poll in that window. So the second message reports what was observed,
  // never a settled cause.
  //
  // Sprint 5 wraps (does not alter) both assertions so a failure carries
  // `authCheckServed=<n> authCheckFailed=<n> firstServedAt=<ms>` read at the
  // moment of failure — the discriminator that names Sprint 6's branch.
  // Sprint 6 passes `page` so the same line also carries `swControlled=<v>`:
  // under `serviceWorkers: "block"` that must read `false`, and a `true` would
  // mean the block never took effect and the counts are still ambiguous.
  await withAuthProbeDiagnostics(authProbe, async () => {
    await expect(
      page.getByRole("link", { name: SIGN_IN_CTA_TEXT, exact: true }),
      "DCSC right panel shows the anonymous sign-in CTA despite the stubbed authenticated /api/auth/check — the gate is held by auth, not validation",
    ).toHaveCount(0, { timeout: GATE_ASSERT_TIMEOUT_MS });
    await expect(
      page.getByRole("button", { name: "Get recommendations", exact: true }),
      "the recommend button never became enabled; the sign-in CTA was absent when checked a moment earlier, but auth may still have been loading then — read the settled disjunct (auth, validation, or an in-flight recommend) off the attached failure snapshot",
    ).toBeEnabled({ timeout: GATE_ASSERT_TIMEOUT_MS });
  }, page);

  await page.getByRole("button", { name: "Get recommendations" }).click();

  // Middot U+00B7 in the Pill label; ASCII-hyphen dataVintage (plan D2).
  await expect(page.getByText("INDICATIVE · 2019-2020")).toHaveCount(2);
  await expect(page.getByText("Review status: unreviewed")).toHaveCount(2);
});
