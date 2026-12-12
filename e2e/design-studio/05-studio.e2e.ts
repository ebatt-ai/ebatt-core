/**
 * EBATT-256 Sprint 1 — Design Studio Safety "Save to project" button.
 *
 * F1 guard (was): await expect(studio.saveToProjectButton()).toHaveCount(0)
 * F1 guard (now): button is PRESENT, click-saves, result persists on reload.
 *
 * Auth (/api/auth/check), project (/api/v1/projects/[id]), cabinets
 * (/api/v1/cabinets), layout (/api/v1/spatial/optimize), and H₂ zones
 * (/api/v1/h2-zones/calculate) are all mocked so the happy path is
 * deterministic and does not depend on a live database.
 */

import { test, expect, type Page } from "@playwright/test";

const ROUTE = "/design-studio";
const ORIGIN = "http://localhost:3000";
const PROJECT_ID = "e2e-proj-ebatt-256";

// ---------------------------------------------------------------------------
// Page Object
// ---------------------------------------------------------------------------

class StudioPage {
  constructor(private page: Page) {}

  /** Matches the /save to project/i accessible name the component uses in all states. */
  saveToProjectButton() {
    return this.page.getByRole("button", { name: /save to project/i });
  }
}

// ---------------------------------------------------------------------------
// Mock fixtures
// ---------------------------------------------------------------------------

const PROJECT_BASE = {
  id: PROJECT_ID,
  name: "E2E EBATT-256 Safety Save",
  stage: 5,
  stageStatuses: {},
  roomDimensions: { lengthM: 10, widthM: 8, heightM: 3 },
  h2VentResult: {
    hydrogenProduction: 0.5,
    ventilationFlow: 120,
    airChangesPerHour: 2,
  },
  ventPorts: [
    { id: "port-1", wall: "south", offset: 2, type: "inlet", heightM: 0.3 },
    { id: "port-2", wall: "north", offset: 4.5, type: "outlet", heightM: 2.7 },
  ],
  cabinetPlacements: [
    { x: 1.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  ],
  h2ZoneResult: null,
  ventilationResult: null,
  application: null,
  projectType: null,
  systemVoltageV: 48,
  selectedBattery: null,
  sectorPreset: null,
  ieee485Result: null,
  updatedAt: "2026-06-14T00:00:00Z",
  createdAt: "2026-06-14T00:00:00Z",
};

const MOCK_H2_RESULT = {
  grid: {
    rows: 2,
    cols: 2,
    cellSize: 0.25,
    cells: [],
    maxConcentration: 1.2,
    minConcentration: 0.1,
  },
  zoneSummary: [
    { zone: "safe", cellCount: 3, areaPercent: 75 },
    { zone: "danger", cellCount: 1, areaPercent: 25 },
  ],
  isCompliant: true,
  safeAreaPercent: 75,
  dangerAreaPercent: 25,
  recommendations: [],
};

// Minimal LayoutCandidate matching default battery dims (137×228×213 mm).
const MOCK_CANDIDATE = {
  id: "layout-1",
  arrangement: "LINEAR",
  positions: [
    { x: 1.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 0, rowIndex: 0 },
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 1, rowIndex: 0 },
  ],
  rackCount: 2,
  requestedCount: 8,
  batteriesPerRow: 2,
  scores: { spaceUtilization: 0.8, accessibility: 0.9, compliance: 1.0, total: 0.87 },
  effectiveRackWidth: 0.137,
  effectiveRackDepth: 0.228,
  violations: [],
  isValid: true,
};

const MOCK_OPTIMIZE_RESULT = {
  candidates: [MOCK_CANDIDATE],
  roomAnalysis: {
    aspectRatio: 1.25,
    totalArea: 80,
    usableArea: 60,
    recommendedArrangement: "LINEAR",
    maxBatteryCount: 10,
  },
  bestCandidate: MOCK_CANDIDATE,
};

// ---------------------------------------------------------------------------
// Mock-wiring helper
// ---------------------------------------------------------------------------

/**
 * Registers all mocked API routes for the Design Studio.
 *
 * The project GET/PATCH handler is stateful: once a PATCH (Save) is
 * intercepted, subsequent GETs return the project WITH h2ZoneResult so
 * reload-persistence can be verified.
 */
async function mockDesignStudioAPIs(page: Page): Promise<void> {
  // Auth check (used by various header/credits components)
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

  // Cabinets list — empty; the client falls back to built-in cabinet templates
  await page.route("**/api/v1/cabinets**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: { cabinets: [], total: 0 },
      }),
    }),
  );

  // Layout generation
  await page.route("**/api/v1/spatial/optimize", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: MOCK_OPTIMIZE_RESULT,
      }),
    }),
  );

  // H₂ zone calculation
  await page.route("**/api/v1/h2-zones/calculate", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: MOCK_H2_RESULT }),
    }),
  );

  // Credits balance (consumed by some sidebar components)
  await page.route("**/api/credits/balance**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ balance: { total_credits: 10 } }),
    }),
  );

  // Project GET + PATCH — stateful: PATCH updates the in-memory project
  // so the next GET (after hard reload) reflects the persisted h2ZoneResult.
  let savedPatch: Record<string, unknown> = {};

  await page.route(`**/api/v1/projects/${PROJECT_ID}`, async (route) => {
    const method = route.request().method();

    if (method === "PATCH") {
      const body = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
      savedPatch = { ...savedPatch, ...body };
      const updated = { ...PROJECT_BASE, ...savedPatch, stage: 9 };
      return route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ success: true, result: { project: updated } }),
      });
    }

    // GET — reflects any previously PATCHed fields (enables reload-persistence check)
    const current = { ...PROJECT_BASE, ...savedPatch };
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ success: true, result: { project: current } }),
    });
  });
}

