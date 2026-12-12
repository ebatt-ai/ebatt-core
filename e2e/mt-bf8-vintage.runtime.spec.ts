/**
 * EBATT-645 §8.A runtime acceptance (mt-bf BF-8, OD-15) — the CLIENT-side half
 * of the vintage label, on a REAL Workers preview build.
 *
 * The browser-free probe (scripts/verify-mt-bf8-vintage.ts, leg 2130) proves the
 * recommend route supplies `dataVintage` / `reviewStatus` and that the quotes API
 * round-trips them. It cannot prove the configurator put them in the POST body or
 * that the quote card renders them, because both are `"use client"` code. This
 * spec drives the shipped bundle:
 *
 *   P1  the stubbed recommendation's cheapest card carries
 *       `dataVintage: "2019-2020"`, `reviewStatus: "unreviewed"`; clicking
 *       "Request quotes for this DC system" sends a POST /api/v1/quotes whose
 *       parsed sourceDataJson carries both values.
 *   P2  the browser lands on /quotes/new?draftId=q-e2e-bf8; the stubbed draft
 *       (echoing P1's captured body) renders the `INDICATIVE · 2019-2020` pill in
 *       `dc-price-vintage-quote` and the `unreviewed` review-status row.
 *   P3  a legacy draft (both keys absent) renders `INDICATIVE · vintage unknown`
 *       and `not recorded` — never a bare price.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). Every API this spec touches is stubbed with `page.route`,
 * so it needs no seeded session and the preview-only CORS-Origin artefact does
 * not apply; the page bundle itself is the real preview build.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npm run test:e2e:runtime -- e2e/mt-bf8-vintage.runtime.spec.ts
 */
import { test, expect } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/dc-system-configurator";
const DRAFT_ID = "q-e2e-bf8";
const LEGACY_DRAFT_ID = "q-e2e-bf8-legacy";

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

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

/** A minimal DcRecommendedSystemPayload with this spec's two fields set. */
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
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  priceIndicative: true,
};

/** The draft shape NewQuoteClient reads from `result.quote`. */
function draft(id: string, sourceDataJson: string | null): Record<string, unknown> {
  return {
    id,
    title: "DC System — 48V 200Ah / 30A charger (design aid)",
    sourceType: "dcsc_configurator",
    sourceDataJson,
    chemistry: null,
    systemVoltage: 48,
    minCapacityAh: 200,
    quantity: 1,
    deliveryRegion: null,
    urgency: "standard",
    requirementsText: null,
  };
}

async function stubAuthAndRecommend(page: import("@playwright/test").Page): Promise<void> {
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
}

test("[§8.A P1] Request quotes posts the clicked card's dataVintage + reviewStatus", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  await stubAuthAndRecommend(page);

  let quotePostBody: unknown = null;
  await page.route("**/api/v1/quotes", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    quotePostBody = JSON.parse(route.request().postData() ?? "{}");
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: { id: DRAFT_ID } }),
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

  await expect
    .poll(
      () => {
        const body = quotePostBody as { sourceDataJson?: string } | null;
        if (!body?.sourceDataJson) return null;
        const parsed = JSON.parse(body.sourceDataJson) as Record<string, unknown>;
        return `${String(parsed.dataVintage)}|${String(parsed.reviewStatus)}`;
      },
      { timeout: 60_000 },
    )
    .toBe("2019-2020|unreviewed");

  await page.waitForURL(new RegExp(`/quotes/new\\?draftId=${DRAFT_ID}`), {
    timeout: 60_000,
  });
});

test("[§8.A P2] the quote card renders INDICATIVE · 2019-2020 and the review status", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  await stubAuthAndRecommend(page);

  const sourceDataJson = JSON.stringify({
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: 48,
    optimumBatteryCapacityAh: 200,
    optimumChargerContinuousRatingA: 30,
    continuousLoadCurrentA: 20,
    totalLoadWatts: 1000,
    choice: "cheapest",
    selectedSystemId: "gen-e2e-cheapest",
    estimatedLandedCost: 10000,
    landedCostCurrency: "USD",
    dataVintage: "2019-2020",
    reviewStatus: "unreviewed",
  });
  await page.route(`**/api/v1/quotes/${DRAFT_ID}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: { quote: draft(DRAFT_ID, sourceDataJson), responses: [] },
      }),
    }),
  );

  await page.goto(`/quotes/new?draftId=${DRAFT_ID}`);
  const pill = page.getByTestId("dc-price-vintage-quote");
  await expect(pill).toBeVisible({ timeout: 60_000 });
  await expect(pill).toHaveText("INDICATIVE · 2019-2020");
  await expect(page.getByText("unreviewed")).toBeVisible();
});

test("[§8.A P3] a pre-645 draft falls back to vintage unknown / not recorded", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
  test.setTimeout(120_000);
  await stubAuthAndRecommend(page);

  // A DCSC payload stored before EBATT-645: no dataVintage, no reviewStatus.
  const legacy = {
    calculationType: "dcsc_configurator",
    nominalBatteryVoltage: 48,
    optimumBatteryCapacityAh: 200,
    optimumChargerContinuousRatingA: 30,
    continuousLoadCurrentA: 20,
    totalLoadWatts: 1000,
    choice: "cheapest",
    estimatedLandedCost: 10000,
    landedCostCurrency: "USD",
  };
  await page.route(`**/api/v1/quotes/${LEGACY_DRAFT_ID}`, (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: { quote: draft(LEGACY_DRAFT_ID, JSON.stringify(legacy)), responses: [] },
      }),
    }),
  );

  await page.goto(`/quotes/new?draftId=${LEGACY_DRAFT_ID}`);
  const pill = page.getByTestId("dc-price-vintage-quote");
  await expect(pill).toBeVisible({ timeout: 60_000 });
  await expect(pill).toHaveText("INDICATIVE · vintage unknown");
  // EBATT-679 added the Publisher row, so two values now read "not recorded"; scope each one to its
  // own DetailRow (label span and value span are siblings — DcscSourceDetails.tsx:48-55).
  await expect(
    page.getByText("Review Status", { exact: true }).locator("xpath=.."),
  ).toContainText("not recorded");
  await expect(
    page.getByText("Publisher", { exact: true }).locator("xpath=.."),
  ).toContainText("not recorded");
});
