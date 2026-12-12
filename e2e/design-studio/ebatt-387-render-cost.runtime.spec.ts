/**
 * EBATT-387 (P30) R4c Sprint 3 — the render-cost RESPONSE-CURVE probe.
 *
 * A MEASUREMENT, NOT A FIX. It answers one question: how do the D4 bounded
 * grab-retry window (registry row 4, `drag-edit.runtime.spec.ts`) and the D3
 * bounded click-pair window (registry row 6, `measure-tool.runtime.spec.ts`)
 * respond to each render-cost tier? It selects no arm, changes no default and
 * asserts nothing. Sprint 4 reads the artifact this writes and applies the
 * decision rule quoted verbatim in `DECISION_RULE` below.
 *
 * IT REPORTS AND NEVER GATES — and it goes further than the EBATT-383
 * stall-bucket probe it is modelled on: this file contains ZERO assertions.
 * Rows 4 and 6 fail at exactly the windows replicated here, so any assertion
 * would paint this file red on precisely the runs it exists to measure, and a
 * novel red spec file is a FAILURE of this item. Every failure path RECORDS.
 *
 * OFF-REGISTRY BY CONSTRUCTION. This path is deliberately absent from
 * `scripts/rebaseline-runtime-registry.ts` (26 rows) and from
 * `scripts/green-board-skip-budget.ts` (19 entries), following the EBATT-378
 * and EBATT-383 probe precedent. Admitting it to either would make the
 * classifier join succeed and change the 26-row summary the spec requires
 * unchanged. `src/__tests__/e2e/ebatt-387-render-cost-guard.test.ts` pins that
 * statically, so a later edit goes red in a vitest run in seconds.
 *
 * WINDOW GEOMETRY IS COPIED LOCALLY, NEVER IMPORTED. `drag-edit.runtime.spec.ts`
 * and `measure-tool.runtime.spec.ts` are on the spec's "never modified" list,
 * and importing a Playwright spec file is not a thing the runner supports. D4's
 * five offsets and their order, both `steps: 5` moves, both pixel readbacks and
 * the 3 000 ms chip budget are verbatim from `drag-edit.runtime.spec.ts:188-230`;
 * D3's three click pairs in order, both clicks of each, the 150 ms pending-point
 * gap and the 3 000 ms clear-button budget are verbatim from
 * `measure-tool.runtime.spec.ts:216-279`. Recalibrating any of them would
 * measure a different window and label it row 4's or row 6's.
 *
 * THE DONORS' DRIFT/PAINT RECORDERS ARE NOT COPIED, for the reason the
 * stall-bucket probe records: they are extra instruments whose cost is outside
 * this item's perturbation budget, and the 150 ms D3 gap in particular is
 * DILATED ~9x by an in-page call inside it (the `09d5a5b7` defect). The gap here
 * is a bare `page.waitForTimeout(150)` and NOTHING may be inserted between the
 * two clicks of a pair.
 *
 * ------------------------------------------------------------------------
 * BUILDER DEVIATION FROM THE SPRINT 3 PLAN §5.1 — STATED UP FRONT, NOT BURIED.
 *
 * The plan's Phase A says: load the page, `awaitProbeDone`, read
 * `__EBATT_FPS_PROBE__.result` for `drawCalls`/`triangles`, "seconds each".
 * That premise is arithmetically false on the CI runner and I did not implement
 * it:
 *
 *   - `FpsProbe.tsx` publishes `result` (and therefore `drawCalls`/`triangles`)
 *     ONLY at the 600-frame terminal condition (`fps-probe.ts:24`, 120 warm-up +
 *     480 sampled).
 *   - Measured throughput for this scene on `github-actions/ubuntu-latest` is
 *     2.750 fps (496/600 frames in 180 353 ms, run 30567293129 — recorded in
 *     `docs/test-plans/EBATT-372-fps-throughput-measurement.md`). 600 frames is
 *     therefore ~218 s PER TIER, ~15 min for four tiers.
 *   - That is why `fps-baseline.runtime.spec.ts:88-96` gates itself behind
 *     `E2E_FPS_PROBE_CAPABLE`, which CI does not set: a full probe run
 *     overruns its 180 s bound on this runner.
 *
 * Following §5.1 literally inside the plan's own 240 s Phase A budget would
 * have produced `unavailable` for every tier, and per plan §6 F4 an unavailable
 * fingerprint voids A12 for every pair involving it — i.e. a guaranteed void
 * curve. So Phase A here reads the fingerprint a cheaper way, in ~25 s per tier:
 *
 *   1. `?fpsProbe=1` still arms the probe and `start()` still self-drives the
 *      demand frameloop (`World.tsx` sets `frameloop: "demand"`, so without it
 *      the scene renders no frames at all to count).
 *   2. `framesRendered` IS published EVERY tick (`fps-probe.ts:46-50`,
 *      `FpsProbe.tsx`), so frame COUNT and FPS need no terminal condition.
 *   3. Draw calls and triangles come from `GL_COUNTER_SCRIPT` below — an
 *      `addInitScript` wrapper around the WebGL draw entry points that
 *      accumulates exactly what `three`'s own `WebGLInfo.update()` accumulates.
 *      Per-frame figures are `(delta counter) / (delta framesRendered)` across
 *      one bounded window.
 *
 * CONSEQUENCE THE READER MUST NOT MISS: these `drawCalls`/`triangles` are
 * measured by an INDEPENDENT counter on a scene generated with the DONOR
 * prologue (no explicit Battery Count fill), whereas `fps-baseline.json` holds
 * `gl.info.render` figures for the 8-battery reference scene. The two are
 * comparable ACROSS TIERS within this artifact — which is all A12 and the
 * decision rule need — and are NOT directly comparable to `fps-baseline.json`.
 * Sprint 4 must not use them to pre-compute registry row 5's new baseline.
 * ------------------------------------------------------------------------
 *
 * `console.log` here is NOT a `.claude/rules/quality-gates.md` violation, for
 * the reason `scene-attribution-recorder.ts:16-20` records: the ban targets
 * PRODUCTION code, this is Playwright infrastructure under `e2e/` never bundled
 * into a Worker, and the emitted line IS half the artifact this sprint exists
 * to produce.
 *
 * Self-skips unless the Workers-runtime config ran it — a `next dev` run cannot
 * populate `__cloudflare-context__` and proves nothing.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

import { test, type BrowserContext, type Page, type Response } from "@playwright/test";

/* Relative (not "@/") imports: no existing e2e spec relies on the tsconfig path
   alias, so we avoid depending on Playwright honoring it
   (drag-edit.runtime.spec.ts:44-47). */
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
import {
  RENDER_COST_TIER_QUERY_PARAM,
  resolveRenderCostSettings,
  type RenderCostTier,
} from "../../src/lib/3d/render-cost-tier";
import { FPS_PROBE_QUERY_PARAM, FPS_PROBE_WINDOW_KEY } from "../../src/lib/3d/fps-probe";
// The PURE module, not the fixture: it takes an explicit page, which is what
// lets each tier's own page be summarized without a second `.attribution.json`
// being written under the same test title.
import {
  ATTRIBUTION_CAP,
  ATTRIBUTION_WINDOW_KEY,
  buildSceneAttributionScript,
  summarizeAttribution,
  type GlContextEvent,
  type LongTaskSample,
} from "../fixtures/scene-attribution";
// Imported, never hardcoded — the CI artifact step uploads exactly this path.
import { DIAGNOSTICS_DIR } from "../fixtures/runtime-diagnostics";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";

