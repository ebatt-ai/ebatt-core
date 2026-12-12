/**
 * EBATT-381 Sprint 2 (spec §4.3) — the scene-attribution instrument core: the pure,
 * browser-free half. A MEASUREMENT, not a fix. Ships NO consumer; Sprint 3's
 * `scene-attribution.fixture.ts` is its first caller, exactly as `paint-timeline.ts`
 * (EBATT-378 Sprint 1) stands to `paint-timeline-recorder.ts`.
 *
 * WHAT IT ANSWERS: when a 3D row misses its deadline, was the main thread blocked by
 * SCRIPT — a longtask carrying a container attribution — or by something the platform
 * refuses to name (GC, raster, shader compile, a GPU-process stall)? Chromium exposes no
 * discriminator beyond `attribution[0].containerType`, so this module reports a TWO-way
 * split and spec §5 Sprint 5 defers the four-way bucket to a local trace. Reporting two
 * honest buckets beats four invented ones.
 *
 * There is NO `@playwright/test` import of any kind — not even `import type`, strictly
 * stronger than `deadline-probe.ts:40` — so vitest drives this module directly. Its only
 * non-`node:` import is `./runtime-diagnostics`, whose own import block is
 * `node:crypto`/`node:fs`/`node:path`, so the transitive graph is Playwright-free too.
 *
 * PERTURBATION BUDGET (spec §7.1): the in-page half observes and never acts. It must not
 * call the WebGL context-lost event's default-suppressing method — doing so asks the
 * browser to restore the context and could change whether a row passes, which is the
 * defect class `09d5a5b7` was reverted for. An instrument that moves the thing it
 * measures produces no measurement. `console.log` of `ATTRIBUTION_MARKER` is likewise
 * fine here for the reason `paint-timeline.ts:18-24` records: this is Playwright
 * infrastructure under `e2e/`, never bundled into a Worker, and that line IS the artifact.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

// EBATT-354's directory and basename digest are IMPORTED, never re-derived — two writers
// deriving them separately drift silently and a sidecar lands outside the uploaded
// artifact directory (`paint-timeline.ts:36-40`).
import { DIAGNOSTICS_DIR, sanitizeReportFilename } from "./runtime-diagnostics";

/** Grep anchor for the per-test attribution line in a CI job log. */
export const ATTRIBUTION_MARKER = "[SCENE_ATTRIBUTION]";

/** Window key the in-page recorder installs itself under. */
export const ATTRIBUTION_WINDOW_KEY = "__EBATT_SCENE_ATTRIBUTION__";

/** Bound on each in-page array. Matches `LAG_SAMPLE_CAP`, not `PAINT_TIMELINE_CAP`
 *  (20 000): longtasks arrive at a far lower rate than rAF callbacks. Spec §7.1 fixes
 *  this value. An unbounded array inside a 30 s wait is a real leak. */
export const ATTRIBUTION_CAP = 5000;

/** Suffix distinguishing this sidecar from `.deadlines.json` / `.paint-windows.json`. */
export const ATTRIBUTION_SIDECAR_SUFFIX = ".attribution.json";

/** The sentinel the in-page script writes when an entry carries no container attribution. */
const UNATTRIBUTED = "unattributed";

/** One `longtask` PerformanceObserver entry, reduced to what survives JSON. */
export interface LongTaskSample {
  startMs: number;
  durationMs: number;
  /** `PerformanceLongTaskTiming.attribution[0].containerType` when present
   *  ("window" | "iframe" | "embed" | "object"), else `UNATTRIBUTED`. */
  containerType: string;
}

/** A `webglcontextlost` or `webglcontextrestored` event on the scene canvas. */
export interface GlContextEvent {
  atMs: number;
  kind: "lost" | "restored";
}

