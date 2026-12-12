/**
 * Playwright config for the interview-capture journeys (EBATT-733, programme ic-e2e). It alone owns
 * e2e/interviews/ (playwright.preview.config.ts ignores that directory). Gating: run by
 * .github/workflows/interview-e2e.yml with no suppressor. With E2E_PREVIEW_BASE_URL set (CI) it
 * starts nothing; locally it starts the capture server and the routes-stripped preview, whose
 * .dev.vars must hold RESEND_API_BASE=CAPTURE_URL and RESEND_API_KEY=test-dummy (SPEC §8.A).
 */
import { defineConfig, devices } from "@playwright/test";
import { CAPTURE_URL } from "./e2e/interviews/support/capture";

const EXTERNAL_BASE_URL = process.env.E2E_PREVIEW_BASE_URL;
const LOCAL_PREVIEW_URL = "http://localhost:8788";
const PREVIEW_START_TIMEOUT_MS = 180_000;
const CAPTURE_START_TIMEOUT_MS = 30_000;

// The specs self-skip unless this is set (RUNTIME_CONFIG_ACTIVE); spawned workers inherit it.
process.env.E2E_RUNTIME_CONFIG = "1";

export default defineConfig({
  testDir: "./e2e/interviews",
  testMatch: ["**/*.runtime.spec.ts"],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "e2e-results/interview-results.json" }]],
  use: {
    baseURL: EXTERNAL_BASE_URL ?? LOCAL_PREVIEW_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    serviceWorkers: "block",
  },
  projects: [{ name: "interviews", use: { ...devices["Desktop Chrome"] } }],
  ...(EXTERNAL_BASE_URL
    ? {}
    : {
        webServer: [
          {
            command: "npx tsx e2e/interviews/support/capture-server.ts",
            url: `${CAPTURE_URL}/__health`,
            reuseExistingServer: true,
            timeout: CAPTURE_START_TIMEOUT_MS,
          },
          {
            command: "npm run preview:local -- --port 8788",
            url: LOCAL_PREVIEW_URL,
            reuseExistingServer: true,
            timeout: PREVIEW_START_TIMEOUT_MS,
          },
        ],
      }),
});