/** Byte-identical across all three tests, from ONE literal, so the skip reasons
 *  cannot drift apart under a later edit to just one of them. */
const RUNTIME_ONLY_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Grep anchor for the per-tier line in a CI job log — the artifact's survival
 *  path when the upload is missed. */
const MARKER = "[RENDER_COST_TIER]";

/** Every tier the union carries. Phase A fingerprints ALL of them. */
const ALL_TIERS: readonly RenderCostTier[] = [
  "full",
  "no-contact-shadows",
  "no-shadows",
  "minimal",
];

/**
 * The MEASURED ladder for Phase B — three arms, not four.
 *
 * `<Shadows>` mounts only at `Stage.tsx:199` (the single-cabinet FIXTURE
 * branch); `/design-studio` renders the spatial branch at `Stage.tsx:150`, so
 * `contactShadowResolution` has NO consumer on the measured surface and
 * "no-contact-shadows" is behaviourally identical to "full" there. Under the
 * decision rule below the earliest eligible tier wins, so two tiers that are
 * eligible-or-ineligible together can only ever resolve to the earlier one:
 * dropping "no-contact-shadows" from the HEAVY replay cannot change the
 * selected arm. The identity is still MEASURED — Phase A fingerprints all four
 * — so the prediction stays falsifiable.
 */
const LADDER: readonly RenderCostTier[] = ["full", "no-shadows", "minimal"];

/** The one pair whose byte-identical fingerprint is pre-declared as EXPLAINED,
 *  not as an A12 void. Declared here, before any number exists; not available
 *  to a later agent to widen. */
const A12_EXCEPTED_PAIR: readonly [RenderCostTier, RenderCostTier] = [
  "full",
  "no-contact-shadows",
];

/** Carried forward VERBATIM from the spec. Sprint 4 applies this and nothing
 *  else; it is embedded in every sidecar so the artifact is self-describing. */
const DECISION_RULE =
  "A tier is ELIGIBLE only if BOTH the D4 window and the D3 window report " +
  'outcome: "succeeded" under it. Among eligible tiers, the selected arm is ' +
  "the one with the smallest visual cost — the order is full < " +
  "no-contact-shadows < no-shadows < minimal, and the EARLIEST eligible tier " +
  "in that order wins. If no tier is eligible, no arm is selected. The rule " +
  "must be applied verbatim; a tier that greens one window and not the other " +
  'is NOT eligible. A tier recorded "not-run" (wall-clock budget) is NOT ' +
  "eligible and must never be read as \"exhausted\".";

/** Sprint-4 ghost verdict colors (CabinetDragControls.tsx DRAG_VALID_COLOR /
 *  DRAG_INVALID_COLOR) — inlined: importing the component would pull R3F in.
 *  Copied verbatim from drag-edit.runtime.spec.ts:56-61. */
const GHOST_GREEN = { r: 0x16, g: 0xa3, b: 0x4a }; // #16a34a
const GHOST_RED = { r: 0xdc, g: 0x26, b: 0x26 }; // #dc2626
/** Generous per-channel distance — tolerant of opacity blend + lighting. */
const CHANNEL_TOLERANCE = 90;

/** D3: floor-apron click pairs as (x,y) canvas-box fractions. Copied verbatim
 *  from measure-tool.runtime.spec.ts:70-74 — the pairs, their order and both
 *  clicks of each are the workload under study. */
const CLICK_PAIRS: ReadonlyArray<
  readonly [readonly [number, number], readonly [number, number]]
> = [
  [[0.4, 0.72], [0.6, 0.72]],
  [[0.42, 0.66], [0.58, 0.78]],
  [[0.35, 0.75], [0.65, 0.75]],
];

/** In-page key the draw counter publishes under. */
const GL_COUNTER_KEY = "__EBATT_387_GL_COUNT__";

/**
 * The independent draw counter. Wraps the WebGL draw entry points and
 * accumulates exactly what `three`'s `WebGLInfo.update()` accumulates —
 * one `calls` per draw, and triangles derived from the primitive mode
 * (TRIANGLES → count/3, STRIP/FAN → count-2), multiplied by the instance count
 * for the instanced forms.
 *
 * Installed with `addInitScript` BEFORE any navigation, because the wrappers
 * must be in place before the renderer acquires its context. Never throws: a
 * browser missing any entry point simply leaves it unwrapped, and the
 * `installed` flag tells the reader which prototypes were patched.
 */
