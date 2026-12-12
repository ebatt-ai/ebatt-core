/**
 * Zero re-entry acceptance specs (e2e/zero-reentry/*.acceptance.spec.ts).
 *
 * These specs define "fixed" for the 2026-09-29 zero re-entry audit and are
 * EXPECTED TO FAIL until the fixes land. They are deliberately kept out of:
 *   - the default config and the runtime browser job (they use the
 *     `.acceptance.spec.ts` suffix and self-skip unless E2E_ZR_CONFIG=1), and
 *   - the required §8.A legs / ra-floor (no `.github/ra-legs/` entry, no
 *     `PASS  RA-` lines).
 *
 * Run (local preview on :8788, seeded):
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   eval "$(npx tsx scripts/seed-zero-reentry-e2e.ts | grep '^export ')"
 *   npx playwright test -c playwright.zero-reentry.config.ts
 * Set PW_CHANNEL=chrome to use the system Chrome where Playwright's Chromium
 * is unavailable.
 */
import { defineConfig, devices } from "@playwright/test";

const EXTERNAL_BASE_URL = process.env.E2E_PREVIEW_BASE_URL;
const LOCAL_PREVIEW_URL = "http://localhost:8788";

process.env.E2E_ZR_CONFIG = "1";

export default defineConfig({
  testDir: "./e2e/zero-reentry",
  testMatch: ["**/*.acceptance.spec.ts"],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "e2e-results/zero-reentry-results.json" }]],
  use: {
    baseURL: EXTERNAL_BASE_URL ?? LOCAL_PREVIEW_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    // Lets page.route() see navigation requests the app's service worker would otherwise answer.
    serviceWorkers: "block",
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
  projects: [{ name: "zero-reentry", use: { ...devices["Desktop Chrome"] } }],
  ...(EXTERNAL_BASE_URL
    ? {}
    : {
        webServer: {
          command: "npm run preview:local -- --port 8788",
          url: LOCAL_PREVIEW_URL,
          reuseExistingServer: true,
          timeout: 180_000,
        },
      }),
});
