/**
 * EBATT-372 Sprint 2 (spec §4.3) — the measuring probe wait.
 *
 * Replaces the three raw `waitForFunction` sites in the design-studio runtime
 * specs so each probe wait self-reports frame throughput on BOTH the completing
 * and the timing-out path. Sprint 3 greps `FPS_THROUGHPUT_MARKER` out of the CI
 * job log to obtain `T` and apply the Arm A/B decision rule.
 *
 * Two house rules in `.claude/rules/quality-gates.md` look violated here and are
 * not. Both are deliberate; neither may be "tidied" away:
 *
 * 1. `console.log` — the ban targets PRODUCTION code. This is Playwright test
 *    infrastructure under `e2e/`, never bundled into a Worker, and the marker
 *    line it prints IS this sprint's deliverable (the artifact Sprint 3 and item
 *    P22 consume). Removing it removes the measurement.
 * 2. The bare `catch {}` around `page.evaluate` — swallowing an evaluate failure
 *    is REQUIRED so a closed/crashed page reports zeros instead of masking the
 *    real timeout error re-thrown below it. Narrowing it to a rethrow would
 *    replace the genuine `TimeoutError` with an incidental one.
 *
 * The only deviation from §4.3's literal text is the import form: `import type`
 * rather than `import { type Page }`. A VALUE import of `@playwright/test`
 * breaks vitest collection (`dcsc-gate-state.ts:19-20`, `ieee485-compute.ts:37`,
 * `auth-redirect.ts:19`), and `src/__tests__/e2e/fps-probe-wait.test.ts` drives
 * this module from vitest. `Page` is used only as a type, so behaviour is
 * identical.
 */
import type { Page } from "@playwright/test"; // type-only ⇒ erased; safe to import under vitest (node)

import {
  FPS_PROBE_WINDOW_KEY,
  formatThroughputMarker,
} from "../../src/lib/3d/fps-probe";

/** Poll the probe to `status === "done"`, emitting exactly one
 *  FPS_THROUGHPUT_MARKER line on BOTH the completing and the timing-out path.
 *
 *  LOAD-BEARING: the catch block re-throws the original error. This helper
 *  exists to make the failure measurable, NEVER to make it pass — a swallowed
 *  timeout would turn a red row green while rendering at 3 fps, which is the
 *  dishonesty this program exists to remove.
 */
export async function awaitProbeDone(
  page: Page,
  spec: string,
  probe: string,
  timeoutMs: number,
): Promise<void> {
  const startedAt = Date.now();
  const report = async (outcome: "done" | "timeout"): Promise<void> => {
    const elapsedMs = Date.now() - startedAt;
    let framesRendered = 0;
    let renderer = "unknown";
    try {
      const snapshot = await page.evaluate((key) => {
        const h = (
          window as unknown as Record<
            string,
            { framesRendered?: number; renderer?: string } | undefined
          >
        )[key];
        return { frames: h?.framesRendered ?? 0, renderer: h?.renderer ?? "unknown" };
      }, FPS_PROBE_WINDOW_KEY);
      framesRendered = snapshot.frames;
      renderer = snapshot.renderer;
    } catch {
      // Page closed/crashed: report zeros rather than masking the real error
      // below with an evaluate failure.
    }
    console.log(
      formatThroughputMarker({ spec, probe, framesRendered, elapsedMs, renderer, outcome }),
    );
  };

  try {
    await page.waitForFunction(
      (key) =>
        (window as unknown as Record<string, { status?: string }>)[key]?.status ===
        "done",
      FPS_PROBE_WINDOW_KEY,
      { timeout: timeoutMs },
    );
  } catch (err) {
    await report("timeout");
    throw err; // the row stays RED — see LOAD-BEARING above
  }
  await report("done");
}