const GL_COUNTER_SCRIPT = `
(() => {
  const state = { draws: 0, triangles: 0, installed: [], errors: [] };
  Object.defineProperty(window, ${JSON.stringify(GL_COUNTER_KEY)}, {
    value: state, writable: false, configurable: true, enumerable: false,
  });
  const trianglesFor = (ctx, mode, count) => {
    if (mode === ctx.TRIANGLES) return count / 3;
    if (mode === ctx.TRIANGLE_STRIP || mode === ctx.TRIANGLE_FAN) {
      return Math.max(0, count - 2);
    }
    return 0;
  };
  const protos = [];
  if (typeof WebGLRenderingContext !== "undefined") {
    protos.push(["webgl1", WebGLRenderingContext.prototype]);
  }
  if (typeof WebGL2RenderingContext !== "undefined") {
    protos.push(["webgl2", WebGL2RenderingContext.prototype]);
  }
  for (const [label, proto] of protos) {
    try {
      const de = proto.drawElements;
      if (de) {
        proto.drawElements = function (mode, count, type, offset) {
          state.draws += 1;
          state.triangles += trianglesFor(this, mode, count);
          return de.call(this, mode, count, type, offset);
        };
      }
      const da = proto.drawArrays;
      if (da) {
        proto.drawArrays = function (mode, first, count) {
          state.draws += 1;
          state.triangles += trianglesFor(this, mode, count);
          return da.call(this, mode, first, count);
        };
      }
      const dei = proto.drawElementsInstanced;
      if (dei) {
        proto.drawElementsInstanced = function (mode, count, type, offset, primcount) {
          state.draws += 1;
          state.triangles += trianglesFor(this, mode, count) * primcount;
          return dei.call(this, mode, count, type, offset, primcount);
        };
      }
      const dai = proto.drawArraysInstanced;
      if (dai) {
        proto.drawArraysInstanced = function (mode, first, count, primcount) {
          state.draws += 1;
          state.triangles += trianglesFor(this, mode, count) * primcount;
          return dai.call(this, mode, first, count, primcount);
        };
      }
      const dre = proto.drawRangeElements;
      if (dre) {
        proto.drawRangeElements = function (mode, start, end, count, type, offset) {
          state.draws += 1;
          state.triangles += trianglesFor(this, mode, count);
          return dre.call(this, mode, start, end, count, type, offset);
        };
      }
      state.installed.push(label);
    } catch (err) {
      state.errors.push(label + ": " + String(err && err.message ? err.message : err));
    }
  }
})();
`;

/** An unknown thrown value reduced to one printable line. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

// ---------------------------------------------------------------------------
// Recorded shapes. Everything is nullable, because "we could not read it" and
// "we read a zero" are different facts and must stay distinguishable.
// ---------------------------------------------------------------------------

type FingerprintStatus = "measured" | "unavailable" | "not-run";

interface Fingerprint {
  tier: RenderCostTier;
  status: FingerprintStatus;
  /** Why, in one line, whenever status is not "measured". */
  detail: string;
  /** Frames the probe rendered inside the sampling window. */
  frames: number | null;
  /** Per-frame draw calls / triangles — the A12 comparands. */
  drawCalls: number | null;
  triangles: number | null;
  /** Raw window totals the per-frame figures were divided out of, so a reader
   *  can re-derive them rather than trust them. */
  drawCallsTotal: number | null;
  trianglesTotal: number | null;
  fps: number | null;
  frameTimeMeanMs: number | null;
  windowMs: number | null;
  renderer: string;
  glCounterInstalled: readonly string[];
  optimizeStatus: number | "none";
  canvasVisible: boolean;
}

type WindowOutcome = "succeeded" | "exhausted" | "not-run";

/** One D4 grab attempt, recorded (EBATT-388). Every field here was ALREADY
 *  computed by the existing loop and then thrown away; this shape only stops
 *  the discarding. No page call was added to populate it. */
interface GrabAttemptRecord {
  /** 1-based, matches the `offsets` array index + 1. */
  index: number;
  /** The pre-declared horizontal offset fraction for this attempt. */
  offsetFrac: number;
  /** Ghost-green pixel count taken mid-drag. >0 proves the pointer-down HIT a
   *  unit mesh: the clearance ghost only renders for a grabbed cabinet.
   *  -1 = canvas/context unavailable (the readback helper's own sentinel), or
   *  the attempt aborted before the count was taken. */
  midGreen: number;
  /** Ghost-red pixel count taken at the wall-ward target. Same semantics. */
  wallRed: number;
  /** Wall-clock ms spent inside each pixel readback. Candidate 4's
   *  discriminator: these are GPU readbacks, not app work. */
  midGreenReadMs: number;
  wallRedReadMs: number;
  /** Node-side epoch ms (`Date.now()`), emitted raw so the conversion below can
   *  be re-derived rather than trusted. */
  startedAtWallMs: number;
  endedAtWallMs: number;
  /** Window-relative ms in the SAME origin the attribution script uses, derived
   *  from the wall values via `WindowResult.clockAnchor`. `null` — never 0 —
   *  when that anchor could not be read: a fabricated origin would yield
   *  confidently wrong clustering evidence, which is worse than none. */
  startedAtMs: number | null;
  endedAtMs: number | null;
  /** "committed" = chip appeared; "no-commit" = the 3 s budget elapsed;
   *  "aborted" = the page died mid-gesture (existing catch path). */
  outcome: "committed" | "no-commit" | "aborted";
}

interface WindowResult {
  tier: RenderCostTier;
  outcome: WindowOutcome;
  /** Offsets (D4) or click pairs (D3) actually consumed. */
  attemptsConsumed: number;
  wallClockMs: number;
  /** From the scene-attribution script. `null` when it could not be read —
   *  supporting evidence only; the decision rule needs `outcome` alone. */
  blockedMs: number | null;
  longTasks: number | null;
  optimizeStatus: number | "none";
  canvasVisible: boolean;
  detail: string;
  /** EBATT-388. D4 only; `null` for D3 (which has no grab attempts) and on any
   *  capture failure. */
  attemptRecords: GrabAttemptRecord[] | null;
  /** EBATT-388. Raw long-task samples, already collected by the attribution
   *  script and until now summarised-then-discarded. Bounded by the existing
   *  collector's ATTRIBUTION_CAP (5000), so no new unbounded growth. */
  longTaskSamples: Array<{ startMs: number; durationMs: number }> | null;
  /** EBATT-388. The Node-epoch <-> page-relative calibration pair used to derive
   *  every record's `startedAtMs`/`endedAtMs`, emitted so a reader can redo the
   *  arithmetic. `null` when the attribution store or its origin was unreadable,
   *  in which case the derived fields are `null` too. */
  clockAnchor: { readAtWallMs: number; pageNowMs: number } | null;
}

/** The pre-declaration every sidecar embeds, so the artifact is self-describing
 *  to whoever parses it at the gate. */
