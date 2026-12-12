/**
 * EBATT-765 — BROWSER SUPPLEMENT to §8.A: the DCSC requirement panel's momentary-load
 * "energy only" line renders while a momentary row is present and goes when it is removed.
 *
 * WHAT THIS IS NOT: the §8.A discharge. That is the browser-free probe
 * `scripts/verify-ebatt-765-dcsc-momentary-energy-only.ts` (RA-765a–e, leg
 * `.github/ra-legs/3210-ebatt-765-dcsc-momentary-energy-only.sh`). This file runs in the browser
 * job, which carries `continue-on-error` and is never a required context, so nothing here gates
 * anything. Legs are labelled `[§8.A B1..B3]`, never `RA-`: the §8.A floor counts `PASS  RA-`
 * lines in the runtime job's log.
 *
 *   [§8.A B1] continuous row only → the design-aid note renders and the momentary line does not
 *             (non-vacuity: the panel rendered, so the absence is real).
 *   [§8.A B2] "Add load step", fill 2000 W × 1 min → the line renders with both needles.
 *   [§8.A B3] "Remove load 2" → the line is gone; the design-aid note stays.
 *
 * Anonymous and fully stubbed, like ebatt-462's supplement: the auth check and
 * /api/v1/dc-systems/calculate are stubbed, so the subject is the DOM and nothing else. The
 * engine half is the probe's RA-765c/d. The panel line follows the form's rows, so the stubbed
 * calculate response is the same for every body.
 *
 * Needles are HARDCODED from dc-persistence.ts MOMENTARY_LOAD_NOTE, never imported.
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an external
 * preview URL is provided (E2E_PREVIEW_BASE_URL).
 */
import { test, expect, type Page } from "@playwright/test";
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
import { installAuthCheckCounter } from "./fixtures/dcsc-auth-probe";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const PAGE_PATH = "/tools/dc-system-configurator";
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";
const PANEL_TIMEOUT_MS = 10_000;

const LINE_TESTID = "dc-momentary-energy-only";
const DESIGN_AID_TESTID = "dc-capacity-design-aid";
const NEEDLE_ENERGY = "count as energy only";
const NEEDLE_RATE = "discharge rate is not modelled";

const REQUIREMENT: DcRecommendApiResult["requirement"] = {
  batteryAgingFactor: 1.25,
  capacityRatingFactor: 1.1,
  batteryTemperatureCorrectionFactor: 1.0,
  totalLoadWatts: 2500,
  totalEnergyDemandWh: 4033.3,
  designEnergyDemandWh: 4033.3,
  optimumBatteryCapacityAh: 154,
  continuousLoadCurrentA: 10.4,
  optimumChargerContinuousRatingA: 25.8,
  warnings: [],
};

async function openWithContinuousRow(page: Page): Promise<void> {
  await installAuthCheckCounter(page);
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: REQUIREMENT, metadata: {} }),
    }),
  );
  await page.goto(PAGE_PATH);
  await page.locator("#dc-load-power-1").fill("500");
  await page.locator("#dc-load-duration-1").fill("480");
  await expect(page.getByTestId(DESIGN_AID_TESTID)).toBeVisible({ timeout: PANEL_TIMEOUT_MS });
}

async function addMomentaryRow(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Add load step" }).click();
  await page.locator("#dc-load-power-2").fill("2000");
  await page.locator("#dc-load-duration-2").fill("1");
  await expect(page.getByTestId(LINE_TESTID)).toBeVisible({ timeout: PANEL_TIMEOUT_MS });
}

test("[§8.A B1] continuous row only — no momentary line beside the design-aid note", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await openWithContinuousRow(page);

  await expect(page.getByTestId(LINE_TESTID)).toHaveCount(0);
});

test("[§8.A B2] a momentary row brings the energy-only line", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await openWithContinuousRow(page);
  await addMomentaryRow(page);

  const text = (await page.getByTestId(LINE_TESTID).innerText()).replace(/\s+/g, " ").trim();
  expect(text).toContain(NEEDLE_ENERGY);
  expect(text).toContain(NEEDLE_RATE);
});

test("[§8.A B3] removing the momentary row removes the line, not the design-aid note", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await openWithContinuousRow(page);
  await addMomentaryRow(page);
  await page.getByRole("button", { name: "Remove load 2" }).click();

  await expect(page.getByTestId(LINE_TESTID)).toHaveCount(0, { timeout: PANEL_TIMEOUT_MS });
  await expect(page.getByTestId(DESIGN_AID_TESTID)).toBeVisible();
});
