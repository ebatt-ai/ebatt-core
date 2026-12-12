/**
 * EBATT-375 Sprint 3 (spec §4.3) — the composed fixture: EBATT-354's runtime
 * event recorder PLUS this item's deadline/main-thread-lag recorder, behind one
 * import line. A spec opts in by importing `test` from here instead of from
 * `@playwright/test` (the `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts:43-45`
 * precedent) and then wrapping a deadline in `deadline.measure(...)`.
 *
 * `base` is `./runtime-diagnostics.fixture`, NOT `@playwright/test`: extending
 * Playwright directly would drop the console/pageerror/response capture Sprint 6
 * needs alongside the timings, and would cost the opting-in spec a second import.
 *
 * This file value-imports `@playwright/test` transitively (through
 * `runtime-diagnostics.fixture`) and must therefore NEVER be imported by a vitest
 * test. It is named `*.fixture.ts`, which vitest's default include
 * (`**\/*.{test,spec}.?(c|m)[jt]s?(x)` — `vitest.config.ts` declares no `include`)
 * does not match. The unit-testable half of this item is `./deadline-probe`.
 */
import { basename, relative } from "node:path";

import { test as base, expect } from "./runtime-diagnostics.fixture";
import {
  deadlineSink,
  measureDeadline,
  writeDeadlineSidecar,
} from "./deadline-probe";

export { expect };

export interface DeadlineApi {
  /** Wrap a deadline; the record is appended to this test's sidecar report. */
  measure<T>(label: string, budgetMs: number, body: () => Promise<T>): Promise<T>;
}

/**
 * The `spec=` label stamped into every `[DEADLINE]` marker line: the spec
 * basename with its `.runtime.spec.ts` tail stripped, e.g.
 * `e2e/design-studio/auto-update.runtime.spec.ts` → `auto-update`.
 *
 * Matches Sprint 1's `formatThroughputMarker({ spec: "ebatt-375-scene-throughput" })`
 * (`ebatt-375-scene-throughput.runtime.spec.ts:90`), so Sprint 6 parses `spec=`
 * identically for `[FPS_THROUGHPUT]` and `[DEADLINE]` — one grep convention, two axes.
 */
export function specLabelOf(specFile: string): string {
  return basename(specFile).replace(/\.runtime\.spec\.ts$/, "");
}

export const test = base.extend<{ deadline: DeadlineApi }>({
  /**
   * `{ auto: true }` is a data-integrity requirement, not a convenience.
   *
   * `deadlineSink` is module-level mutable state (`deadline-probe.ts:24-29`).
   * Auto is what guarantees `reset()`/`drain()` bracket EVERY test in an opted-in
   * file. With opt-in-by-destructure, a sibling test that forgot to destructure
   * `deadline` would never reset the sink and the NEXT test's sidecar would
   * silently inherit the previous test's records — a corruption Sprint 6 could
   * not detect from the artifact. An auto fixture can still be destructured by
   * name, so the two consumer specs use it exactly as if it were opt-in.
   *
   * Cost: this fixture depends on `page`, so `page` is instantiated for every
   * test in these files. Both consumers already use it.
   */
  deadline: [
    async ({ page }, use, testInfo): Promise<void> => {
      // Repo-relative, matching the `specFile` form the EBATT-347 registry joins
      // on; `testInfo.file` is absolute (runtime-diagnostics.fixture.ts:119-121).
      const specFile = relative(process.cwd(), testInfo.file);
      deadlineSink.reset(specLabelOf(specFile));

      await use({
        measure: (label, budgetMs, body) =>
          measureDeadline(page, label, budgetMs, body),
      });

      try {
        writeDeadlineSidecar({
          specFile,
          // Byte-verbatim — `[§8.A #3]` must never normalize to `[§8.A#3]`
          // (runtime-diagnostics.ts:114-124).
          testTitle: testInfo.title,
          records: deadlineSink.drain(),
        });
      } catch (error) {
        // Logs, never throws — the exact contract
        // `runtime-diagnostics.fixture.ts:117-133` states. A sidecar write error
        // must never convert a captured failure into an uncaptured one, nor turn
        // a passing test red.
        console.error(
          `[deadline-probe] failed to write sidecar for "${testInfo.title}": ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    },
    { auto: true },
  ],
});