function preDeclaration(): Record<string, unknown> {
  return {
    spec: "EBATT-387 (P30) R4c Sprint 3",
    measuredLadder: LADDER,
    excludedFromLadder: {
      tier: "no-contact-shadows",
      reason:
        "<Shadows> mounts only in Stage.tsx:199's fixture branch; /design-studio " +
        "renders the spatial branch (Stage.tsx:150), so contactShadowResolution has " +
        "no consumer there and this tier is behaviourally identical to \"full\" on " +
        "the measured surface. Under the decision rule the earliest eligible tier " +
        "wins, so dropping it cannot change the selected arm. Phase A still " +
        "fingerprints it, so the identity is measured rather than asserted.",
    },
    a12ExceptedPair: A12_EXCEPTED_PAIR,
    a12Rule:
      "Any pair of tiers with byte-identical drawCalls AND triangles voids the " +
      "curve and the sprint reports blocked naming the pair — EXCEPT the " +
      "pre-declared pair above, whose identity is explained. A void curve must " +
      "not be read as \"no tier is eligible\".",
    decisionRule: DECISION_RULE,
    tierSettings: Object.fromEntries(
      ALL_TIERS.map((tier) => [tier, resolveRenderCostSettings(tier)]),
    ),
    sceneContract:
      "seed-design-studio-e2e FIXTURE project; donor prologue (goto, Design tab, " +
      "Generate Layout) with NO explicit Battery Count fill. drawCalls/triangles " +
      "are from this file's own WebGL draw counter, NOT gl.info.render, and are " +
      "comparable across tiers within this artifact only — never against " +
      "e2e/design-studio/fps-baseline.json.",
    armSelectedHere: false,
  };
}

/** Write one sidecar under the uploaded diagnostics directory. Wrapped
 *  end-to-end so a write failure can never convert a CAPTURED measurement into
 *  an UNCAPTURED failure (scene-attribution-recorder.ts:95-104). */
function writeSidecar(basename: string, payload: Record<string, unknown>): void {
  try {
    const dir = resolve(process.cwd(), DIAGNOSTICS_DIR);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, basename),
      `${JSON.stringify({ ...payload, preDeclaration: preDeclaration() }, null, 2)}\n`,
      "utf-8",
    );
  } catch (error) {
    console.error(`${MARKER} failed to write ${basename}: ${messageOf(error)}`);
  }
}

/** Reads the in-page attribution window and summarizes it. Mirrors
 *  `scene-attribution-recorder.ts:74-84`. NEVER throws: an unreadable page
 *  yields nulls, which is itself evidence. */
async function readAttribution(page: Page): Promise<{
  blockedMs: number | null;
  longTasks: number | null;
  samples: Array<{ startMs: number; durationMs: number }> | null;
  pageNowMs: number | null;
  readAtWallMs: number | null;
}> {
  try {
    type Raw = {
      longTasks?: unknown;
      gl?: unknown;
      truncated?: unknown;
      origin?: unknown;
    };
    type Store = Record<string, Raw | undefined>;
    /* EBATT-388: this is the SAME single in-page call the merge base already
     * made, at the same point in teardown, widened to return one extra number.
     * Adding a second call site is forbidden — candidate 4 alleges the existing
     * instrument distorts the window, so testing it with more instrumentation
     * would be self-defeating (spec §7, hard constraint). */
    const wallBefore = Date.now();
    const probe = await page.evaluate((k: string) => {
      const s = (window as unknown as Store)[k] ?? null;
      const origin = s?.origin;
      return {
        state: s,
        // null, NOT 0, when the store or its origin is absent: "we could not
        // read it" and "we read a zero" are different facts.
        pageNowMs: typeof origin === "number" ? performance.now() - origin : null,
      };
    }, ATTRIBUTION_WINDOW_KEY);
    const wallAfter = Date.now();
    const state = probe.state ?? {};
    const summary = summarizeAttribution(
      Array.isArray(state.longTasks) ? (state.longTasks as LongTaskSample[]) : [],
      Array.isArray(state.gl) ? (state.gl as GlContextEvent[]) : [],
      state.truncated === true,
    );
    // containerType is dropped deliberately: attribution cannot discriminate
    // script from GPU here (scene-attribution.ts:72-77), so carrying it into a
    // discriminator artifact invites exactly the misreading spec §2 forbids.
    const samples = Array.isArray(state.longTasks)
      ? (state.longTasks as LongTaskSample[]).map((s) => ({
          startMs: s.startMs,
          durationMs: s.durationMs,
        }))
      : null;
    return {
      blockedMs: summary.blockedMs,
      longTasks: summary.longTasks,
      samples,
      pageNowMs: probe.pageNowMs === null ? null : Math.round(probe.pageNowMs),
      // Midpoint of the bracket around that one call: the page-relative reading
      // was taken somewhere inside it, and the midpoint bounds the skew at half
      // the round-trip rather than all of it.
      readAtWallMs: Math.round((wallBefore + wallAfter) / 2),
    };
  } catch {
    return {
      blockedMs: null,
      longTasks: null,
      samples: null,
      pageNowMs: null,
      readAtWallMs: null,
    };
  }
}

/** How long `readSceneBox` will keep re-waiting for a laid-out canvas. The
 *  scene canvas can REMOUNT between the prologue's visibility wait and this
 *  read (`BatterySceneCanvas.tsx:201` keys the <Canvas> on cameraType), which
 *  makes boundingBox() return null against a fully healthy page. */
const BOX_POLL_ATTEMPTS = 6;
const BOX_POLL_INTERVAL_MS = 500;

type BoxT = { x: number; y: number; width: number; height: number };

/** Bounded poll for the scene canvas' box. CONTAINS NO ASSERTION, deliberately:
 *  this file has none at all. `null` is a recorded fact. */
async function readSceneBox(page: Page): Promise<BoxT | null> {
  for (let i = 0; i < BOX_POLL_ATTEMPTS; i += 1) {
    try {
      const canvas = page.locator("canvas").first();
      await canvas.waitFor({ state: "visible", timeout: BOX_POLL_INTERVAL_MS * 2 });
      const box = await canvas.boundingBox();
      if (box && box.width > 0 && box.height > 0) return box;
    } catch {
      /* a remount is in flight, or the page is momentarily canvas-less */
    }
    await page.waitForTimeout(BOX_POLL_INTERVAL_MS).catch(() => {});
  }
  return null;
}

/** Count canvas pixels within CHANNEL_TOLERANCE of rgb, via a downscaled 2D
 *  readback. Copied verbatim from drag-edit.runtime.spec.ts:65-91 — the
 *  readback IS part of the workload under study, so a cheaper substitute would
 *  measure a different row. */
