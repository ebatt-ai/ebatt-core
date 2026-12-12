/**
 * EBATT-378 Sprint 1 (spec §4.1) — the paint-window instrument core: the pure,
 * browser-free half. A MEASUREMENT, not a fix. Ships NO consumer; Sprint 3's
 * `paint-timeline.fixture.ts` is its first caller.
 *
 * THE DEFINING CONSTRAINT, and the whole reason this module exists: an instrument
 * for a 150 ms window may perform ZERO page round-trips inside the window.
 * EBATT-375's `measureDeadline` cannot read row 6's gap — its two bracketing
 * `page.evaluate` round-trips cost ~1.2 s on a main thread that stalls ~800 ms at a
 * time, a ~9x dilation that FLIPPED ROW 6 GREEN and was reverted at `09d5a5b7`
 * (spec §2.1). Here a window is two Node-side `Date.now()` reads that cost the page
 * nothing, the rAF timeline is read ONCE at teardown after every window closed, and
 * attribution happens offline. A `page.evaluate` inside a measured window reintroduces
 * that defect and voids every number produced. Relatedly there is NO `@playwright/test`
 * import of any kind — not even `import type`, strictly stronger than
 * `deadline-probe.ts:40` — so vitest drives this module directly.
 *
 * Two `.claude/rules/quality-gates.md` rules look violated and are not. (1) `console.log`:
 * the ban targets PRODUCTION code; `PAINT_MARKER` is grepped out of a CI job log and that
 * line IS the deliverable spec §8.A A9 reads (the call itself is Sprint 3's). This is
 * Playwright infrastructure under `e2e/`, never bundled into a Worker
 * (`deadline-probe.ts:16-19`). (2) Module-level mutable state: NONE here, unlike
 * `deadline-probe.ts:24-29` — windows accumulate in the fixture's closure, so
 * `playwright.preview.config.ts:43-46`'s `workers: 1` is NOT load-bearing for this file.
 *
 * PERTURBATION HAZARD, stated rather than hidden (spec §2.6): the recorder installs a
 * permanently scheduled rAF chain while the R3F scene runs a DEMAND frameloop
 * (`src/components/3d/canvas/World.tsx:100` sets `frameloop: "demand"`), so it may keep
 * the browser producing frames it would otherwise skip — inflating the count under study.
 * Not dismissed by argument: Rule N's null test (Sprint 4) is the decision procedure;
 * Sprint 1 only keeps the chain cheap — one `Date.now()` push, no DOM read, no layout.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// EBATT-354's directory and basename digest are IMPORTED, never re-derived — two
// writers deriving them separately drift silently (a sidecar outside the uploaded
// artifact directory, or a basename that collides where `sanitizeReportFilename`'s
// digest does not). §7.3 forbids MODIFYING that module (deadline-probe.ts:42-49).
import { DIAGNOSTICS_DIR, sanitizeReportFilename } from "./runtime-diagnostics";

/** Grep anchor for the per-window line in a CI job log (mirrors DEADLINE_MARKER). */
export const PAINT_MARKER = "[PAINT_WINDOW]";

/** Window key the in-page recorder installs itself under. */
export const PAINT_TIMELINE_WINDOW_KEY = "__EBATT_PAINT_TIMELINE__";

/** Bound on the in-page timestamp array (~5 min at 60 Hz); unbounded across a 120 s test
 *  is a real leak. `LAG_SAMPLE_CAP` = 5000 (deadline-probe.ts:57-59) is the precedent. */
export const PAINT_TIMELINE_CAP = 20_000;

/** Suffix distinguishing this sidecar from EBATT-375's `.deadlines.json`. */
export const PAINT_SIDECAR_SUFFIX = ".paint-windows.json";

/** One Node-side window. Both bounds are `Date.now()`; neither costs the page. */
export interface PaintWindow {
  label: string;
  startedAtMs: number;
  endedAtMs: number;
}

/** Attribution result for one window. */
export interface PaintWindowRecord extends PaintWindow {
  budgetMs: number;
  elapsedMs: number;
  /** rAF callbacks whose page-side timestamp falls in [startedAtMs, endedAtMs]. */
  paints: number;
  /** True when the timeline hit PAINT_TIMELINE_CAP before this window closed. */
  truncated: boolean;
}

export interface PaintSidecar {
  /** Repo-relative, matching the `specFile` form the EBATT-347 registry joins on. */
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
  /** Raw page-side rAF timestamps, ms, `Date.now()` domain. */
  timeline: number[];
  records: PaintWindowRecord[];
}

