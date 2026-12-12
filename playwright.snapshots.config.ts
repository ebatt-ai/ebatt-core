import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config for visual-regression snapshot suite.
 *
 * Separate from playwright.config.ts (which targets ./e2e) so the snapshot
 * suite can run independently via:
 *   npx playwright test --config=playwright.snapshots.config.ts
 *
 * Spec §10.5 requires this config plus tests/snapshots/setup.ts and at
 * minimum one anchor snapshot before Sprint 1 merges.
 * EBATT-597: tolerance follows ADR-035 decision 2 (0 px withdrawn).
 */

/** ADR-035 decision 2: SwiftShader is not byte-stable (27/40 re-captures differed, up to 285 px),
 *  so 0 px is withdrawn; 1,024 px at 1280×800 is the advisory tolerance. */
const ADR035_MAX_DIFF_PIXELS = 1024;
/** EBATT-597: Sprint 6's capture step runs `next dev` on a port clear of the :8788 preview. */
const PORT = Number(process.env.SNAPSHOT_PORT ?? 3000);
const BASE_URL = `http://localhost:${PORT}`;
const WEB_SERVER_TIMEOUT_MS = 180_000; // cold `next dev` compile of the 3D routes on CI

export default defineConfig({
  testDir: "./tests/snapshots",
  // Never cleans the preview suite's test-results/ when both run in one job.
  outputDir: "test-results-snapshots",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["html", { outputFolder: "playwright-report-snapshots" }]],
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "Desktop Chrome",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Reuse the same dev server as the main e2e config
  webServer: {
    command: `NEXT_PUBLIC_QUICK_DESIGN_ENABLED=true npm run dev -- --port ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: WEB_SERVER_TIMEOUT_MS,
  },
  expect: {
    toHaveScreenshot: {
      maxDiffPixels: ADR035_MAX_DIFF_PIXELS,
    },
    toMatchSnapshot: {
      maxDiffPixels: ADR035_MAX_DIFF_PIXELS,
    },
  },
});