function countPixelsNear(
  page: Page,
  rgb: { r: number; g: number; b: number },
): Promise<number> {
  return page.evaluate(
    ({ r, g, b, tol }) => {
      const src = document.querySelector("canvas");
      if (!src) return -1;
      const w = 320;
      const h = Math.max(1, Math.round((src.height / Math.max(src.width, 1)) * w));
      const scratch = document.createElement("canvas");
      scratch.width = w;
      scratch.height = h;
      const ctx = scratch.getContext("2d");
      if (!ctx) return -1;
      ctx.drawImage(src, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      let count = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (Math.abs(data[i] - r) <= tol && Math.abs(data[i + 1] - g) <= tol &&
            Math.abs(data[i + 2] - b) <= tol) count += 1;
      }
      return count;
    },
    { r: rgb.r, g: rgb.g, b: rgb.b, tol: CHANNEL_TOLERANCE },
  );
}

/** The studio URL for one tier. A query param is already carried, so `&`
 *  composition is correct; `readRenderCostTier()` reads window.location.search
 *  (render-cost-tier.ts:143). `fpsProbe=1` is added only when the caller needs
 *  the frame counter — Phase B does not, and arming a self-driving frameloop
 *  there would change the very workload it measures. */
function studioUrl(tier: RenderCostTier, armProbe: boolean): string {
  const probe = armProbe ? `&${FPS_PROBE_QUERY_PARAM}=1` : "";
  return (
    `/design-studio?projectId=${FIXTURE.projectId}` +
    `&${RENDER_COST_TIER_QUERY_PARAM}=${tier}${probe}`
  );
}

/** exact:true is load-bearing (EBATT-358): the default substring +
 *  case-insensitive name match also hits "Design Room" and, once
 *  authenticated, the seeded account menu, so the bare locator resolves to 2-3
 *  elements and isVisible() throws in strict mode. Copied from
 *  drag-edit.runtime.spec.ts:157-166. */
async function ensureDesignTab(page: Page): Promise<void> {
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/**
 * The shared prologue (drag-edit.runtime.spec.ts:171-183,
 * measure-tool.runtime.spec.ts:191-203) with every one of its exits converted
 * from THROWS to RECORDS. A non-2xx optimize is RECORDED, never skipped on: it
 * is normal under a plain `npm run preview` (the ebatt.ai routes binding
 * presents Host/Origin as http://ebatt.ai) and is a fact about the run.
 */
async function openStudioScene(
  page: Page,
  url: string,
): Promise<{ optimizeStatus: number | "none"; canvasVisible: boolean }> {
  let optimizeStatus: number | "none" = "none";
  try {
    await page.goto(url);
    await ensureDesignTab(page);
    const respPromise: Promise<Response | null> = page
      .waitForResponse(
        (resp) =>
          resp.request().method() === "POST" &&
          new URL(resp.url()).pathname === OPTIMIZE_PATH,
        { timeout: 30_000 },
      )
      .catch(() => null);
    await page.getByRole("button", { name: "Generate Layout" }).click();
    const resp = await respPromise;
    optimizeStatus = resp ? resp.status() : "none";
  } catch (error) {
    console.error(`${MARKER} prologue aborted: ${messageOf(error)}`);
    return { optimizeStatus, canvasVisible: false };
  }
  try {
    await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
    return { optimizeStatus, canvasVisible: true };
  } catch {
    return { optimizeStatus, canvasVisible: false };
  }
}

/** A page in the shared context, with both in-page instruments installed before
 *  any navigation. `addInitScript` is PER-PAGE, so this is the only place that
 *  can arm them. */
async function newInstrumentedPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.addInitScript(
    buildSceneAttributionScript(ATTRIBUTION_WINDOW_KEY, ATTRIBUTION_CAP),
  );
  await page.addInitScript(GL_COUNTER_SCRIPT);
  return page;
}

async function closeQuietly(page: Page | null): Promise<void> {
  if (!page) return;
  try {
    await page.close();
  } catch {
    /* a page that will not close is recorded by absence, never raised */
  }
}

// ---------------------------------------------------------------------------
// Phase A — the A12 fingerprint sweep, all four tiers.
// ---------------------------------------------------------------------------

/** Frames are counted across this window only, after a short settle, so the
 *  figures describe steady-state rendering rather than scene warm-up. */
const FINGERPRINT_SETTLE_MS = 3_000;
const FINGERPRINT_WINDOW_MS = 20_000;

interface GlCounterSnapshot {
  draws: number;
  triangles: number;
  frames: number;
  atMs: number;
  installed: string[];
  renderer: string;
}

/** One read of both in-page counters. `null` when either is unreachable. */
async function readCounters(page: Page): Promise<GlCounterSnapshot | null> {
  try {
    return await page.evaluate(
      ([glKey, probeKey]) => {
        const w = window as unknown as Record<string, unknown>;
        const gl = w[glKey] as
          | { draws?: number; triangles?: number; installed?: string[] }
          | undefined;
        const probe = w[probeKey] as
          | { framesRendered?: number; renderer?: string }
          | undefined;
        if (!gl || !probe) return null;
        return {
          draws: gl.draws ?? 0,
          triangles: gl.triangles ?? 0,
          frames: probe.framesRendered ?? 0,
          atMs: performance.now(),
          installed: gl.installed ?? [],
          renderer: probe.renderer ?? "unknown",
        };
      },
      [GL_COUNTER_KEY, FPS_PROBE_WINDOW_KEY] as const,
    );
  } catch {
    return null;
  }
}

function pendingFingerprint(tier: RenderCostTier): Fingerprint {
  return {
    tier,
    status: "not-run",
    detail: "the wall-clock budget did not permit starting this tier",
    frames: null,
    drawCalls: null,
    triangles: null,
    drawCallsTotal: null,
    trianglesTotal: null,
    fps: null,
    frameTimeMeanMs: null,
    windowMs: null,
    renderer: "unknown",
    glCounterInstalled: [],
    optimizeStatus: "none",
    canvasVisible: false,
  };
}

/** Fingerprint ONE tier on its own page. Mutates `out` as facts become known,
 *  so a throw anywhere still publishes everything already established. */
