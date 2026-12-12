/**
 * EBATT-381 Sprint 3 (spec §4.5) — the Playwright-typed half of the scene-attribution
 * instrument: everything the fixture DOES, none of the wiring. Structural mirror of
 * `paint-timeline-recorder.ts`. TYPE-ONLY Playwright tier: `import type { Page }` erases at
 * compile time, so vitest can still read this file; case W4 in
 * `src/__tests__/e2e/scene-attribution.test.ts` pins that it never becomes a value import.
 *
 * THE PERTURBATION BUDGET (spec §4.5), restated because a future edit will be tempted: this
 * recorder is PURELY PASSIVE. Unlike `PaintRecorder` it has NO `api` member, hands the test
 * nothing, and makes exactly TWO page contacts per test — one `addInitScript` at setup before
 * any navigation, one `page.evaluate` at teardown after every measured window has closed —
 * with ZERO in-page calls between. EBATT-375's `measureDeadline` bracketed row 6's 150 ms gap
 * with two in-page evaluations, dilated it ~9x, FLIPPED ROW 6 GREEN, and was reverted at
 * `09d5a5b7` (spec §2.1). An instrument that moves what it measures produces no measurement.
 *
 * `console.log` is not a `.claude/rules/quality-gates.md` violation here, for the reason
 * `paint-timeline-recorder.ts:31-34` records: the ban targets PRODUCTION code, this is
 * Playwright infrastructure under `e2e/` never bundled into a Worker, and the emitted
 * `[SCENE_ATTRIBUTION]` line IS the artifact spec §8.A A7 reads. No module-level mutable
 * state: everything lives in the returned closure.
 */
import type { Page } from "@playwright/test";

import {
  ATTRIBUTION_CAP,
  ATTRIBUTION_WINDOW_KEY,
  buildSceneAttributionScript,
  formatAttributionMarker,
  summarizeAttribution,
  writeAttributionSidecar,
  type GlContextEvent,
  type LongTaskSample,
} from "./scene-attribution";

/** The spec-identifying fields `finalize` stamps into the marker and the sidecar. */
export interface AttributionFinalizeArgs {
  /** From `specLabelOf` — RECEIVED, never re-derived (paint-timeline-recorder.ts:65-69). */
  specLabel: string;
  /** Repo-relative, matching the `specFile` form the EBATT-347 registry joins on. */
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
}

export interface AttributionRecorder {
  /** ONE in-page script registration, at setup, before any navigation. */
  install(): Promise<void>;
  /** THE ONLY page read, at teardown, after every window has closed. Never throws. */
  finalize(args: AttributionFinalizeArgs): Promise<void>;
}

/**
 * The in-page state as it comes off the wire — every field SUSPECT. Typing it loosely is what
 * makes the coercion in `finalize` meaningful: `summarizeAttribution` is total over its
 * element VALUES but still iterates its array arguments, so a page carrying an older or
 * partial state would throw inside a teardown whose contract (spec §4.3) is "never throws".
 */
interface RawAttributionState {
  longTasks?: unknown;
  gl?: unknown;
  truncated?: unknown;
}

export function createAttributionRecorder(page: Page): AttributionRecorder {
  const install = async (): Promise<void> => {
    // Once, at setup. The registration re-runs on every navigation with a fresh `window` and
    // the script early-returns when already installed (scene-attribution.ts:123).
    await page.addInitScript(
      buildSceneAttributionScript(ATTRIBUTION_WINDOW_KEY, ATTRIBUTION_CAP),
    );
  };

  const read = async (): Promise<RawAttributionState> => {
    try {
      const key = ATTRIBUTION_WINDOW_KEY;
      type Store = Record<string, RawAttributionState | undefined>;
      return (await page.evaluate((k: string) => (window as unknown as Store)[k] ?? null, key)) ?? {};
    } catch {
      // Page closed/crashed: an empty state, never an uncaptured failure (the
      // `deadline-probe.ts:227-230` contract). REPORT, never infer — an empty summary beside
      // a red row is itself evidence, and readable as such.
      return {};
    }
  };

  const finalize = async (args: AttributionFinalizeArgs): Promise<void> => {
    const state = await read();
    const longTasks = Array.isArray(state.longTasks) ? (state.longTasks as LongTaskSample[]) : [];
    const gl = Array.isArray(state.gl) ? (state.gl as GlContextEvent[]) : [];
    // A SECOND try, deliberately separate from the read's: a dead page must still produce a
    // sidecar (scene-attribution.ts:221-230 — the write is unconditional because an ABSENT
    // file is ambiguous between "armed, observed nothing" and "never armed"), and a write
    // failure must never convert a captured failure into an uncaptured one.
    try {
      const summary = summarizeAttribution(longTasks, gl, state.truncated === true);
      console.log(formatAttributionMarker(args.specLabel, summary));
      writeAttributionSidecar({ specFile: args.specFile, testTitle: args.testTitle, summary });
    } catch (error) {
      console.error(
        `[scene-attribution] failed to write sidecar for "${args.testTitle}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  return { install, finalize };
}
