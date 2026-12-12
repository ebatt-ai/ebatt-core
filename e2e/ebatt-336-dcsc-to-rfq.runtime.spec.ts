/**
 * EBATT-336 §8.A runtime acceptance (Sprint 3, FINAL) — proves, on a REAL
 * Workers preview (not a vitest mock), that the DC System Configurator → RFQ
 * path works on the live edge (green vitest ≠ working edge — cf. drawings-500,
 * #304). It has two cases:
 *
 *   Case A (structural, auth-stubbed): stub /api/auth/check + the DCSC calculate
 *          & recommend routes (page.route idiom, ebatt-305/330), drive the wizard
 *          to a recommendation, click "Request quotes for this DC system", and
 *          assert the intercepted POST /api/v1/quotes carries
 *          sourceType:"dcsc_configurator" and that the browser navigates to
 *          /quotes/new?draftId=. Forges no session, so it needs no seeded D1.
 *   Case B (authenticated D1 round-trip, the load-bearing proof): with a seeded
 *          owner session (E2E_SESSION_COOKIE) it
 *            1. POST /api/v1/quotes { sourceType:"dcsc_configurator", … } → 201
 *               (NOT 500 from a source_type CHECK violation — migration 0072 must
 *               have widened the live constraint on prod v6; a mocked DB would
 *               hide a failed migration, the drawings-500 class),
 *            2. GET /api/v1/quotes/{id} round-trips sourceType:"dcsc_configurator"
 *               (+ project_id when a real seeded project id is supplied), and
 *            3. POST /api/v1/quotes/{id}/match returns at least one match, every
 *               match's manufacturers.vendor_type (read from the preview's local D1
 *               by manufacturerId — ManufacturerMatch carries none) is dc_system or
 *               both, and the seeded dc_system and both fixture vendors are in it —
 *               proving the EBATT-325 vendorTypesForRfqScope filter fires for this
 *               source type (EBATT-648).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). Case B additionally self-skips without a seeded session
 * cookie (E2E_SESSION_COOKIE) — the ebatt-321/329 seeded-session harness supplies
 * it in CI (FB-Runtime: absent → skipped, never a false failure). Case B also needs
 * this checkout's local D1 (it seeds three vendors there and reads vendor_type from
 * it): with no local D1, or against a preview that reads another database, Case B
 * FAILS rather than skips (EBATT-648, plan DP3). Auto-discovered
 * by the `**\/*.runtime.spec.ts` glob; runs NON-BLOCKING in
 * e2e-runtime-acceptance.yml — NOT an in-dispatch gate (the local-preview hang
 * #333 has blocked in-dispatch runtime probing on every client-only sprint here).
 *
 * Prerequisites:
 *   npx playwright install chromium --with-deps
 *   E2E_PREVIEW_BASE_URL=<deployed preview>  (or the local preview:local config)
 *   E2E_SESSION_COOKIE=<opaque ebatt_session value for a seeded/known user>  (Case B)
 *   E2E_PROJECT_ID=<uuid of a project the seeded user owns>                   (Case B, optional)
 *   npm run test:e2e:runtime                 (uses playwright.preview.config.ts)
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-329 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import {
  cleanupDcVendorFixture,
  expectDcScopedMatches,
  seedDcVendorFixture,
} from "./fixtures/ebatt-336-dc-vendors";
import { DCSC_RFQ_PREMISES } from "../scripts/lib/rfq-premises";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SESSION_COOKIE = process.env.E2E_SESSION_COOKIE;

// A real seeded project id makes GET assert project_id; the placeholder keeps
// Case B self-contained if none is supplied (server schema is uuid-nullable).
const PROJECT_ID =
  process.env.E2E_PROJECT_ID ?? "00000000-0000-0000-0000-000000000000";

const PAGE_PATH = "/tools/dc-system-configurator";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const AUTH_SKIP_REASON =
  "Case B is authenticated (the quotes API is auth-gated) — set E2E_SESSION_COOKIE " +
  "to a valid opaque ebatt_session value for a seeded user; an unauthenticated run " +
  "would only prove a 401. Absent → self-skipped (FB-Runtime).";

/** The 9-field DcSystemNumericOutputs the calculate + recommend routes return. */
const REQUIREMENT = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 1000,
  totalEnergyDemandWh: 8000,
  designEnergyDemandWh: 9000,
  optimumBatteryCapacityAh: 200,
  continuousLoadCurrentA: 20,
  optimumChargerContinuousRatingA: 30,
};

/** A minimal DcRecommendedSystemPayload so a real recommendation card (and its
 *  "Request quotes for this DC system" button) renders in Case A. */
const CHEAPEST = {
  system: {
    id: 1,
    batteryVoltage: 48,
    chargerAmps: 30,
    batteryCapacityAmpHours: 200,
    chargerEnclosureHeightMm: 600,
    chargerEnclosureWidthMm: 400,
    chargerEnclosureDepthMm: 300,
    chargerEnclosureDescription: "Charger cabinet",
    batteryEnclosureHeightMm: 800,
    batteryEnclosureWidthMm: 500,
    batteryEnclosureDepthMm: 400,
    batteryEnclosureDescription: "Battery cabinet",
    chargerInputSupply: 230,
    chargerInputMcbPolesCount: 2,
    chargerInputMcbPolesRating: 16,
    vendorDescription: "E2E DC system",
    countryOfOrigin: "SG",
    originLatitudeDeg: 1.34,
    originLongitudeDeg: 103.94,
    totalPrice: 10000,
    currencyType: "USD",
  },
  surplusChargingCapacity: 0.2,
  surplusBatteryCapacity: 0.15,
  typicalHeatLoadW: 120,
  footprintSqMm: 200000,
  genericSystemId: "gen-e2e-cheapest",
  landedCostCurrencyConversion: 1,
  deliveryCostFactor: 1,
  estimatedLandedCost: 10000,
  landedCostCurrency: "USD",
  reviewStatus: "verified",
  dataVintage: "2026",
  priceIndicative: true,
};

