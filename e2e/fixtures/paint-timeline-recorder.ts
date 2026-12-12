/**
 * EBATT-378 Sprint 3 (spec §4.2, plan §4 Phase 1) — the paint-window recorder
 * core: everything the fixture DOES, with none of the Playwright wiring.
 *
 * Why this file exists at all, rather than the behaviour living directly in
 * `paint-timeline.fixture.ts`: spec §5 Sprint 3 case 2 requires `mark()`'s
 * zero-round-trip property to be pinned by a vitest assertion on a stubbed page,
 * not by inspection. A `*.fixture.ts` value-imports `@playwright/test`
 * (transitively, through `runtime-diagnostics.fixture`) and so can never be
 * imported by a vitest test — `vitest.config.ts` declares no `include`, so its
 * default pattern collects every `*.test.ts` in the repo, and
 * `src/__tests__/e2e/ieee485-add-load-fill-guard.test.ts:195-215` fails the build
 * when a vitest-reachable fixture takes a value import. EBATT-375 hit the same
 * wall and answered it with a two-module split (`deadline-probe.ts` pure +
 * `deadline-probe.fixture.ts` thin); this is that split, applied again.
 *
 * The recorder does NOT go into Sprint 1's `paint-timeline.ts`, whose header
 * (`:14-16`) claims — correctly and load-bearingly — that it carries no
 * `@playwright/test` import of ANY kind, not even a type-only one. This file is
 * the type-only tier; that file stays at the zero tier.
 *
 * THE DEFINING CONSTRAINT, restated because a future edit will be tempted:
 * `mark()` performs ZERO page round-trips. A window is two Node-side
 * `Date.now()` reads. EBATT-375's `measureDeadline` brackets its window with two
 * `page.evaluate` calls costing ~1.2 s on a main thread that stalls ~800 ms at a
 * time — a ~9x dilation that FLIPPED ROW 6 GREEN and was reverted at `09d5a5b7`
 * (spec §2.1). Adding any `page.*` call inside `mark()` reintroduces that defect
 * and voids every number this instrument produces. Case S3-2 in
 * `src/__tests__/e2e/paint-timeline-recorder.test.ts` turns that edit red.
 *
 * `console.log` here is not a `.claude/rules/quality-gates.md` violation: the ban
 * targets PRODUCTION code, this is Playwright infrastructure under `e2e/` that is
 * never bundled into a Worker, and the `[PAINT_WINDOW]` line it emits IS the
 * artifact spec §8.A A9 reads (`paint-timeline.ts:18-24`, `deadline-probe.ts:16-19`).
 *
 * NO module-level mutable state, unlike `deadline-probe.ts:24-29`: windows and
 * budgets live in each recorder instance's closure, so
 * `playwright.preview.config.ts`'s `workers: 1` is NOT load-bearing for this file.
 */
import type { Page } from "@playwright/test";

import {
  PAINT_TIMELINE_CAP,
  PAINT_TIMELINE_WINDOW_KEY,
  attributePaints,
  buildPaintTimelineScript,
  formatPaintMarker,
  writePaintSidecar,
  type PaintWindow,
} from "./paint-timeline";

/** What an opted-in spec receives as the `paint` fixture (spec §4.2). */
export interface PaintApi {
  /**
   * Wrap a deadline. `body` runs untouched; the window is recorded from Node's
   * clock only. Rejections propagate with their original identity — this
   * instrument must never turn a red row green.
   */
  mark<T>(label: string, budgetMs: number, body: () => Promise<T>): Promise<T>;
}

/** The spec-identifying fields `finalize` stamps into markers and the sidecar. */
export interface PaintFinalizeArgs {
  /**
   * Produced by `specLabelOf` in `deadline-probe.fixture.ts:43`. RECEIVED, never
   * imported or re-derived: that module is on the Playwright-tainted side of the
   * split, and a second copy of the `.runtime.spec.ts`-stripping regex would
   * drift from the one Sprint 6's grep convention depends on.
   */
  specLabel: string;
  /** Repo-relative, matching the `specFile` form the EBATT-347 registry joins on. */
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
}

export interface PaintRecorder {
  /** Handed to the test. */
  api: PaintApi;
  /** ONE `addInitScript`, at fixture setup, before any navigation. */
  install(): Promise<void>;
  /** THE ONLY page read, after every window has closed. Never throws. */
  finalize(args: PaintFinalizeArgs): Promise<void>;
}

/** Shape the in-page recorder installs at `window[PAINT_TIMELINE_WINDOW_KEY]`. */
interface PaintTimelineState {
  stamps: number[];
  truncated: boolean;
}

export function createPaintRecorder(page: Page): PaintRecorder {
  const windows: PaintWindow[] = [];
  const budgets = new Map<string, number>();

  const install = async (): Promise<void> => {
    // Once, at setup. `addInitScript` re-runs on every navigation with a fresh
    // `window`, and the script itself early-returns when already installed
    // (`paint-timeline.ts:113`), so a single registration covers every `goto`.
    await page.addInitScript(
      buildPaintTimelineScript(PAINT_TIMELINE_WINDOW_KEY, PAINT_TIMELINE_CAP),
    );
  };

  const mark = async <T>(
    label: string,
    budgetMs: number,
    body: () => Promise<T>,
  ): Promise<T> => {
    budgets.set(label, budgetMs);
    const startedAtMs = Date.now();
    try {
      return await body();
    } finally {
      // `finally`, not a success path: a throwing body still yields a window
      // (the failure's paint count is the interesting one) and its error
      // propagates untouched.
      windows.push({ label, startedAtMs, endedAtMs: Date.now() });
    }
  };

  const readTimeline = async (): Promise<PaintTimelineState> => {
    try {
      return await page.evaluate((key: string) => {
        const store = window as unknown as Record<
          string,
          { stamps: number[]; truncated: boolean } | undefined
        >;
        const state = store[key];
        return {
          stamps: state ? [...state.stamps] : [],
          truncated: state ? state.truncated : false,
        };
      }, PAINT_TIMELINE_WINDOW_KEY);
    } catch {
      // Page closed/crashed: an empty timeline, never an uncaptured failure
      // (the `deadline-probe.ts:227-230` contract). An empty timeline beside a
      // non-empty `records` array is itself evidence, and readable as such.
      return { stamps: [], truncated: false };
    }
  };

  const finalize = async (args: PaintFinalizeArgs): Promise<void> => {
    const { stamps, truncated } = await readTimeline();
    // A SECOND try, deliberately separate from the read's: a dead page must
    // still produce a sidecar (`paint-timeline.ts:180-189` — the write is
    // unconditional because an absent file is ambiguous), and a write failure
    // must still not throw out of teardown.
    try {
      const records = attributePaints(stamps, windows, budgets, truncated);
      for (const record of records) {
        console.log(formatPaintMarker(args.specLabel, record));
      }
      writePaintSidecar({
        specFile: args.specFile,
        testTitle: args.testTitle,
        timeline: stamps,
        records,
      });
    } catch (error) {
      console.error(
        `[paint-timeline] failed to write sidecar for "${args.testTitle}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  };

  return { api: { mark }, install, finalize };
}
