/**
 * EBATT-COSMIC-008A-1 Sprint 3 — IEEE 485 cosmic cutover gate (NFR-test-1).
 *
 * This Playwright happy-path is the authoritative gate for removing the
 * FORCE_LEGACY pin in IEEE485SizingCalculator.tsx. With the pin gone, the
 * `ui=cosmic` cookie must route to CosmicIEEE485SizingCalculator and the user
 * must be able to: see the AC/DC load-type control + live wattsToAmps readout
 * (S1), switch a row to AC and get the "Apparent Power (kVA)" label + power
 * factor input (S1), run a calculation, and open the TierSelectionModal from
 * the Download PDF button (S2). The `ui=legacy` cookie must still serve Legacy
 * (FR-cutover-3).
 *
 * Auth (/api/auth/check), credits (/api/credits/balance) and the calculation
 * endpoint (/api/v1/calculate/ieee485) are mocked so the happy path is
 * deterministic and does not depend on a real session — the Download button and
 * calculation are auth-gated in production.
 */

import { test, expect, type Page } from "@playwright/test";

const ROUTE = "/tools/ieee-485-battery-sizing";
const ORIGIN = "http://localhost:3000";

const MOCK_IEEE485_RESULT = {
  uncorrectedCellSize: 220.5,
  temperatureFactor: 1.11,
  designMargin: 1.15,
  agingFactor: 1.25,
  requiredCellCapacity: 317,
  cellsInSeries: 24,
  stringCapacity: 317,
  energyCapacity: 15.2,
  periods: [
    {
      periodNumber: 1,
      startTime: 0,
      endTime: 60,
      duration: 60,
      loadAtStart: 208.33,
      loadAtEnd: 208.33,
      loadChange: 208.33,
      timeToEnd: 60,
      Kt: 1.11,
      cellSizeContribution: 220.5,
      cumulativeCellSize: 220.5,
      activeLoads: ["Main DC Load"],
    },
  ],
  worstCasePeriod: 1,
  maxCumulativeCellSize: 220.5,
  warnings: [],
  complianceNotes: ["IEEE 485-2020 duty cycle method applied"],
  totalDurationHours: 1,
  peakCurrent: 208.33,
  avgCurrent: 208.33,
  peakToAverageRatio: 1,
  worstCaseKt: 1.11,
  effectiveEfficiency: 0.92,
  tempMarginAdjustment: 1,
};

async function mockAuthAndCalc(page: Page): Promise<void> {
  await page.route("**/api/auth/check", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: {
          id: "e2e-user",
          email: "e2e@ebatt.ai",
          firstName: "E2E",
          lastName: "Test",
        },
      }),
    }),
  );

  await page.route("**/api/credits/balance**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ balance: { total_credits: 5 } }),
    }),
  );

  await page.route("**/api/v1/calculate/ieee485", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: MOCK_IEEE485_RESULT,
        metadata: {
          standard: "IEEE 485-2020",
          apiVersion: "v1",
          calculatedAt: new Date().toISOString(),
          responseTimeMs: 5,
          requestId: "e2e-mock",
        },
      }),
    }),
  );
}

test("cosmic IEEE 485 happy path: AC/DC + Watts readout, calculate, tier modal", async ({
  page,
}) => {
  await mockAuthAndCalc(page);
  await page
    .context()
    .addCookies([{ name: "ui", value: "cosmic", url: ORIGIN }]);

  const response = await page.goto(ROUTE, { waitUntil: "domcontentloaded" });

  // Guard: the tools route is expected public (3 free uses) but skip cleanly if
  // local dev forces auth so the failure is a skip, not a false red.
  if (response?.url().includes("/login") || response?.url().includes("/auth")) {
    test.skip(
      true,
      `${ROUTE} redirected to auth in local dev — cosmic happy path not reachable; DOM review required at Reviewer time.`,
    );
    return;
  }

  // The pin is removed, so no-cookie/ui=cosmic must serve the cosmic variant.
  await expect(page.locator("html")).toHaveAttribute("data-ui", "cosmic");

  // Cosmic form rendered: system-voltage select + at least one load-type select.
  await expect(page.locator('select[name="systemVoltage"]')).toBeVisible();
  const loadType = page.locator('select[id^="load-type-"]').first();
  await expect(loadType).toBeVisible();

  // Default row is DC with power 10 kW → live wattsToAmps readout is present (S1).
  await expect(page.getByTestId("watts-amps-readout").first()).toBeVisible();

  // Switch the row to AC → label flips to "Apparent Power (kVA)" and the
  // power-factor input appears (DC-only Watts readout is hidden in this state).
  await loadType.selectOption("ac");
  await expect(page.getByText("Apparent Power (kVA)")).toBeVisible();
  const powerFactor = page.locator('input[id^="load-pf-"]').first();
  await expect(powerFactor).toBeVisible();
  await powerFactor.fill("0.9");

  const power = page.locator('input[id^="load-power-"]').first();
  await power.fill("12");

  // Calculate → result renders (mocked engine response).
  await page
    .getByRole("button", { name: /Calculate Battery Capacity/i })
    .click();
  await expect(page.getByText("REQUIRED BATTERY CAPACITY")).toBeVisible();
  await expect(page.getByText("317", { exact: false }).first()).toBeVisible();

  // Download PDF → TierSelectionModal opens (the cutover gate). We only assert
  // the modal opens; real payment/auth is out of scope for the E2E.
  await page.getByRole("button", { name: /^Download PDF$/ }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole("heading", {
      name: /Download IEEE 485 Battery Sizing Report/i,
    }),
  ).toBeVisible();
});

test("ui=legacy cookie still serves the Legacy variant (FR-cutover-3)", async ({
  page,
}) => {
  await page
    .context()
    .addCookies([{ name: "ui", value: "legacy", url: ORIGIN }]);

  const response = await page.goto(ROUTE, { waitUntil: "domcontentloaded" });

  if (response?.url().includes("/login") || response?.url().includes("/auth")) {
    test.skip(
      true,
      `${ROUTE} redirected to auth in local dev — legacy escape-hatch check deferred to route smoke (SPEC §8.3).`,
    );
    return;
  }

  // The escape hatch must keep routing to Legacy after the pin is removed.
  await expect(page.locator("html")).toHaveAttribute("data-ui", "legacy");
});