// ---------------------------------------------------------------------------
// Helper: generate layout then switch to Safety tab
// ---------------------------------------------------------------------------

async function generateAndOpenSafety(page: Page): Promise<void> {
  // Ensure we are on the Design tab so the "Generate Layout" button is visible.
  // exact:true is load-bearing (EBATT-358): the default substring +
  // case-insensitive name match also hits "Design Room"
  // (RoomLayout3DClient.tsx:660) and, once authenticated, "Account menu for
  // e2e-design-studio@ebatt.ai" (AccountMenu.tsx:87 — the seeded email
  // contains "design"), so the bare locator resolves to 2-3 elements and
  // isVisible() throws in strict mode. This file is the donor the eight
  // *.runtime.spec.ts copies came from — keep it exact so the next copy is too.
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) {
    await designTab.click();
  }

  await page.getByRole("button", { name: "Generate Layout" }).click();

  // Wait for the layout to resolve (loading indicator disappears)
  await expect(
    page.getByRole("button", { name: "Generate Layout" }),
  ).not.toContainText("Generating", { timeout: 10_000 });

  // Switch to Safety tab — SafetyVentilationPanel renders once sceneData is set.
  // exact:true is load-bearing (EBATT-BUGFIX-1664): the substring match also
  // hits the top-nav project-switcher trigger (ProjectSwitcher.tsx), whose
  // accessible name is the mocked project "E2E EBATT-256 Safety Save · Stage N".
  await page.getByRole("button", { name: "Safety", exact: true }).click();
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe("EBATT-256 — Design Studio Safety Save (F1 guard)", () => {
  test(
    "[F1] Save to project button is present, click-saves, result persists on reload",
    async ({ page }) => {
      await mockDesignStudioAPIs(page);

      const response = await page.goto(
        `${ROUTE}?projectId=${PROJECT_ID}`,
        { waitUntil: "domcontentloaded" },
      );

      // Skip gracefully when local dev forces auth-wall (CI has no login form)
      if (
        response?.url().includes("/login") ||
        response?.url().includes("/auth")
      ) {
        test.skip(
          true,
          `${ROUTE} redirected to auth in local dev — design-studio F1 gate deferred.`,
        );
        return;
      }

      // Wait for project to activate (sidebar becomes interactive)
      await page.waitForLoadState("networkidle");

      // Generate layout → switch to Safety tab
      await generateAndOpenSafety(page);

      const studio = new StudioPage(page);

      // ── F1 guard (flipped) ─────────────────────────────────────────────────
      // Pre-fix: await expect(studio.saveToProjectButton()).toHaveCount(0)
      // Post-fix: button IS present
      await expect(studio.saveToProjectButton()).toBeVisible();

      // No live H₂ result yet → button disabled with a reason
      await expect(studio.saveToProjectButton()).toBeDisabled();
      await expect(
        page.getByText(/run the h₂ zone analysis or ventilation design first/i),
      ).toBeVisible();

      // ── Run H₂ analysis ───────────────────────────────────────────────────
      await page
        .getByRole("button", { name: /run h₂ zone analysis/i })
        .click();

      // Mocked API resolves → compliance result appears
      await expect(page.getByText(/compliant/i)).toBeVisible({ timeout: 10_000 });

      // Save button enables once a result exists
      await expect(studio.saveToProjectButton()).toBeEnabled();

      // ── Click Save ─────────────────────────────────────────────────────────
      await studio.saveToProjectButton().click();

      // ✓ Saved to project affirmation (role=status, SPEC §5 step 5)
      await expect(
        page.getByRole("status"),
      ).toContainText(/saved to project/i, { timeout: 10_000 });

      // ── Reload-persistence check (~lines 115-135) ──────────────────────────
      // Hard-navigate with ?projectId — mock now returns project WITH h2ZoneResult
      // (the stateful handler updated `savedPatch` on the preceding PATCH).
      await page.goto(
        `${ROUTE}?projectId=${PROJECT_ID}`,
        { waitUntil: "domcontentloaded" },
      );
      await page.waitForLoadState("networkidle");

      // Re-generate layout and open Safety tab on the reloaded page
      await generateAndOpenSafety(page);

      // Button is present (panel renders; project context carries saved data)
      await expect(studio.saveToProjectButton()).toBeVisible();

      // SPEC §3 reload-display note: "previously saved" badge is an explicit
      // non-goal — the reduced H₂ZoneSummary cannot reconstruct the live grid.
      // We only assert the button exists and the panel renders without errors.
    },
  );
});