export interface AttributionSummary {
  /** Total longtask time observed, ms. Equals `scriptAttributedMs + unattributedMs`. */
  blockedMs: number;
  /** Of `blockedMs`, the part carrying a container attribution. */
  scriptAttributedMs: number;
  /** `blockedMs - scriptAttributedMs`. INTENDED to carry GC, raster and GPU waits.
   *  MEASURED (EBATT-381 §3.2, twice): it reads 0 in every CI spec, because
   *  Chromium populates `containerType` for essentially every top-level-window
   *  long task, so the partition below sends nearly everything to
   *  `scriptAttributedMs`. Zero here is a statement about the API, NOT about the
   *  workload. EBATT-383 obtains the real split from a CDP trace instead. */
  unattributedMs: number;
  longTasks: number;
  truncated: boolean;
  glContextEvents: readonly GlContextEvent[];
}

export interface AttributionSidecar {
  specFile: string;
  /** BYTE-VERBATIM test title — never normalized (runtime-diagnostics.ts:114-124). */
  testTitle: string;
  summary: AttributionSummary;
}

/** No marker field may ever read `NaN` or `Infinity` (deadline-probe.ts:119-121). */
function safeRound(value: number): number {
  return Number.isFinite(value) ? Math.round(value) : 0;
}

/**
 * The in-page recorder, as a source string for `page.addInitScript`. Installs
 * `{ longTasks, gl, truncated, origin }` at `window[key]` — what Sprint 3's teardown
 * reader destructures.
 *
 * Four load-bearing properties, each with a named precedent. (1) IDEMPOTENT install:
 * `addInitScript` re-runs on every navigation, and two observers in ONE window
 * double-count every longtask (`paint-timeline.ts:113`). (2) `key`/`cap` come from the
 * ARGUMENTS via `JSON.stringify`/`Number`, never from the module constants and never by
 * raw interpolation (`paint-timeline.ts:100-102`). (3) The `typeof window` guard leaves
 * the script inert rather than throwing where `window` is absent — Node under vitest, and
 * any page that would otherwise take an exception inside `addInitScript`
 * (`paint-timeline.ts:112`). (4) The observer construction is wrapped so a runner without
 * `longtask` support reports ZERO rather than throwing; the `catch` is commented, not
 * bare, per `.claude/rules/quality-gates.md`.
 *
 * Timestamps are `performance.now()` deltas from a per-page `origin`, NOT `Date.now()`:
 * unlike `paint-timeline.ts`, nothing here is compared against a Node-side bound, so the
 * page-relative domain is the correct one and needs no calibration round-trip.
 *
 * The GL listeners record and return. They deliberately carry NO call that suppresses the
 * event's default — see the perturbation budget above. The reason is documented HERE and
 * not inside the emitted string, because the emitted string is asserted against by name.
 *
 * `e.attribution[0].containerType` is not modelled on `PerformanceEntry` by the TS DOM
 * lib; this is a string, so no typecheck issue arises and no shim is warranted.
 */
export function buildSceneAttributionScript(key: string, cap: number): string {
  return `(() => {
  var KEY = ${JSON.stringify(key)};
  var CAP = ${Number(cap)};
  if (typeof window === "undefined") return;
  if (window[KEY]) return;
  var state = { longTasks: [], gl: [], truncated: false, origin: performance.now() };
  window[KEY] = state;
  var push = function (arr, value) {
    if (arr.length >= CAP) { state.truncated = true; return; }
    arr.push(value);
  };
  try {
    new PerformanceObserver(function (list) {
      var entries = list.getEntries();
      for (var i = 0; i < entries.length; i += 1) {
        var e = entries[i];
        var a = e.attribution && e.attribution[0];
        push(state.longTasks, {
          startMs: Math.round(e.startTime - state.origin),
          durationMs: Math.round(e.duration),
          containerType: (a && a.containerType) || ${JSON.stringify(UNATTRIBUTED)},
        });
      }
    }).observe({ type: "longtask", buffered: true });
  } catch { /* no longtask support: report zero, never throw */ }
  var onGl = function (kind) {
    return function () {
      push(state.gl, { atMs: Math.round(performance.now() - state.origin), kind: kind });
    };
  };
  document.addEventListener("webglcontextlost", onGl("lost"), true);
  document.addEventListener("webglcontextrestored", onGl("restored"), true);
})();`;
}