/** No marker field may ever read `NaN` or `Infinity` (deadline-probe.ts:119-121). */
function safeRound(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * The in-page recorder, as a source string for `page.addInitScript`. Installs
 * `{ stamps: number[], truncated: boolean }` at `window[key]` — exactly what Sprint
 * 3's teardown reader destructures (spec §4.2).
 *
 * `Date.now()`, NOT `performance.now()`, deliberately: Node and the page share one wall
 * clock on a CI runner, so a Node-side window bound is comparable with NO calibration
 * round-trip, while `performance.now()` is page-origin-relative and would need one —
 * the single operation this instrument may not perform.
 *
 * Four load-bearing properties. (1) IDEMPOTENT install: a second install would start a
 * second self-perpetuating rAF chain and double-count every paint — `addInitScript` gets
 * a fresh `window` per navigation, so re-installing after a `goto` is expected, but two
 * chains in ONE window is the corruption. (2) `key`/`cap` come from the ARGUMENTS via
 * `JSON.stringify`/`Number`, never from the module constants and never by raw
 * interpolation. (3) At the cap the chain KEEPS rescheduling and only recording stops,
 * so post-cap behaviour matches pre-cap; `truncated` is one-way. (4) The `typeof
 * requestAnimationFrame` guard leaves the script inert rather than throwing where rAF is
 * absent — Node under vitest, and any page that would otherwise take an exception
 * inside `addInitScript`.
 */
export function buildPaintTimelineScript(key: string, cap: number): string {
  return `(() => {
  var KEY = ${JSON.stringify(key)};
  var CAP = ${Number(cap)};
  if (typeof window === "undefined") return;
  if (window[KEY]) return;
  if (typeof requestAnimationFrame !== "function") {
    window[KEY] = { stamps: [], truncated: false };
    return;
  }
  var state = { stamps: [], truncated: false };
  window[KEY] = state;
  var tick = function () {
    if (state.stamps.length < CAP) state.stamps.push(Date.now());
    else state.truncated = true;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;
}

/**
 * Pure. Count timestamps in `[w.startedAtMs, w.endedAtMs]` for each window. `.filter()`
 * returns a NEW array so `.sort()` never mutates the caller's `timeline`, and
 * `Number.isFinite` drops `NaN`/`±Infinity` before they can reach a count. */
export function attributePaints(
  timeline: readonly number[],
  windows: readonly PaintWindow[],
  budgets: ReadonlyMap<string, number>,
  truncated: boolean,
): PaintWindowRecord[] {
  const clean = timeline.filter((t) => Number.isFinite(t)).sort((a, b) => a - b);
  return windows.map((w) => {
    // Inclusive on both bounds: a paint landing exactly on a boundary belongs
    // to the window. Over-counting by at most one is the conservative direction
    // for Rule G — it can only make G2 (the C1-shaped result) HARDER to reach,
    // never easier. Do not "fix" this to half-open.
    let paints = 0;
    for (const t of clean) {
      if (t >= w.startedAtMs && t <= w.endedAtMs) paints += 1;
      else if (t > w.endedAtMs) break;
    }
    return {
      ...w,
      budgetMs: budgets.get(w.label) ?? 0,
      elapsedMs: Math.max(0, w.endedAtMs - w.startedAtMs),
      paints,
      truncated,
    };
  });
}

/**
 * Pure: one machine-readable log line. The byte format is load-bearing — Sprint 2 pins it
 * and Sprint 6 parses these lines out of the job log. `startedAtMs`/`endedAtMs` are carried
 * deliberately: spec §8.A A9 requires the Node-side click₁→click₂ wall time to be readable
 * FROM THE LOG LINES, which is a delta between consecutive windows' bounds. */
export function formatPaintMarker(
  spec: string,
  record: PaintWindowRecord,
): string {
  return (
    `${PAINT_MARKER} spec=${spec} label=${record.label} ` +
    `budgetMs=${safeRound(record.budgetMs)} ` +
    `elapsedMs=${safeRound(record.elapsedMs)} ` +
    `paints=${record.paints} ` +
    `truncated=${record.truncated} ` +
    `startedAtMs=${safeRound(record.startedAtMs)} ` +
    `endedAtMs=${safeRound(record.endedAtMs)}`
  );
}

/**
 * Flush one sidecar to `<DIAGNOSTICS_DIR>/<sanitized-title>.paint-windows.json`.
 * Mirrors `writeDeadlineSidecar` (deadline-probe.ts:314-324). Three load-bearing
 * properties, each with named precedent: (1) the directory is created when absent
 * (`writeDiagnostics:166-170`) — a sidecar can be written before Playwright's JSON
 * reporter creates it; (2) the write is UNCONDITIONAL, including `records: []`, since
 * an empty array is evidence ("opted in, never reached a window") while an ABSENT file
 * is ambiguous between that and "never opted in" (deadline-probe.ts:305-308); (3)
 * `testTitle` stays BYTE-VERBATIM in the JSON body — sanitization applies to the filename
 * ONLY, so `[§8.A #3]` does not normalize (runtime-diagnostics.ts:114-124). */
export function writePaintSidecar(sidecar: PaintSidecar): void {
  const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const target = join(
    dir,
    `${sanitizeReportFilename(sidecar.testTitle)}${PAINT_SIDECAR_SUFFIX}`,
  );
  writeFileSync(target, JSON.stringify(sidecar, null, 2), "utf-8");
}
