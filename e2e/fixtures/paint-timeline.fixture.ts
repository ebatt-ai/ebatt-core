/**
 * EBATT-378 Sprint 3 (spec §4.2) — the composed paint fixture: EBATT-354's
 * runtime event recorder PLUS EBATT-375's `deadline` recorder PLUS this item's
 * `paint` window recorder, behind one import line. A spec opts in by importing
 * `test` from here instead of from `@playwright/test`, exactly as
 * `deadline-probe.fixture.ts:1-6` describes for its own tier.
 *
 * `base` is `./scene-attribution.fixture`, NOT `@playwright/test`: extending
 * Playwright directly would drop the EBATT-354 console/pageerror/response
 * capture and the EBATT-375 `deadline` recorder that rows 1/4/6/8 already
 * depend on, and would cost the opting-in spec two more import lines.
 *
 * EBATT-381 Sprint 3 INSERTED that tier beneath this one (it was
 * `./deadline-probe.fixture` before). Nothing was dropped: the new base itself
 * extends `deadline-probe.fixture` and re-exports the same three names, so both
 * recorders stay attached and every consumer of THIS file now also records scene
 * attribution without changing a line. Case W1 in
 * `src/__tests__/e2e/scene-attribution.test.ts` asserts that transitivity.
 *
 * This file value-imports `@playwright/test` transitively (through
 * `deadline-probe.fixture` → `runtime-diagnostics.fixture`) and must therefore
 * NEVER be imported by a vitest test. It is named `*.fixture.ts`, which vitest's
 * default include (`**\/*.{test,spec}.?(c|m)[jt]s?(x)` — `vitest.config.ts`
 * declares no `include`) does not match. The unit-testable half of this sprint is
 * `./paint-timeline-recorder`, and `src/__tests__/e2e/paint-timeline-recorder.test.ts`
 * drives it directly. Keep behaviour there, wiring here.
 *
 * INERT as of Sprint 3: no `*.runtime.spec.ts` imports this file yet. Sprint 4's
 * null test is the first consumer and Sprint 5 arms row 6. A `.paint-windows.json`
 * sidecar appearing in the `runtime-diagnostics` artifact before then means
 * something armed the instrument early (plan §8 RA3).
 */
import { relative } from "node:path";

import { test as base, expect, specLabelOf } from "./scene-attribution.fixture";
import { createPaintRecorder, type PaintApi } from "./paint-timeline-recorder";

export { expect };
export type { PaintApi };

export const test = base.extend<{ paint: PaintApi }>({
  /**
   * `{ auto: true }` matches both ancestors, and here it is an ordering
   * requirement rather than a convenience: `install()` must register its
   * `addInitScript` BEFORE the first navigation, and a test that navigates in a
   * `beforeEach` before ever destructuring `paint` would otherwise install the
   * in-page recorder too late to see the frames under study. An auto fixture is
   * still destructurable by name, so consumers use it as if it were opt-in.
   *
   * Teardown ordering, for the reviewer: setup is now
   * `runtime-diagnostics → deadline → attribution → paint`, so teardown reverses
   * to `paint → attribution → deadline`. `finalize` reads nothing those produce,
   * so the order is not load-bearing here — but it is the reason `finalize` may
   * not be made to depend on the `.deadlines.json` sidecar, and it is what puts
   * the attribution tier's single page read after this one, i.e. after every
   * measured window has closed (EBATT-381 spec §4.5).
   */
  paint: [
    async ({ page }, use, testInfo): Promise<void> => {
      // Repo-relative, matching the `specFile` form the EBATT-347 registry joins
      // on; `testInfo.file` is absolute (deadline-probe.fixture.ts:64-66).
      const specFile = relative(process.cwd(), testInfo.file);
      const recorder = createPaintRecorder(page);
      await recorder.install();

      await use(recorder.api);

      // `finalize` never throws (it swallows both the page read and the sidecar
      // write), so no try/catch is needed here. The `deadline` teardown reaches
      // the same never-throw outcome by the other route — an explicit try/catch
      // around its `writeDeadlineSidecar` call (deadline-probe.fixture.ts:74-92);
      // this tier pushes the guard down into the recorder instead.
      await recorder.finalize({
        specLabel: specLabelOf(specFile),
        specFile,
        // Byte-verbatim — `[§8.A #3]` must never normalize to `[§8.A#3]`
        // (runtime-diagnostics.ts:114-124).
        testTitle: testInfo.title,
      });
    },
    { auto: true },
  ],
});
