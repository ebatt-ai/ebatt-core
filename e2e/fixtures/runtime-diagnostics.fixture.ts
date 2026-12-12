/**
 * EBATT-354 Sprint 1 — runtime diagnostics: the Playwright half.
 *
 * INERT UNTIL A SPEC OPTS IN. Existing runtime specs import `test` from
 * `@playwright/test` and are NOT modified by this sprint (spec §5 "Constraint"),
 * so nothing attaches this recorder yet. A spec opts in by importing `test` from
 * here instead; Sprint 2's `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts` is the
 * first consumer. Until then the `runtime-diagnostics` CI artifact is legitimately
 * EMPTY — that is correct Sprint-1 state, which is why the upload step in
 * `.github/workflows/e2e-runtime-acceptance.yml` uses `if-no-files-found: warn`.
 *
 * This file value-imports `@playwright/test` and therefore must NEVER be imported
 * by a vitest test. The pure, unit-testable core lives in `./runtime-diagnostics`;
 * see that module's header for why the split exists.
 */
import { test as base, type Page } from "@playwright/test";
import { relative } from "node:path";

import {
  shouldRecordResponse,
  writeDiagnostics,
  type DiagnosticEvent,
} from "./runtime-diagnostics";

export {
  verdictFor,
  writeDiagnostics,
  sanitizeReportFilename,
  shouldRecordResponse,
  MAX_EVENTS_PER_REPORT,
  TRUNCATION_MARKER,
  DIAGNOSTICS_DIR,
  type DiagnosticEvent,
  type DiagnosticReport,
  type GateVerdict,
} from "./runtime-diagnostics";

/**
 * Subscribe the four page listeners, appending to `events` in arrival order.
 *
 * Responses are filtered by `shouldRecordResponse` so a page load's 2xx static
 * assets cannot consume the `MAX_EVENTS_PER_REPORT` budget ahead of the compute
 * POST this spec exists to observe.
 */
function attachRecorders(page: Page, events: DiagnosticEvent[]): void {
  // Monotonic origin — `performance.now()`, never a wall-clock read, so `atMs`
  // stays diff-stable across runs (spec §4.1).
  const origin = performance.now();
  const atMs = (): number => Math.round(performance.now() - origin);

  page.on("console", (msg) => {
    events.push({
      atMs: atMs(),
      kind: "console",
      label: msg.type(),
      detail: msg.text(),
      status: null,
    });
  });

  page.on("pageerror", (error) => {
    events.push({
      atMs: atMs(),
      kind: "pageerror",
      label: "pageerror",
      detail: error.message,
      status: null,
    });
  });

  page.on("response", (response) => {
    const status = response.status();
    const url = response.url();
    if (!shouldRecordResponse(url, status)) return;
    events.push({
      atMs: atMs(),
      kind: "response",
      label: response.request().method(),
      detail: url,
      status,
    });
  });

  page.on("requestfailed", (request) => {
    events.push({
      atMs: atMs(),
      kind: "requestfailed",
      label: request.method(),
      detail: request.url(),
      status: null,
    });
  });
}

/**
 * `test` extended with an auto-attached runtime recorder.
 *
 * Captures `console`, `pageerror`, `response` (filtered by `shouldRecordResponse`)
 * and `requestfailed` for the whole test, then flushes one `DiagnosticReport` to
 * `e2e-results/runtime-diagnostics/` during teardown.
 *
 * The teardown MUST run on failure too: `playwright.preview.config.ts:45` sets
 * `retries: 0`, so a probe gets exactly one attempt and the entire point is
 * capturing the FAILING run (spec §7). Playwright runs fixture teardown regardless
 * of test outcome, and the write is wrapped in try/catch that logs rather than
 * throws — a write error must never convert a captured failure into an uncaptured
 * one, nor turn a passing test red.
 */
export const test = base.extend<{ runtimeDiagnostics: void }>({
  runtimeDiagnostics: [
    async ({ page }, use, testInfo): Promise<void> => {
      const events: DiagnosticEvent[] = [];
      attachRecorders(page, events);

      await use();

      try {
        writeDiagnostics({
          // Repo-relative, matching the `specFile` form the EBATT-347 registry
          // joins on (`e2e/…runtime.spec.ts`); `testInfo.file` is absolute.
          specFile: relative(process.cwd(), testInfo.file),
          // Byte-verbatim — the classifier joins on the exact (specFile, testTag)
          // pair and `[§8.A #3]` must never normalize to `[§8.A#3]` (spec §2.1).
          testTitle: testInfo.title,
          events,
        });
      } catch (error) {
        console.error(
          `[runtime-diagnostics] failed to write report for "${testInfo.title}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
    { auto: true },
  ],
});

export { expect } from "@playwright/test";