/**
 * Pure and total: never throws, never returns `NaN`/`Infinity`, zero-safe on empty input.
 *
 * Entries whose `durationMs` is non-finite or negative are DROPPED — excluded from
 * `blockedMs`, from `scriptAttributedMs` and from the `longTasks` count alike, because a
 * dropped entry is not a counted entry.
 *
 * The two buckets are filled in ONE pass by partitioning each surviving entry into exactly
 * one of them, so `blockedMs` is their sum BY CONSTRUCTION. That is why `unattributedMs`
 * cannot go negative — a `Math.max(0, …)` clamp on a subtraction would hide that bug
 * rather than prevent it. Any non-empty `containerType` other than the `UNATTRIBUTED`
 * sentinel counts as script-attributed: an unrecognised container is still a container,
 * and treating it as one keeps the partition total.
 */
export function summarizeAttribution(
  longTasks: readonly LongTaskSample[],
  glContextEvents: readonly GlContextEvent[],
  truncated: boolean,
): AttributionSummary {
  let scriptAttributedMs = 0;
  let unattributedMs = 0;
  let counted = 0;
  for (const sample of longTasks) {
    // `Number(...)` rather than a bare read: a malformed entry off the wire coerces to
    // NaN and is dropped by the same guard, so the function stays total.
    const duration = Number(sample?.durationMs);
    if (!Number.isFinite(duration) || duration < 0) continue;
    counted += 1;
    const container = sample.containerType;
    if (typeof container === "string" && container !== "" && container !== UNATTRIBUTED) {
      scriptAttributedMs += duration;
    } else {
      unattributedMs += duration;
    }
  }
  return {
    blockedMs: safeRound(scriptAttributedMs + unattributedMs),
    scriptAttributedMs: safeRound(scriptAttributedMs),
    unattributedMs: safeRound(unattributedMs),
    longTasks: counted,
    truncated,
    glContextEvents: [...glContextEvents],
  };
}

/**
 * Pure: one machine-readable log line with a pinned key set. The byte format is
 * load-bearing — Sprint 5 parses these lines out of the job log, so field order and
 * spacing may not drift. `glEvents` is a COUNT, not the array: a marker line carrying a
 * variable-length list is not reliably greppable, and §8.A A6 reads the full
 * `glContextEvents` list from the sidecar instead. No trailing whitespace.
 */
export function formatAttributionMarker(
  spec: string,
  summary: AttributionSummary,
): string {
  return (
    `${ATTRIBUTION_MARKER} spec=${spec} ` +
    `blockedMs=${safeRound(summary.blockedMs)} ` +
    `scriptAttributedMs=${safeRound(summary.scriptAttributedMs)} ` +
    `unattributedMs=${safeRound(summary.unattributedMs)} ` +
    `longTasks=${safeRound(summary.longTasks)} ` +
    `truncated=${summary.truncated} ` +
    `glEvents=${summary.glContextEvents.length}`
  );
}

/**
 * Flush one sidecar to `<DIAGNOSTICS_DIR>/<sanitized-title>.attribution.json`. Mirrors
 * `writePaintSidecar` (paint-timeline.ts:190-200) and its three load-bearing properties:
 * (1) the directory is created when absent, since a sidecar can be written before
 * Playwright's JSON reporter creates it; (2) the write is UNCONDITIONAL, including an
 * all-zero summary, because an ABSENT file is ambiguous between "armed, observed nothing"
 * and "never armed" while an empty one is evidence; (3) `testTitle` stays BYTE-VERBATIM in
 * the JSON body — sanitization applies to the filename ONLY, so `[§8.A #3]` does not
 * normalize (runtime-diagnostics.ts:114-124).
 */
export function writeAttributionSidecar(sidecar: AttributionSidecar): void {
  const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
  const target = join(
    dir,
    `${sanitizeReportFilename(sidecar.testTitle)}${ATTRIBUTION_SIDECAR_SUFFIX}`,
  );
  writeFileSync(target, JSON.stringify(sidecar, null, 2), "utf-8");
}
