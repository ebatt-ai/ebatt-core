/**
 * EBATT-642 §8.A runtime acceptance (operator amendment A1) — the NZ DIY
 * compliance banner on a REAL Workers preview.
 *
 * Proves, against the preview and with no `page.route` stubs, that a signed-out
 * user who runs a hybrid simulation and sets "Country override" to New Zealand
 * sees the EWRB/CoC banner, and that Australia still shows the CEC banner.
 *
 * The simulation POST and the cost-analysis GET both run in ONE signed-out
 * browser context, so they act as the same user — the requirement A1 imposes
 * because EBATT-640 limits cost-analysis to the simulation's owner.
 *
 * Playwright gives every test its own fresh BrowserContext (empty sessionStorage,
 * no `ui` cookie), so the default client is Cosmic
 * (src/lib/flags/ui-flag.ts:5) and the two tests cannot contaminate each other.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). Auto-discovered by the `** /*.runtime.spec.ts` glob in
 * the nightly browser job; `.github/workflows/e2e-runtime-browser.yml` is
 * deliberately NOT edited (A1).
 */
import { test, expect, type Page } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npx playwright test -c " +
  "playwright.preview.config.ts e2e/ebatt-642-nz-compliance.runtime.spec.ts` " +
  "or set E2E_PREVIEW_BASE_URL. A `next dev` run proves nothing.";

const RESULTS_TIMEOUT_MS = 90_000;
const SIMULATION_TIMEOUT_MS = 120_000;

/**
 * Walk the Fine Tune wizard to the results view. Topology, latitude and
 * longitude start empty (form-defaults.ts), so they are set explicitly; every
 * other field keeps its default. Nelson, NZ is the simulated location.
 */
async function runSimulationToResults(page: Page): Promise<void> {
  await page.goto("/hybrid-calculator");

  await page.getByRole("button", { name: "Fine Tune", exact: true }).click();

  // "PV + Battery + Genset" also contains "PV + Battery" and an icon role=img
  // carries the same label, so scope to the card and exclude the Genset one.
  await page
    .locator(".hybrid-topology-selector__card")
    .filter({ hasText: "PV + Battery" })
    .filter({ hasNotText: "Genset" })
    .click();

  await page.locator("#latitude").fill("-41.27");
  await page.locator("#longitude").fill("173.28");

  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();
  await page.getByRole("button", { name: "Next", exact: true }).click();

  const [simulation] = await Promise.all([
    page.waitForResponse(
      (r) => r.url().includes("/api/v1/hybrid/simulations") && r.request().method() === "POST",
      { timeout: SIMULATION_TIMEOUT_MS },
    ),
    page.getByRole("button", { name: "Run Simulation" }).click(),
  ]);
  expect(
    simulation.status(),
    `POST /api/v1/hybrid/simulations returned ${simulation.status()}`,
  ).toBeGreaterThanOrEqual(200);
  expect(simulation.status()).toBeLessThan(300);

  // The Country override select renders only after the first cost-analysis GET
  // returns 200.
  await expect(page.getByLabel("Country override")).toBeVisible({ timeout: RESULTS_TIMEOUT_MS });
}

/** Select a country and wait for the cost-analysis GET it triggers. */
async function selectCountry(page: Page, country: string): Promise<void> {
  const [cost] = await Promise.all([
    page.waitForResponse(
      (r) =>
        r.url().includes("/api/v1/hybrid/cost-analysis") &&
        r.url().includes(`countryCode=${country}`),
      { timeout: RESULTS_TIMEOUT_MS },
    ),
    page.getByLabel("Country override").selectOption(country),
  ]);
  expect(cost.status(), `cost-analysis?countryCode=${country} returned ${cost.status()}`).toBe(200);
}

test("[EBATT-642] NZ shows the EWRB/CoC DIY banner", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(240_000);

  await runSimulationToResults(page);
  await selectCountry(page, "NZ");

  await page
    .getByRole("group", { name: "Install path" })
    .getByRole("button", { name: "DIY" })
    .click();

  // `.border-amber-700` is not unique (the fetch error and two other panels use
  // it), so the banner is always filtered by its own text.
  const banner = page.locator(".border-amber-700").filter({ hasText: "EWRB" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("EWRB");
  await expect(banner).toContainText("Certificate of Compliance (CoC)");
  await expect(banner).not.toContainText("CEC");
});

test("[EBATT-642] AU keeps the CEC DIY banner", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(240_000);

  await runSimulationToResults(page);
  await selectCountry(page, "AU");

  await page
    .getByRole("group", { name: "Install path" })
    .getByRole("button", { name: "DIY" })
    .click();

  const banner = page.locator(".border-amber-700").filter({ hasText: "CEC accreditation" });
  await expect(banner).toBeVisible();
  await expect(banner).toContainText("CEC accreditation");
});