async function fingerprintTier(
  context: BrowserContext,
  tier: RenderCostTier,
  out: Fingerprint,
): Promise<void> {
  let page: Page | null = null;
  try {
    page = await newInstrumentedPage(context);
    const { optimizeStatus, canvasVisible } = await openStudioScene(
      page,
      studioUrl(tier, true),
    );
    out.optimizeStatus = optimizeStatus;
    out.canvasVisible = canvasVisible;
    if (!canvasVisible) {
      out.status = "unavailable";
      out.detail = "the scene canvas never became visible";
      return;
    }

    // The probe handle exists only once the Canvas mounts (post-generation).
    await page.waitForFunction(
      (key) => Boolean((window as unknown as Record<string, unknown>)[key]),
      FPS_PROBE_WINDOW_KEY,
      { timeout: 30_000 },
    );
    // start() self-drives the demand frameloop; without it a settled scene
    // renders no frames at all and there is nothing to count.
    await page.evaluate((key) => {
      (window as unknown as Record<string, { start(): void }>)[key].start();
    }, FPS_PROBE_WINDOW_KEY);

    await page.waitForTimeout(FINGERPRINT_SETTLE_MS);
    const first = await readCounters(page);
    await page.waitForTimeout(FINGERPRINT_WINDOW_MS);
    const second = await readCounters(page);
    if (!first || !second) {
      out.status = "unavailable";
      out.detail = "the in-page counters could not be read";
      return;
    }

    const frames = second.frames - first.frames;
    const draws = second.draws - first.draws;
    const triangles = second.triangles - first.triangles;
    const windowMs = second.atMs - first.atMs;
    out.renderer = second.renderer;
    out.glCounterInstalled = second.installed;
    out.frames = frames;
    out.windowMs = windowMs;
    out.drawCallsTotal = draws;
    out.trianglesTotal = triangles;
    if (frames <= 0 || windowMs <= 0) {
      out.status = "unavailable";
      out.detail = `no frames advanced in the sampling window (frames=${frames}, windowMs=${Math.round(windowMs)})`;
      return;
    }
    // Rounded, because the A12 comparison is between whole per-frame counts and
    // a window boundary can straddle a frame. The raw totals above let a reader
    // re-derive the unrounded value.
    out.drawCalls = Math.round(draws / frames);
    out.triangles = Math.round(triangles / frames);
    out.fps = (frames * 1000) / windowMs;
    out.frameTimeMeanMs = windowMs / frames;
    out.status = "measured";
    out.detail = "";
  } catch (error) {
    out.status = "unavailable";
    out.detail = messageOf(error);
  } finally {
    await closeQuietly(page);
    console.log(
      `${MARKER} phase=A tier=${out.tier} status=${out.status} ` +
        `drawCalls=${out.drawCalls} triangles=${out.triangles} ` +
        `frames=${out.frames} fps=${out.fps === null ? "null" : out.fps.toFixed(3)} ` +
        `optimize=${out.optimizeStatus} canvas=${out.canvasVisible} ` +
        `renderer="${out.renderer}"`,
    );
  }
}

/**
 * Evaluate A12 over every unordered pair of MEASURED fingerprints. A pair is a
 * VOID only when both `drawCalls` and `triangles` are identical AND the pair is
 * not the pre-declared exception. Pairs involving an unmeasured tier are
 * reported separately: an unavailable fingerprint is an A12 void for pairs
 * involving it, not a licence to skip A12.
 */
function evaluateA12(fingerprints: readonly Fingerprint[]): {
  voidPairs: string[];
  exceptedPairHeld: boolean | null;
  unmeasured: string[];
} {
  const measured = fingerprints.filter((f) => f.status === "measured");
  const voidPairs: string[] = [];
  let exceptedPairHeld: boolean | null = null;
  for (let i = 0; i < measured.length; i += 1) {
    for (let j = i + 1; j < measured.length; j += 1) {
      const a = measured[i];
      const b = measured[j];
      const identical = a.drawCalls === b.drawCalls && a.triangles === b.triangles;
      const isExcepted =
        A12_EXCEPTED_PAIR.includes(a.tier) && A12_EXCEPTED_PAIR.includes(b.tier);
      if (isExcepted) {
        exceptedPairHeld = identical;
        continue;
      }
      if (identical) voidPairs.push(`${a.tier} == ${b.tier}`);
    }
  }
  return {
    voidPairs,
    exceptedPairHeld,
    unmeasured: fingerprints
      .filter((f) => f.status !== "measured")
      .map((f) => `${f.tier}:${f.status}`),
  };
}

/** Phase A total budget, and the slice reserved for one tier. A tier is started
 *  only if it can plausibly FINISH inside the total; one that cannot is
 *  recorded "not-run" rather than started and killed. */
const PHASE_A_BUDGET_MS = 420_000;
const PHASE_A_TIER_RESERVE_MS = 120_000;

test("[RENDER_COST-A12] fingerprint sweep: draw calls and triangles per tier", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP_REASON);
  // Four tiers, each a page load + generate (30 s cap) + canvas (30 s cap) +
  // a 23 s sampling window. playwright.preview.config.ts sets no use.timeout,
  // so without this the 30 s Playwright default would fail the probe outright.
  // A per-test CEILING is not a per-test spend. This is a NEW off-registry
  // test: it raises no registry row's timeout.
  test.setTimeout(540_000);

  const startedAt = Date.now();
  const fingerprints = ALL_TIERS.map(pendingFingerprint);
  let blocked: string | null = null;
  try {
    if (!baseURL) {
      blocked = "baseURL is unset — the seeded session cookie cannot be forged";
      return;
    }
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);
    for (const fingerprint of fingerprints) {
      const elapsed = Date.now() - startedAt;
      if (elapsed + PHASE_A_TIER_RESERVE_MS > PHASE_A_BUDGET_MS) {
        fingerprint.detail =
          `budget exhausted: ${Math.round(elapsed)} ms elapsed of ` +
          `${PHASE_A_BUDGET_MS} ms, reserve ${PHASE_A_TIER_RESERVE_MS} ms`;
        continue;
      }
      await fingerprintTier(context, fingerprint.tier, fingerprint);
    }
  } catch (error) {
    blocked = messageOf(error);
  } finally {
    const a12 = evaluateA12(fingerprints);
    writeSidecar("ebatt-387-render-cost-a12.json", {
      phase: "A",
      specFile: relative(process.cwd(), test.info().file),
      testTitle: test.info().title,
      blocked,
      elapsedMs: Date.now() - startedAt,
      budgetMs: PHASE_A_BUDGET_MS,
      fingerprints,
      a12,
    });
    console.log(
      `${MARKER} phase=A a12VoidPairs=${JSON.stringify(a12.voidPairs)} ` +
        `exceptedPairIdentical=${a12.exceptedPairHeld} ` +
        `unmeasured=${JSON.stringify(a12.unmeasured)} blocked=${blocked ?? "none"}`,
    );
  }
});

