/**
 * Workers-runtime Playwright config for the EBATT-269 §8.A runtime acceptance
 * (Sprint 4). SEPARATE from the default `playwright.config.ts` (whose
 * `webServer` is `next dev`, which does NOT populate
 * `Symbol.for('__cloudflare-context__')` and therefore proves nothing for the
 * live-Worker 500). This config stands up a real Workers runtime and drives a
 * browser against it.
 *
 * Two modes:
 *   1. Local: `webServer` runs `npm run preview:local` (build → workerd + local
 *      D1 + local R2) on http://localhost:8788. It uses `preview:local`, NOT
 *      `preview`, on purpose: the production `routes` binding in wrangler.jsonc
 *      makes plain `wrangler dev` simulate Host/Origin as `ebatt.ai`, which 403s
 *      every in-browser session-authenticated POST (Generate Layout, the PATCH
 *      round-trip, …). `preview:local` runs against a routes-stripped config so
 *      the Worker sees the real localhost origin and those POSTs return 2xx —
 *      that is what lets the K1/K2/K4-style in-browser assertions actually run
 *      here instead of skip-with-note. Root cause: No-Smoke/iwo-dbos-stack#46.
 *      The build+preview is slow → 180s timeout.
 *   2. External (fallback F2): when E2E_PREVIEW_BASE_URL is set, use it as
 *      baseURL and OMIT `webServer` — run against a deployer-provided
 *      preview/staging whose D1 has been seeded.
 *
 * The matching default config must NOT pick this spec up against `next dev`:
 * the runtime spec self-skips unless this config ran it (it gates on
 * E2E_RUNTIME_CONFIG, set below, or E2E_PREVIEW_BASE_URL). We set the env in
 * module scope so spawned workers inherit it; we do NOT edit the default
 * config (forbidden this sprint).
 */
import { defineConfig, devices } from "@playwright/test";

const EXTERNAL_BASE_URL = process.env.E2E_PREVIEW_BASE_URL;
const LOCAL_PREVIEW_URL = "http://localhost:8788";
const baseURL = EXTERNAL_BASE_URL ?? LOCAL_PREVIEW_URL;

// Signal to the runtime spec that it is running under the Workers-runtime
// config (the default config never sets this, so the spec skips there).
process.env.E2E_RUNTIME_CONFIG = "1";

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["**/*.runtime.spec.ts"],
  // EBATT-733: e2e/interviews/ runs only under playwright.interviews.config.ts (the gating
  // interview-e2e job), never twice. A RegExp, because Playwright matches testIgnore against the
  // absolute file path.
  testIgnore: [/[\\/]e2e[\\/]interviews[\\/]/],
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "e2e-results/runtime-results.json" }]],
  use: {
    baseURL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    // EBATT-368 Sprint 6: the app registers /sw.js from the root layout
    // (src/app/layout.tsx:108 -> ServiceWorkerRegistration.tsx:9), and that SW
    // claims the open page (public/sw.js:27,41) then answers every same-origin
    // GET under /api/ from its own scope (public/sw.js:56-57,101-103).
    // Playwright's page.route() does not intercept Service-Worker-issued
    // requests, so any stub racing the SW's activation is silently bypassed and
    // the test hits the real route instead. That is what pins DCSC to
    // "unauthenticated" while the header, whose probe fires earlier, sees the
    // stub (registry rows 11/18). No runtime spec asserts SW behaviour — the
    // offline tests are unit tests over public/sw.js — so blocking it here
    // costs no coverage.
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "workers-runtime",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  // Local mode only: when an external preview URL is provided we run against
  // it and start no server.
  ...(EXTERNAL_BASE_URL
    ? {}
    : {
        webServer: {
          // preview:local (routes-stripped) so in-browser session-auth POSTs are
          // not 403'd by the ebatt.ai route-host simulation — see header + #46.
          // `-- --port 8788` binds the port this config's baseURL expects.
          command: "npm run preview:local -- --port 8788",
          url: LOCAL_PREVIEW_URL,
          reuseExistingServer: true,
          timeout: 180_000,
        },
      }),
});
