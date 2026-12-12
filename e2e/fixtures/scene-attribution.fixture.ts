/**
 * EBATT-381 Sprint 3 (spec §4.4) — the scene-attribution fixture tier, INSERTED between
 * `deadline-probe.fixture` and `paint-timeline.fixture` rather than appended above them.
 * Insertion is what arms every paint consumer (row 6 and the two EBATT-378 probe specs)
 * without any of them changing a line; appending would arm only specs that opt in here, and
 * §8.A A5 wants a sidecar for all four rows under study. A spec opts in by importing `test`
 * from here instead of from `@playwright/test` (deadline-probe.fixture.ts:1-6), and then
 * passively records longtasks and WebGL context-loss events. It hands the test NOTHING —
 * hence `{ attribution: void }`.
 *
 * `base` is `./deadline-probe.fixture`, NOT `@playwright/test`: extending Playwright directly
 * would drop the EBATT-354 capture and the EBATT-375 `deadline` recorder rows 1/4/6/8 depend
 * on. `expect` and `specLabelOf` are re-exported because `paint-timeline.fixture.ts` imports
 * all THREE names from its base — a missing re-export is a COLLECTION-time failure.
 *
 * Value-imports `@playwright/test` transitively, so this file must NEVER be imported by a
 * vitest test; its unit-testable halves are `./scene-attribution-recorder` and
 * `./scene-attribution`. Keep behaviour there, wiring here.
 */
import { relative } from "node:path";

import { test as base, expect, specLabelOf } from "./deadline-probe.fixture";
import { createAttributionRecorder } from "./scene-attribution-recorder";

export { expect, specLabelOf };

export const test = base.extend<{ attribution: void }>({
  /**
   * `{ auto: true }` is an ordering requirement, not a convenience: `install()` must register
   * its in-page script BEFORE the first navigation, and nothing destructures `attribution`
   * (it is `void`), so an opt-in fixture would simply never run.
   *
   * Teardown ordering: setup runs `runtime-diagnostics → deadline → attribution → paint`, so
   * teardown reverses to `paint → attribution → deadline`. This tier's single page read
   * therefore lands AFTER `paint.finalize`, i.e. after every measured window has closed —
   * which is what makes spec §4.5 hold for the paint consumers too.
   */
  attribution: [
    async ({ page }, use, testInfo): Promise<void> => {
      // Repo-relative, matching the `specFile` form the EBATT-347 registry joins on;
      // `testInfo.file` is absolute (deadline-probe.fixture.ts:64-66).
      const specFile = relative(process.cwd(), testInfo.file);
      const recorder = createAttributionRecorder(page);
      await recorder.install();

      await use(undefined);

      // `finalize` never throws (it swallows both the page read and the sidecar write), so no
      // try/catch is needed here — the route `paint-timeline.fixture.ts:58-62` also takes.
      await recorder.finalize({
        specLabel: specLabelOf(specFile),
        specFile,
        // Byte-verbatim — `[§8.A #3]` must never normalize (runtime-diagnostics.ts:114-124).
        testTitle: testInfo.title,
      });
    },
    { auto: true },
  ],
});
