/**
 * EBATT-278 (#243) — Restore the Download-PDF button on mobile for the H2
 * Venting calculator.
 *
 * On a phone viewport (≤767px) the cosmic CalculatorShell stacks vertically
 * (header → rail → main → result aside). Before the fix the body wrapper was
 * `overflow-hidden` and only `<main>` scrolled, so the stacked result aside —
 * which hosts the "Download PDF" button at its bottom — was clipped below the
 * viewport with no scroll path to it. The fix (CalculatorShell.tsx) makes the
 * wrapper scroll on mobile and restricts main's internal scroll to md+, so the
 * button is reachable and within the viewport width.
 *
 * This mirrors e2e/cosmic-008a-h2-happy-path.spec.ts: auth (/api/auth/check),
 * credits (/api/credits/balance) and the calc endpoint
 * (/api/v1/calculate/h2-venting) are mocked so the path is deterministic, and
 * the `ui=cosmic` cookie routes to CosmicHydrogenVentingCalculator. The phone
 * viewport is pinned with test.use() — no change to playwright.preview.config.ts.
 *
 * Per #333 this runs in the non-blocking e2e-runtime-acceptance CI; the Tester
 * reports this leg outcome:"partial".
 */

import { test, expect, type Page } from "@playwright/test";

const ROUTE = "/tools/hydrogen-venting-calculator";
const ORIGIN = "http://localhost:3000";
const VIEWPORT_WIDTH = 375;

test.use({ viewport: { width: VIEWPORT_WIDTH, height: 812 } });

// Deterministic HydrogenVentingResult (src/lib/calculations/shared/types.ts:80).
const MOCK_H2_RESULT = {
  hydrogenProduction: 0.001234,
  ventilationFlow: 12.5,
  apertureAreaStandard: 120.0,
  apertureAreaEnhanced: 150.0,
  equivalentDiameter: 13.8,
  airChangesPerHour: 1.5,
  gasEvolutionCurrent: 4.2,
  recommendations: ["Maintain ventilation pathways clear of obstructions."],
  complianceNotes: ["EN 50272-2 natural ventilation method applied"],
  warnings: [],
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

  await page.route("**/api/v1/calculate/h2-venting", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: MOCK_H2_RESULT,
        metadata: {
          standard: "EN 50272-2",
          apiVersion: "v1",
          calculatedAt: new Date().toISOString(),
          responseTimeMs: 5,
          requestId: "e2e-mock",
        },
      }),
    }),
  );
}

test("mobile (375px): Download PDF button is visible and within the viewport (EBATT-278)", async ({
  page,
}) => {
  await mockAuthAndCalc(page);
  await page
    .context()
    .addCookies([{ name: "ui", value: "cosmic", url: ORIGIN }]);

  const response = await page.goto(ROUTE, { waitUntil: "domcontentloaded" });

  // Guard: tools route is expected public (3 free uses) but skip cleanly if
  // local dev forces auth so the failure is a skip, not a false red.
  if (response?.url().includes("/login") || response?.url().includes("/auth")) {
    test.skip(
      true,
      `${ROUTE} redirected to auth in local dev — cosmic mobile path not reachable; DOM review required at Reviewer time.`,
    );
    return;
  }

  await expect(page.locator("html")).toHaveAttribute("data-ui", "cosmic");

  // Cosmic form rendered: battery config + room dimension inputs.
  await expect(page.locator("#h2-num-cells")).toBeVisible();
  await expect(page.locator("#h2-capacity")).toBeVisible();
  await expect(page.locator("#h2-length")).toBeVisible();
  await expect(page.locator("#h2-width")).toBeVisible();
  await expect(page.locator("#h2-height")).toBeVisible();

  // H2 has NO Calculate button: results auto-compute via a debounced useEffect
  // once an input changes. Fill inputs and wait for the mocked result to land.
  await page.locator("#h2-num-cells").fill("60");
  await page.locator("#h2-capacity").fill("100");
  await page.locator("#h2-length").fill("4");
  await page.locator("#h2-width").fill("3");
  await page.locator("#h2-height").fill("2.5");

  // Auto-results populated → the result aside (and Download PDF button) renders.
  await expect(page.getByText("Aperture area")).toBeVisible();

  // The fix under test: the Download PDF button must be reachable by vertical
  // scroll and within the viewport width (no horizontal clip / scroll).
  const downloadBtn = page.getByRole("button", { name: /^Download PDF$/ });
  await downloadBtn.scrollIntoViewIfNeeded();
  await expect(downloadBtn).toBeVisible();

  const box = await downloadBtn.boundingBox();
  expect(box).not.toBeNull();
  // No horizontal clip: the button's right edge stays within the 375px viewport.
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(VIEWPORT_WIDTH);
});