// ---------------------------------------------------------------------------
// Phase B — the D4 and D3 windows, over the three-arm ladder.
// ---------------------------------------------------------------------------

/** Whether the row's own success condition was met inside the measured window,
 *  and how many attempts it cost. A window helper NEVER asserts one. */
type WindowFn = (page: Page) => Promise<{
  succeeded: boolean;
  attempts: number;
  /** OPTIONAL by design (EBATT-388): the D3 window has no grab attempts and
   *  stays assignable to this shared type with no edit at all, which is what
   *  makes `attemptRecords: null` for D3 true by construction. */
  records?: GrabAttemptRecord[];
}>;

/**
 * Row 4's D4 bounded grab-retry window (drag-edit.runtime.spec.ts:188-230).
 * The five offsets and their order, both `steps: 5` moves, both pixel readbacks
 * and the 3 000 ms chip budget are UNCHANGED.
 */
async function attemptGrabs(page: Page): Promise<{
  succeeded: boolean;
  attempts: number;
  records: GrabAttemptRecord[];
}> {
  const box = await readSceneBox(page);
  if (!box) return { succeeded: false, attempts: 0, records: [] };
  const chip = page.getByTestId("manual-placements-chip");

  const midY = box.y + box.height / 2;
  const wallX = box.x + box.width * 0.06; // wall-ward target (left edge)

  // D4: the centre press may miss every unit mesh (camera/layout-dependent
  // raycast) — retry <=5 offsets; a miss commits nothing (handlers on units).
  const offsets = [0, -0.1, 0.1, -0.2, 0.2];
  let grabbed = false;
  let attempts = 0;
  const records: GrabAttemptRecord[] = [];
  for (const frac of offsets) {
    attempts += 1;
    const startX = box.x + box.width * (0.5 + frac);
    /* EBATT-388: everything added inside this loop is a Node-side `Date.now()`
     * or an array push. No await and no page call is added, so the gesture the
     * merge base performed is byte-for-byte the gesture performed here. The
     * sentinels are seeded BEFORE the try so an attempt that dies mid-gesture
     * still yields a complete, legible record instead of a hole. */
    const startedAtWallMs = Date.now();
    let midGreen = -1;
    let wallRed = -1;
    let midGreenReadMs = 0;
    let wallRedReadMs = 0;
    const record = (outcome: GrabAttemptRecord["outcome"]): void => {
      records.push({
        index: attempts,
        offsetFrac: frac,
        midGreen,
        wallRed,
        midGreenReadMs,
        wallRedReadMs,
        startedAtWallMs,
        endedAtWallMs: Date.now(),
        // Derived in replayWindow, where the clock anchor is available.
        startedAtMs: null,
        endedAtMs: null,
        outcome,
      });
    };
    try {
      await page.mouse.move(startX, midY);
      await page.mouse.down();
      // >=5 intermediate steps: Playwright fires a pointermove per step.
      await page.mouse.move((startX + wallX) / 2, midY, { steps: 5 });
      const greenStartedAt = Date.now();
      midGreen = await countPixelsNear(page, GHOST_GREEN);
      midGreenReadMs = Date.now() - greenStartedAt;
      await page.mouse.move(wallX, midY, { steps: 5 });
      const redStartedAt = Date.now();
      wallRed = await countPixelsNear(page, GHOST_RED);
      wallRedReadMs = Date.now() - redStartedAt;
      await page.mouse.up();
    } catch (error) {
      // The page died mid-gesture. End the window and report it exhausted: an
      // exhausted window is a legible result, an unhandled rejection is a novel
      // red file. Release the button first or every later interaction in this
      // leg inherits a stuck drag.
      await page.mouse.up().catch(() => {});
      console.error(`${MARKER} grab attempt aborted: ${messageOf(error)}`);
      record("aborted");
      break;
    }
    try {
      // isVisible() returns immediately — waitFor gives the commit 3 s.
      await chip.waitFor({ state: "visible", timeout: 3_000 });
      grabbed = true;
      record("committed");
      break;
    } catch {
      /* D4: pointer-down missed every unit mesh — try the next offset */
      record("no-commit");
    }
  }
  /* The pixel counts above are now RECORDED rather than discarded (EBATT-388).
   * Their COST is still part of the workload and is unchanged: the same two
   * readbacks happen in the same order at the same points. What changed is that
   * their return values and their durations survive the function. */
  return { succeeded: grabbed, attempts, records };
}

/**
 * Row 6's D3 bounded click-pair window (measure-tool.runtime.spec.ts:216-279).
 * All three pairs in order, both clicks of each, the 150 ms pending-point gap
 * and the 3 000 ms clear-button budget are UNCHANGED.
 */
async function attemptClickPairs(
  page: Page,
): Promise<{ succeeded: boolean; attempts: number }> {
  const box = await readSceneBox(page);
  if (!box) return { succeeded: false, attempts: 0 };

  const toggle = page.getByTestId("measure-toggle");
  const clearBtn = page.getByTestId("measure-clear");

  let armed = false;
  try {
    await toggle.waitFor({ state: "visible", timeout: 10_000 });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    armed = (await toggle.getAttribute("aria-pressed")) === "true";
  } catch {
    /* the toolbar never appeared — RECORDED via the marker below, never thrown */
  }
  console.log(`${MARKER} phase=B row=6 measureModeArmed=${armed}`);

  let measured = false;
  let attempts = 0;
  for (const [p1, p2] of CLICK_PAIRS) {
    attempts += 1;
    try {
      // NOTHING MAY BE INSERTED BELOW between the two clicks of a pair. The gap
      // is the window under study and an in-page call inside it dilates that
      // window ~9x — the `09d5a5b7` defect verbatim.
      for (const [fx, fy] of [p1, p2]) {
        await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
        await page.waitForTimeout(150);
      }
    } catch (error) {
      console.error(`${MARKER} click pair aborted: ${messageOf(error)}`);
      break;
    }
    try {
      await clearBtn.waitFor({ state: "visible", timeout: 3_000 });
      measured = true;
      break;
    } catch {
      // D4: cancel any stranded pending point; Esc EXITS the mode when no
      // pending point existed — re-arm in that case.
      await page.keyboard.press("Escape").catch(() => {});
      if ((await toggle.getAttribute("aria-pressed").catch(() => null)) !== "true") {
        await toggle.click().catch(() => {});
      }
    }
  }
  return { succeeded: measured, attempts };
}