/** The dcsc_configurator quote body the "Request quotes" button sends. */
const dcscQuoteBody = () => ({
  sourceType: "dcsc_configurator",
  title: "DC System — 48V 200Ah / 30A charger",
  sourceDataJson: JSON.stringify({
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: 48,
    optimumBatteryCapacityAh: 200,
    optimumChargerContinuousRatingA: 30,
    continuousLoadCurrentA: 20,
    totalLoadWatts: 1000,
    ...DCSC_RFQ_PREMISES,
    choice: "cheapest",
    selectedSystemId: "gen-e2e-cheapest",
    estimatedLandedCost: 10000,
    landedCostCurrency: "USD",
  }),
  projectId: PROJECT_ID,
});

test("[§8.A Case A] click 'Request quotes' → POST /api/v1/quotes (dcsc_configurator) + navigates to /quotes/new", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);

  await page.route("**/api/auth/check", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
      }),
    }),
  );
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: REQUIREMENT }),
    }),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          requirement: REQUIREMENT,
          recommendation: {
            cheapest: CHEAPEST,
            smallest: null,
            candidateCount: 1,
            deliveryEstimated: false,
          },
          skippedOriginRows: 0,
        },
      }),
    }),
  );

  // Intercept the draft-create POST so no real quote is written and the id is
  // deterministic for the redirect assertion.
  let quotePostBody: unknown = null;
  await page.route("**/api/v1/quotes", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    quotePostBody = JSON.parse(route.request().postData() ?? "{}");
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: { id: "q-e2e-336" } }),
    });
  });

  const resp = await page.goto(PAGE_PATH);
  expect(resp, `GET ${PAGE_PATH} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  await page.locator("#dc-load-power-1").fill("100");
  await page.locator("#dc-load-duration-1").fill("60");
  await page.getByRole("button", { name: "Get recommendations" }).click();

  const button = page.getByRole("button", {
    name: "Request quotes for this DC system",
  });
  await expect(button.first()).toBeVisible({ timeout: 60_000 });
  await button.first().click();

  // The button's server leg fired with the dcsc_configurator source type…
  await expect
    .poll(() => (quotePostBody as { sourceType?: string } | null)?.sourceType, {
      timeout: 60_000,
    })
    .toBe("dcsc_configurator");
  // …and the success redirect lands on the quote-draft form.
  await page.waitForURL(/\/quotes\/new\?draftId=q-e2e-336/, { timeout: 60_000 });
});

test("[§8.A Case B] authed dcsc_configurator quote round-trips 201 → GET → dc-scoped match", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.skip(!SESSION_COOKIE, AUTH_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: SESSION_COOKIE!, url: baseURL },
  ]);

  // 1. Create — 201 (not a 500 from a stale source_type CHECK; migration 0072).
  const createRes = await context.request.post("/api/v1/quotes", {
    data: dcscQuoteBody(),
  });
  expect(
    createRes.status() >= 200 && createRes.status() < 300,
    `expected 2xx (not 500) for a dcsc_configurator quote create, got ${createRes.status()}`,
  ).toBe(true);
  const created = (await createRes.json()) as { result?: { id?: string } };
  const quoteId = created.result?.id;
  expect(
    typeof quoteId === "string" && quoteId.length > 0,
    "result.id must be a non-empty string",
  ).toBe(true);

  // 2. Read-back — sourceType round-trips (+ project_id when a real id is set).
  const getRes = await context.request.get(`/api/v1/quotes/${quoteId}`);
  expect(
    getRes.status() >= 200 && getRes.status() < 300,
    `expected 2xx for GET /api/v1/quotes/${quoteId}, got ${getRes.status()}`,
  ).toBe(true);
  const got = (await getRes.json()) as {
    result?: Record<string, unknown> & { quote?: Record<string, unknown> };
  };
  const row = (got.result?.quote ?? got.result ?? {}) as Record<string, unknown>;
  expect(
    row.sourceType ?? row.source_type,
    "the persisted quote must carry sourceType dcsc_configurator",
  ).toBe("dcsc_configurator");
  if (process.env.E2E_PROJECT_ID) {
    expect(
      row.projectId ?? row.project_id,
      "a real seeded project id must round-trip on the quote",
    ).toBe(PROJECT_ID);
  }

  // 3. Match — dc-system scope filter (EBATT-325). ManufacturerMatch has no
  //    vendor type, so each match's vendor_type is read from the preview's local
  //    D1 by manufacturerId (EBATT-648); the three fixture vendors are seeded
  //    here and always removed.
  seedDcVendorFixture();
  try {
    const matchRes = await context.request.post(`/api/v1/quotes/${quoteId}/match`);
    expect(
      matchRes.status() >= 200 && matchRes.status() < 300,
      `expected 2xx (not 500) for POST /api/v1/quotes/${quoteId}/match, got ${matchRes.status()}`,
    ).toBe(true);
    expectDcScopedMatches(await matchRes.json());
  } finally {
    cleanupDcVendorFixture();
  }
});
