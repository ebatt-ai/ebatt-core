import { defineConfig } from "vitest/config";
import { resolve } from "path";

export default defineConfig({
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    // Cap the worker pool at half the cores (#1538). The default (cores - 1
    // workers) oversubscribed the shared 12-core IWO workers and self-hosted
    // CI runners, where several suites and builds run at once, and tests that
    // pass alone timed out in the full run. Measured on one of them, 2026-10-06,
    // shard 1/2 at load average 80-87: 363 s with the default against 287 s
    // with 6, with identical counts. Set VITEST_MAX_WORKERS to a whole worker
    // count to override it on CI or on a quiet host (vitest 4 also reads that
    // variable itself with parseInt, so a "%" value there is not a percentage).
    maxWorkers: process.env.VITEST_MAX_WORKERS || "50%",
    exclude: [
      "**/node_modules/**",
      "**/.git/**",
      "**/*.integration.test.ts",
      // Build output + sibling git worktrees: vitest has no `include`, so it
      // otherwise crawls these and scans stale/duplicate test files (a local
      // `npm run preview` build or `.claude/worktrees/*` IWO checkouts ballooned
      // the run to ~270k phantom "tests"). CI is unaffected (clean checkout),
      // but excluding them keeps local `vitest run` honest.
      "**/.open-next/**",
      "**/.next/**",
      "**/.claude/worktrees/**",
      // Playwright owns these roots. vitest has no `include`, so without this
      // it collects them and every file fails at collection with "Playwright
      // Test did not expect test()/test.describe() to be called here" — a
      // tooling conflict, not an assertion failure, that made a red `npm test`
      // the permanent normal state and hid real regressions behind it (#538).
      "e2e/**",
      "tests/snapshots/**",
    ],
  },
  esbuild: {
    jsx: "automatic",
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
});