function pendingWindow(tier: RenderCostTier): WindowResult {
  return {
    tier,
    outcome: "not-run",
    attemptsConsumed: 0,
    wallClockMs: 0,
    blockedMs: null,
    longTasks: null,
    optimizeStatus: "none",
    canvasVisible: false,
    detail: "the wall-clock budget did not permit starting this tier",
    attemptRecords: null,
    longTaskSamples: null,
    clockAnchor: null,
  };
}

/** Replay ONE window under ONE tier on its own page. Mutates `out` in place. */
async function replayWindow(
  context: BrowserContext,
  tier: RenderCostTier,
  windowFn: WindowFn,
  out: WindowResult,
): Promise<void> {
  const startedAt = Date.now();
  let page: Page | null = null;
  let records: GrabAttemptRecord[] | undefined;
  try {
    page = await newInstrumentedPage(context);
    const { optimizeStatus, canvasVisible } = await openStudioScene(
      page,
      studioUrl(tier, false),
    );
    out.optimizeStatus = optimizeStatus;
    out.canvasVisible = canvasVisible;
    if (!canvasVisible) {
      out.outcome = "exhausted";
      out.detail = "the scene canvas never became visible";
    } else {
      const result = await windowFn(page);
      out.outcome = result.succeeded ? "succeeded" : "exhausted";
      out.attemptsConsumed = result.attempts;
      records = result.records;
      out.detail = "";
    }
    const { blockedMs, longTasks, samples, pageNowMs, readAtWallMs } =
      await readAttribution(page);
    out.blockedMs = blockedMs;
    out.longTasks = longTasks;
    out.longTaskSamples = samples;
    out.clockAnchor =
      pageNowMs !== null && readAtWallMs !== null ? { readAtWallMs, pageNowMs } : null;
    // Node epoch -> the attribution script's page-relative origin. `null` in,
    // `null` out: an unanchored timestamp is reported as unknown, never as a
    // number derived from a fabricated origin.
    const toPageMs = (wallMs: number): number | null =>
      pageNowMs === null || readAtWallMs === null
        ? null
        : Math.round(wallMs - readAtWallMs + pageNowMs);
    out.attemptRecords =
      records?.map((r) => ({
        ...r,
        startedAtMs: toPageMs(r.startedAtWallMs),
        endedAtMs: toPageMs(r.endedAtWallMs),
      })) ?? null;
  } catch (error) {
    // An exhausted window is a legible result; an unhandled rejection is a
    // novel red spec file, which is a FAILURE of this item.
    out.outcome = "exhausted";
    out.detail = messageOf(error);
  } finally {
    out.wallClockMs = Date.now() - startedAt;
    await closeQuietly(page);
  }
}

/** Run one window across the ladder, honouring the budget, and publish. */
async function runLadder(
  context: BrowserContext,
  baseURL: string | undefined,
  window: "D4" | "D3",
  windowFn: WindowFn,
  budgetMs: number,
  reserveMs: number,
  basename: string,
): Promise<void> {
  const startedAt = Date.now();
  const results = LADDER.map(pendingWindow);
  let blocked: string | null = null;
  try {
    if (!baseURL) {
      blocked = "baseURL is unset — the seeded session cookie cannot be forged";
      return;
    }
    await context.addCookies([
      { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
    ]);
    for (const result of results) {
      const elapsed = Date.now() - startedAt;
      if (elapsed + reserveMs > budgetMs) {
        result.detail =
          `budget exhausted: ${Math.round(elapsed)} ms elapsed of ${budgetMs} ms, ` +
          `reserve ${reserveMs} ms`;
        continue;
      }
      await replayWindow(context, result.tier, windowFn, result);
      console.log(
        `${MARKER} phase=B window=${window} tier=${result.tier} ` +
          `outcome=${result.outcome} attempts=${result.attemptsConsumed} ` +
          `wallClockMs=${result.wallClockMs} blockedMs=${result.blockedMs} ` +
          `optimize=${result.optimizeStatus} canvas=${result.canvasVisible}`,
      );
    }
  } catch (error) {
    blocked = messageOf(error);
  } finally {
    writeSidecar(basename, {
      phase: "B",
      window,
      specFile: relative(process.cwd(), test.info().file),
      testTitle: test.info().title,
      blocked,
      elapsedMs: Date.now() - startedAt,
      budgetMs,
      results,
    });
  }
}

/** Phase B budgets. Worst case the three tests add ~19 min to a job that
 *  already runs 21-26 min against a 45-min cap, which is why a tier that cannot
 *  START inside its budget is recorded "not-run" rather than started. */
const PHASE_B_D4_BUDGET_MS = 480_000;
const PHASE_B_D4_RESERVE_MS = 160_000;
const PHASE_B_D3_BUDGET_MS = 240_000;
const PHASE_B_D3_RESERVE_MS = 80_000;

test("[RENDER_COST-D4] the D4 grab window under each tier", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP_REASON);
  // Three tiers, each a page load + generate (30 s cap) + canvas (30 s cap) +
  // up to five grab attempts at a 3 s chip budget. A NEW off-registry test's
  // own ceiling; it raises no registry row's timeout.
  test.setTimeout(660_000);
  await runLadder(
    context,
    baseURL,
    "D4",
    attemptGrabs,
    PHASE_B_D4_BUDGET_MS,
    PHASE_B_D4_RESERVE_MS,
    "ebatt-387-render-cost-d4.json",
  );
});

test("[RENDER_COST-D3] the D3 click-pair window under each tier", async ({
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP_REASON);
  // Three tiers, each a page load + generate (30 s cap) + canvas (30 s cap) +
  // up to three click pairs at a 3 s clear-button budget.
  test.setTimeout(360_000);
  await runLadder(
    context,
    baseURL,
    "D3",
    attemptClickPairs,
    PHASE_B_D3_BUDGET_MS,
    PHASE_B_D3_RESERVE_MS,
    "ebatt-387-render-cost-d3.json",
  );
});
