/**
 * EBATT-383 Sprints 4-5 (spec §5 Sprints 4-5, §4.3, §7.1, §8.A) — the row-4 and row-6
 * replicas, each traced and untraced.
 *
 * A MEASUREMENT, NOT A FIX. This spec exists to answer one question: when row 4
 * (`drag-edit.runtime.spec.ts`) exhausts its D4 bounded grab-retry window, and when row 6
 * (`measure-tool.runtime.spec.ts`) exhausts its D3 bounded click-pair window, WHERE does
 * the renderer main thread spend that time — script, GC, raster, GPU, or something the
 * classification table does not name? Each replica runs its donor's window twice on its own
 * pages, once with a CDP tracing session attached (`traced`) and once without (`untraced`),
 * and writes one `.stall-bucket.json` sidecar plus two `[STALL_BUCKET]` job-log lines.
 *
 * IT REPORTS AND NEVER GATES. It asserts NOTHING about any bucket quantity. §8.A A5
 * forbids that outright: an instrument that fails the build is a gate, and a gate cannot
 * be added by an item whose §8.A A2.1 failure condition is "a registry row went red →
 * green". `src/__tests__/e2e/ebatt-383-probe-guard.test.ts` pins every one of those
 * properties statically, so a later edit that turns this file into a gate goes red in a
 * vitest run in seconds rather than surfacing two sprints downstream.
 *
 * OFF-REGISTRY BY CONSTRUCTION. This path is deliberately absent from
 * `scripts/rebaseline-runtime-registry.ts` (26 rows) and from
 * `scripts/green-board-skip-budget.ts` (19 entries), following the EBATT-378 probe
 * precedent (`ebatt-378-null-test.runtime.spec.ts`). Admitting it to either would make the
 * classifier join succeed and change the 26-row summary §8.A A8 requires unchanged.
 *
 * WHY THE DONORS' ASSERTIONS ARE NOT COPIED — the single most important property of this
 * file. `drag-edit.runtime.spec.ts:227-229` ends its D4 step with
 *   - a truth assertion on `grabbed` ("no drag committed within 5 bounded grab retries"),
 *   - and two ghost-pixel presence assertions;
 * `measure-tool.runtime.spec.ts:279` ends its D3 step with a truth assertion on `measured`
 * ("no measurement completed within 3 bounded click-pair retries"). None of them is
 * reproduced here. Rows 4 and 6 fail at exactly those assertions, which is WHY this probe
 * exists — so copying them would paint this file red on precisely the runs the item exists
 * to take a measurement of. §8.A A2.2 classes a red spec file outside the core four and the
 * three known oscillators as NOVEL, and a novel red file is a FAILURE of this item. Each
 * window helper therefore returns a `boolean` and the caller maps it to
 * `"completed" | "exhausted"` — an outcome recorded in the sidecar, not a verdict.
 *
 * The same reasoning governs every other failure path. A non-2xx optimize status is
 * RECORDED, never skipped (`ebatt-378-null-test.runtime.spec.ts:175-183` declines to copy
 * `measure-tool.runtime.spec.ts:189-195`'s second skip for the same reason: an unbudgeted
 * skip changes `stats.skipped` and breaks §8.A A6). A canvas that never becomes visible is
 * recorded as `canvasVisible: false` and short-circuits the leg to `"exhausted"`. A measure
 * toggle that never renders is RECORDED via `armed` and logged, never asserted and never
 * skipped on. A page that dies mid-gesture ends the retry window instead of rejecting out
 * of the test. The ONLY assertion in this file is the scene canvas' bounding box — one per
 * row's window helper, byte-identical, reached only once the canvas is already visible.
 *
 * WHAT IS DELIBERATELY KEPT FROM THE DONORS, verbatim. Row 4: the five D4 offsets and their
 * order, both `steps: 5` mouse moves, both `countPixelsNear` readbacks, and the 3 000 ms
 * chip budget. The pixel counts are taken and DISCARDED — the readback is two in-page calls
 * per attempt and is a large part of what row 4 actually spends its thread on, so removing
 * it would measure a different workload. Row 6: all three `CLICK_PAIRS`
 * (`measure-tool.runtime.spec.ts:70-74`) in order, both clicks of each pair, the 150 ms
 * pending-point gap, and the 3 000 ms `measure-clear` budget. Recalibrating any of these
 * would measure a different row (`ebatt-378-null-test.runtime.spec.ts:122-124`).
 *
 * THE 150 ms GAP IS BARE HERE, ON PURPOSE. The donor wraps it in the EBATT-378 paint
 * recorder's `mark`, whose zero-round-trip property `ebatt-378-row6-arm-guard.test.ts`
 * pins. This file uses no paint tier at all, so the gap is a bare `page.waitForTimeout(150)`
 * — and NOTHING may be inserted between the two clicks of a pair. An in-page call there is
 * the `09d5a5b7` defect verbatim (spec §2.3): it dilated that exact window ~9x, flipped row
 * 6 green and destroyed the measurement it was added to take. Case S5-2 of the guard pins it.
 *
 * WHAT IS DELIBERATELY NOT USED: the EBATT-375 drift recorder's `measure` wrapper, which
 * both donors call. §8.A A6 states this item adds no drift record, and that wrapper is an
 * extra instrument whose cost is not in this item's perturbation budget. Row 6's 3 000 ms
 * clear-button budget is therefore a plain `waitFor` here. The auto fixture still emits its
 * sidecar with an EMPTY records array, which is A6-neutral. The paint tier is likewise
 * unused: nothing here reads a paint window.
 *
 * STATED FIDELITY DEVIATION FOR ROW 6. `measure-tool.runtime.spec.ts`'s B2 step
 * (`:207-214`) parks the pointer for a 1 400 ms `settle()` and takes a `capturePng`
 * baseline before arming. Neither is copied: both precede the D3 window (`:216-279`) this
 * replica is scoped to, and `capturePng` is a heavyweight in-page `toDataURL` whose cost is
 * not in this item's perturbation budget. Sprint 6's verdict must carry this under "what
 * this does NOT establish".
 *
 * LEG ORDER IS LOAD-BEARING (§4.3). `traced` runs FIRST, so it is denied the warm HTTP/JS
 * cache the second leg inherits. That biases the perturbation ratio P upward — i.e. toward
 * "the instrument is heavy" — which is the direction an experiment that could exonerate its
 * own author must be biased in (`ebatt-378-null-test.runtime.spec.ts:63-69`).
 *
 * `fidelityRatio` IS WRITTEN AS `null`, DELIBERATELY. F compares this replica's un-traced
 * blocked-ms-per-second against the DONOR ROW's own in the same run. Neither input is
 * reachable from inside a running test: the donor's `blockedMs` lives in a
 * `.attribution.json` whose filename is a `sanitizeReportFilename` digest of the donor's
 * full title (reconstructing it at runtime is the silent-drift hazard the fixture tier
 * exists to prevent), and the donor's leg wall-clock exists ONLY as the per-test `duration`
 * in Playwright's `runtime-results` JSON, which is written AFTER the run. Both ARE available
 * to Sprint 6, which parses those artifacts directly; the field is typed `number | null`
 * precisely to permit this. Sprint 6 MUST compute and publish F — §2.5's ban is on
 * publishing the bucket WITHOUT the ratio, which is an obligation on the verdict, not on
 * the probe.
 *
 * SPRINT 5, DIRECTED FIX 1 — IMPLEMENTED AS ITS INTENT, NOT ITS LETTER. OPERATOR ADDENDUM 7
 * directs "select the scene canvas specifically", on the premise that `.first()` resolves
 * the wrong canvas and that the donor row's locator does not have this failure. The tree
 * falsifies both halves: `drag-edit.runtime.spec.ts:169` and
 * `measure-tool.runtime.spec.ts:182` are the byte-identical expression, and there is exactly
 * ONE `<canvas>` on `/design-studio` (`src/app/design-studio/page.tsx:29` →
 * `RoomLayout3DClient.tsx:919-947` → `src/components/3d/BatterySceneCanvas.tsx:200`). There
 * is also nothing more specific to select — `BatterySceneCanvas.tsx:199` carries no
 * `data-testid`, `id` or `aria-label`, and tagging it would be the `src/components/**` edit
 * ADDENDUM 7 forbids in the same paragraph. The mechanism the evidence supports is a REMOUNT
 * race, so the fix is `readSceneBox`'s bounded poll — which EBATT-BUGFIX-632 (#632) has
 * since moved out of this file into `e2e/fixtures/scene-box.ts`, unchanged, and which this
 * file now imports. See the Sprint 5 plan §0; the deviation is recorded in the builder
 * handoff and must reach the Sprint 6 verdict.
 *
 * SPRINT 5, DIRECTED FIX 2 — the leg accumulator. Legs used to be built as
 * `LegResult | null` and published only by a `return` that a throwing assertion could skip,
 * so the test-scope `finally` wrote a sidecar whose `grantedCategories: []` was a DEFAULT
 * rather than a READING — §8.A A1's legitimate negative form was unreportable on exactly
 * the path where it matters (OPERATOR ADDENDUM 6). `pendingLeg()` now creates the object
 * BEFORE the leg runs and `runLeg` mutates it as facts become known.
 *
 * `console.log` here is NOT a `.claude/rules/quality-gates.md` violation, for the reason
 * `scene-attribution-recorder.ts:16-20` records: the ban targets PRODUCTION code, this is
 * Playwright infrastructure under `e2e/` never bundled into a Worker, and the emitted line
 * IS the artifact §8.A reads out of the CI job log.
 *
 * Self-skips unless the Workers-runtime config ran it — a `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing.
 */
import { relative } from "node:path";

import type { BrowserContext, Page, Response } from "@playwright/test";
// Importing `test` from the composed fixture IS the opt-in mechanism
// (drag-edit.runtime.spec.ts:33-43 precedent). This tier attaches the EBATT-354 capture,
// the EBATT-375 recorder and the EBATT-381 attribution recorder in one import.
import { test, expect } from "../fixtures/scene-attribution.fixture";
// The PURE module, not the fixture: these take an EXPLICIT page, which is what lets the
// second leg's page be summarized without a second `.attribution.json` being written under
// the same test title (§4.3).
import {
  ATTRIBUTION_CAP,
  ATTRIBUTION_WINDOW_KEY,
  buildSceneAttributionScript,
  summarizeAttribution,
  type GlContextEvent,
  type LongTaskSample,
} from "../fixtures/scene-attribution";
import {
  createStallBucketRecorder,
  REQUESTED_CATEGORIES,
} from "../fixtures/stall-bucket-recorder";
import {
  createStallBucketReducer,
  formatStallBucketMarker,
  writeStallBucketSidecar,
  type StallBucketTotals,
} from "../fixtures/stall-bucket";
// EBATT-BUGFIX-632 (#632): `readSceneBox` was declared in this file (Sprint 5, DIRECTED
// FIX 1) and now lives in a shared fixture, unchanged, so the four other specs that carry
// the same bounding-box check read the box the same way. Its poll budget, loop shape and
// assertion-free contract are all unchanged by the move.
import { readSceneBox } from "../fixtures/scene-box";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig path alias, so
// we avoid depending on Playwright honoring it (drag-edit.runtime.spec.ts:44-47).
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;

/** The `spec=` field of the emitted marker. Sprint 6 greps on it, so it is a literal here
 *  rather than derived from the filename — a rename must be a visible edit, not a silent
 *  one that changes what the verdict parses. It is SHARED by both replicas; `row=` is what
 *  distinguishes their lines. */
const SPEC_LABEL = "ebatt-383-stall-bucket";

/** The rows this file replicates. `formatStallBucketMarker` and `StallBucketSidecar` both
 *  narrow to `4 | 6`, so this alias cannot drift from the sidecar contract. */
type Row = 4 | 6;

/** Whether the row's own success condition was met inside the measured window. A window
 *  helper NEVER asserts one — see the file header on why the donors' assertions are not
 *  copied. Row 4: the D4 grab loop. Row 6: the D3 click-pair loop. */
type WindowFn = (page: Page) => Promise<boolean>;

/** Byte-identical across both replicas, from ONE literal, so the two skip reasons cannot
 *  drift apart under a later edit to just one of them. */
const RUNTIME_ONLY_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Sprint-4 ghost verdict colors (CabinetDragControls.tsx DRAG_VALID_COLOR /
 *  DRAG_INVALID_COLOR) — inlined: importing the component would pull R3F in.
 *  Copied verbatim from drag-edit.runtime.spec.ts:56-61. */
const GHOST_GREEN = { r: 0x16, g: 0xa3, b: 0x4a }; // #16a34a
const GHOST_RED = { r: 0xdc, g: 0x26, b: 0x26 }; // #dc2626
/** Generous per-channel distance — tolerant of opacity blend + lighting. */
const CHANNEL_TOLERANCE = 90;

/** D3: floor-apron click pairs as (x,y) canvas-box fractions. Copied verbatim from
 *  measure-tool.runtime.spec.ts:70-74 — the pairs, their order and both clicks of each are
 *  the workload under study. */
const CLICK_PAIRS: ReadonlyArray<
  readonly [readonly [number, number], readonly [number, number]]
> = [
  [[0.4, 0.72], [0.6, 0.72]],
  [[0.42, 0.66], [0.58, 0.78]],
  [[0.35, 0.75], [0.65, 0.75]],
];

/** An unknown thrown value reduced to one printable line. */
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Count canvas pixels within CHANNEL_TOLERANCE of rgb on every channel, via a downscaled
 *  2D readback (preserveDrawingBuffer makes drawImage real). Copied verbatim from
 *  drag-edit.runtime.spec.ts:65-91 — the readback IS part of the workload under study, so
 *  a cheaper substitute would measure a different row. */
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

type Leg = "traced" | "untraced";
type Outcome = "exhausted" | "completed";

interface LegResult {
  outcome: Outcome;
  granted: readonly string[];
  totals: StallBucketTotals;
  elapsedMs: number;
  blockedMs: number;
  longTasks: number;
  /** Recorded, never asserted and never skipped on (the ebatt-378-null-test posture). */
  optimizeStatus: number | "none";
  canvasVisible: boolean;
}

/**
 * Sprint 5, DIRECTED FIX 2. Created BEFORE a leg runs, so every fact already established
 * survives a throw and the test-scope `finally` always has a real object to publish. The
 * `LegResult | null` construction this replaces produced OPERATOR ADDENDUM 6's
 * uninterpretable sidecar, in which `grantedCategories: []` was a default rather than a
 * reading. The all-zero values are also what a leg that never ran publishes — an absent
 * sidecar is ambiguous between "armed, observed nothing" and "never armed"
 * (stall-bucket.ts writeStallBucketSidecar contract), so it is always written and always
 * SAYS SO.
 */
function pendingLeg(): LegResult {
  return {
    outcome: "exhausted",
    granted: [],
    totals: createStallBucketReducer().snapshot(false),
    elapsedMs: 0,
    blockedMs: 0,
    longTasks: 0,
    optimizeStatus: "none",
    canvasVisible: false,
  };
}

/** Reads the in-page attribution window and summarizes it. Mirrors
 *  `scene-attribution-recorder.ts:74-84` exactly, so the two legs' comparators cannot
 *  diverge. NEVER throws: a dead page returns a zero summary, which is itself evidence. */
async function readAttribution(
  page: Page,
): Promise<{ blockedMs: number; longTasks: number }> {
  try {
    type Raw = { longTasks?: unknown; gl?: unknown; truncated?: unknown };
    type Store = Record<string, Raw | undefined>;
    const state =
      (await page.evaluate(
        (k: string) => (window as unknown as Store)[k] ?? null,
        ATTRIBUTION_WINDOW_KEY,
      )) ?? {};
    const summary = summarizeAttribution(
      Array.isArray(state.longTasks) ? (state.longTasks as LongTaskSample[]) : [],
      Array.isArray(state.gl) ? (state.gl as GlContextEvent[]) : [],
      state.truncated === true,
    );
    return { blockedMs: summary.blockedMs, longTasks: summary.longTasks };
  } catch {
    return { blockedMs: 0, longTasks: 0 };
  }
}

/** exact:true is load-bearing (EBATT-358): the default substring + case-insensitive name
 *  match also hits "Design Room" (RoomLayout3DClient.tsx:660) and, once authenticated,
 *  "Account menu for e2e-design-studio@ebatt.ai" (AccountMenu.tsx:87 — the seeded email
 *  contains "design"), so the bare locator resolves to 2-3 elements and isVisible() throws
 *  in strict mode. Copied from drag-edit.runtime.spec.ts:157-166. */
async function ensureDesignTab(page: Page): Promise<void> {
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/**
 * The shared prologue (drag-edit.runtime.spec.ts:171-183, measure-tool.runtime.spec.ts:191-203),
 * with every one of its exits converted from THROWS to RECORDS. Returns what happened;
 * decides nothing.
 */
async function openStudioScene(
  page: Page,
): Promise<{ optimizeStatus: number | "none"; canvasVisible: boolean }> {
  let optimizeStatus: number | "none" = "none";
  try {
    await page.goto(STUDIO_URL);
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
    // RECORDED, NOT SKIPPED ON. A non-2xx here is normal under a plain `npm run preview`
    // (the ebatt.ai routes binding presents Host/Origin as http://ebatt.ai —
    // No-Smoke/iwo-dbos-stack#46) and is a fact about the run, not a reason to spend an
    // unbudgeted skip that would change `stats.skipped` and break §8.A A6.
    optimizeStatus = resp ? resp.status() : "none";
  } catch (error) {
    console.error(`[stall-bucket] prologue aborted: ${messageOf(error)}`);
    return { optimizeStatus, canvasVisible: false };
  }
  try {
    // `waitFor`, not a visibility assertion: this must RECORD a canvas that never appears,
    // because a throw here would make this file a NOVEL red spec (§8.A A2.2) on exactly
    // the degraded runs the measurement is most interesting on.
    await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30_000 });
    return { optimizeStatus, canvasVisible: true };
  } catch {
    return { optimizeStatus, canvasVisible: false };
  }
}

/**
 * Row 4's D4 bounded grab-retry window (drag-edit.runtime.spec.ts:188-230). The five
 * offsets and their order, both `steps: 5` moves, both pixel readbacks and the 3 000 ms
 * chip budget are UNCHANGED.
 *
 * Returns whether a drag committed. It does NOT assert that one did — see the file header.
 */
async function attemptGrabs(page: Page): Promise<boolean> {
  const box = await readSceneBox(page);
  expect(box, "the scene canvas must have a bounding box").not.toBeNull();
  const chip = page.getByTestId("manual-placements-chip");

  const midY = box!.y + box!.height / 2;
  const wallX = box!.x + box!.width * 0.06; // wall-ward target (left edge)

  // D4: the centre press may miss every unit mesh (camera/layout-dependent raycast) —
  // retry ≤5 offsets; a miss commits nothing (handlers live on the units).
  const offsets = [0, -0.1, 0.1, -0.2, 0.2];
  let grabbed = false;
  for (const frac of offsets) {
    const startX = box!.x + box!.width * (0.5 + frac);
    try {
      await page.mouse.move(startX, midY);
      await page.mouse.down();
      // ≥5 intermediate steps: Playwright fires a pointermove per step.
      await page.mouse.move((startX + wallX) / 2, midY, { steps: 5 });
      await countPixelsNear(page, GHOST_GREEN);
      await page.mouse.move(wallX, midY, { steps: 5 });
      await countPixelsNear(page, GHOST_RED);
      await page.mouse.up();
    } catch (error) {
      // The page died mid-gesture. End the window and report it as exhausted: an
      // exhausted window is a legible result, an unhandled rejection is a novel red file.
      // The button may still be DOWN — release it before leaving, or every later
      // interaction in this leg inherits a stuck drag. This path runs ONLY after the page
      // has already failed, so it changes no measured workload.
      await page.mouse.up().catch(() => {});
      console.error(`[stall-bucket] grab attempt aborted: ${messageOf(error)}`);
      break;
    }
    try {
      // isVisible() returns immediately — waitFor gives the commit 3 s.
      await chip.waitFor({ state: "visible", timeout: 3_000 });
      grabbed = true;
      break;
    } catch {
      /* D4: pointer-down missed every unit mesh — try the next offset */
    }
  }
  // The pixel counts above are taken and DISCARDED. Their COST is the point; their VALUE
  // belongs to row 4's verdict, which this file does not render.
  return grabbed;
}

/**
 * Row 6's D3 bounded click-pair window (measure-tool.runtime.spec.ts:216-279). All three
 * pairs in order, both clicks of each, the 150 ms pending-point gap and the 3 000 ms
 * clear-button budget are UNCHANGED.
 *
 * ARMING IS RECORDED, NEVER ASSERTED. `measure-toggle` is conditionally rendered
 * (`view-toolbar-overlay.test.tsx:290` asserts a null case), so a toolbar that never
 * appears is a fact about the run. `armed` is logged on the diagnostic line and Sprint 6
 * must not read a bucket taken with `armed=false` as row 6's window. It is NOT added to
 * `StallBucketSidecar`: that shape is frozen for this sprint.
 *
 * Returns whether a measurement completed. It does NOT assert that one did —
 * measure-tool.runtime.spec.ts:279 is precisely the assertion row 6 dies at.
 */
async function attemptClickPairs(page: Page): Promise<boolean> {
  const box = await readSceneBox(page);
  expect(box, "the scene canvas must have a bounding box").not.toBeNull();

  const toggle = page.getByTestId("measure-toggle");
  const clearBtn = page.getByTestId("measure-clear");

  let armed = false;
  try {
    await toggle.waitFor({ state: "visible", timeout: 10_000 });
    if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click();
    armed = (await toggle.getAttribute("aria-pressed")) === "true";
  } catch {
    /* the toolbar never appeared — RECORDED via `armed` below, never thrown */
  }
  console.log(`[stall-bucket] row=6 measureModeArmed=${armed}`);

  let measured = false;
  for (const [p1, p2] of CLICK_PAIRS) {
    try {
      // NOTHING MAY BE INSERTED BELOW between the two clicks of a pair. The gap is the
      // window under study and an in-page call inside it dilates that window ~9x — the
      // `09d5a5b7` defect verbatim. Guard case S5-2 slices this loop body and pins it.
      for (const [fx, fy] of [p1, p2]) {
        await page.mouse.click(box!.x + box!.width * fx, box!.y + box!.height * fy);
        await page.waitForTimeout(150);
      }
    } catch (error) {
      // The page died mid-window. End it and report exhausted, for the same reason the
      // row-4 helper does: an unhandled rejection here is a novel red file.
      console.error(`[stall-bucket] click pair aborted: ${messageOf(error)}`);
      break;
    }
    try {
      // The donor wraps this same 3 000 ms budget in the EBATT-375 drift recorder. §8.A A6
      // forbids adding a drift record here, so it is a plain waitFor.
      await clearBtn.waitFor({ state: "visible", timeout: 3_000 });
      measured = true;
      break;
    } catch {
      // D4: cancel any stranded pending point; Esc EXITS the mode when no pending point
      // existed — re-arm in that case.
      await page.keyboard.press("Escape").catch(() => {});
      if ((await toggle.getAttribute("aria-pressed").catch(() => null)) !== "true") {
        await toggle.click().catch(() => {});
      }
    }
  }
  return measured;
}

/**
 * One full replica leg on one page: prologue, optional trace, the row's measured window,
 * attribution. Mutates `result` in place — see `pendingLeg` on why nothing is returned.
 */
async function runLeg(
  page: Page,
  leg: Leg,
  row: Row,
  windowFn: WindowFn,
  result: LegResult,
): Promise<void> {
  const startedAt = Date.now();
  const { optimizeStatus, canvasVisible } = await openStudioScene(page);
  result.optimizeStatus = optimizeStatus;
  result.canvasVisible = canvasVisible;

  const recorder = leg === "traced" ? createStallBucketRecorder(page) : null;
  // FIX 2, AT THE POINT OF THE CALL. An EMPTY grant is a reportable verdict of this item,
  // not a failure (stall-bucket-recorder.ts:76-84, §8.A A1's "legitimate negative form"):
  // neither `disabled-by-default-v8.gc` nor `gpu` could be verified from the authoring
  // workspace, so the sidecar records both lists and Sprint 6 adjudicates via §4.4 PC-1.
  // Publishing it HERE rather than in a `return` is what makes it a reading on the throw
  // path too.
  result.granted = recorder ? await recorder.preflight() : [];
  if (recorder) await recorder.start(result.granted);

  try {
    if (canvasVisible) {
      result.outcome = (await windowFn(page)) ? "completed" : "exhausted";
    }
  } finally {
    // §4.2 clause 6 / §7.1 item 3: a trace left running follows the browser into every
    // later spec in the run (playwright.preview.config.ts — workers:1, fullyParallel:false,
    // retries:0), so the stop is owed on EVERY path including the one assertion inside the
    // window helper throwing. `stop()` is verified never to throw and to return totals on
    // every path (stall-bucket-recorder.ts:86-90), so this cannot mask a leg failure with a
    // stop one.
    if (recorder) result.totals = await recorder.stop();
  }

  const { blockedMs, longTasks } = await readAttribution(page);
  result.blockedMs = blockedMs;
  result.longTasks = longTasks;
  console.log(
    `[stall-bucket] row=${row} leg=${leg} outcome=${result.outcome} ` +
      `optimize=${result.optimizeStatus} canvas=${result.canvasVisible}`,
  );
  // LAST STATEMENT OF THIS FUNCTION, ON PURPOSE, AND NEVER IN A `finally`. §4.4 PC-0
  // (OPERATOR ADDENDUM 6) keys `probe-did-not-run` on this reading zero. Setting it on the
  // throw path would make a leg that measured NOTHING look like a leg that measured zero,
  // and would silently destroy Sprint 6's ability to distinguish `probe-did-not-run` from
  // `instrument-unavailable`. Guard case S5-4 pins the placement.
  result.elapsedMs = Date.now() - startedAt;
}

/**
 * §2.5's perturbation ratio P: how much more of its wall-clock the traced leg spent
 * blocked, relative to the untraced one.
 *
 * `null` when the untraced numerator is 0 — the division would be `Infinity`, which is not
 * a ratio and must not be published as one. No clamp and no rounding before the division:
 * a `Math.max(0, …)` on a quantity that should not be able to go negative HIDES the bug it
 * appears to prevent (`scene-attribution.ts:161-166`).
 */
function perturbationRatioOf(traced: LegResult, untraced: LegResult): number | null {
  if (untraced.blockedMs <= 0) return null;
  const ratio =
    traced.blockedMs / Math.max(traced.elapsedMs, 1) /
    (untraced.blockedMs / Math.max(untraced.elapsedMs, 1));
  return Number.isFinite(ratio) ? ratio : null;
}

/**
 * Emit both marker lines and the single sidecar for one replica. Wrapped end-to-end in a
 * `try/catch` that only logs: a sidecar write failure must never convert a CAPTURED
 * measurement into an UNCAPTURED failure (`scene-attribution-recorder.ts:95-104`).
 *
 * The two replicas' sidecars stay distinct because the filename is
 * `sanitizeReportFilename(testTitle)` (stall-bucket.ts:260-263) and the two titles differ.
 */
function writeSidecarAndMarkers(
  specFile: string,
  testTitle: string,
  row: Row,
  traced: LegResult,
  untraced: LegResult,
): void {
  try {
    // TWO lines, one per leg: Sprint 6 parses `[STALL_BUCKET]` PER LEG (§4.1), so
    // suppressing the untraced one would leave the verdict with nothing to compare.
    console.log(
      formatStallBucketMarker(
        SPEC_LABEL,
        row,
        "traced",
        traced.totals,
        traced.granted.length,
        traced.outcome,
      ),
    );
    // THE ZEROES ON THE LINE BELOW MEAN "NO TRACE WAS TAKEN ON THIS LEG", NOT "NO STALL".
    // `leg=untraced` is what disambiguates the two readings; a reader who takes totalMs=0
    // here as an absence of stalling has misread the line. The untraced leg's real
    // comparators are its blockedMs / longTasks / elapsedMs, which live in the sidecar.
    console.log(
      formatStallBucketMarker(
        SPEC_LABEL,
        row,
        "untraced",
        createStallBucketReducer().snapshot(false),
        0,
        untraced.outcome,
      ),
    );

    writeStallBucketSidecar({
      specFile,
      // Byte-verbatim — sanitization applies to the FILENAME only
      // (runtime-diagnostics.ts:114-124).
      testTitle,
      row,
      requestedCategories: REQUESTED_CATEGORIES,
      grantedCategories: traced.granted,
      traced: traced.totals,
      untracedBlockedMs: untraced.blockedMs,
      untracedLongTasks: untraced.longTasks,
      untracedElapsedMs: untraced.elapsedMs,
      tracedBlockedMs: traced.blockedMs,
      tracedLongTasks: traced.longTasks,
      tracedElapsedMs: traced.elapsedMs,
      // Not computable from inside a running test — see the file header. Sprint 6 owns it.
      fidelityRatio: null,
      perturbationRatio: perturbationRatioOf(traced, untraced),
      tracedOutcome: traced.outcome,
      untracedOutcome: untraced.outcome,
    });
  } catch (error) {
    console.error(
      `[stall-bucket] failed to publish the bucket for "${testTitle}": ${messageOf(error)}`,
    );
  }
}

/**
 * Both replicas' body, shared verbatim so the two cannot drift: forge the session on the
 * CONTEXT, run the traced leg on the fixture page, then the untraced leg on a second page
 * of the same context, then publish unconditionally.
 */
async function runReplica(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  row: Row,
  windowFn: WindowFn,
): Promise<void> {
  // Forge the user session on the CONTEXT, so `context.newPage()` below inherits it:
  // optimize resolves the opaque seeded cookie against the seeded user_sessions row on
  // BOTH legs (ebatt-378-null-test.runtime.spec.ts:280-285).
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  const specFile = relative(process.cwd(), test.info().file);
  const testTitle = test.info().title;
  // FIX 2: real objects from the start, so a throwing leg still publishes every fact it
  // had already established.
  const traced = pendingLeg();
  const untraced = pendingLeg();
  let bare: Page | null = null;
  try {
    // Leg 1 FIRST and on the fixture page — see the header on why the order is
    // load-bearing rather than incidental.
    await runLeg(page, "traced", row, windowFn, traced);

    // Leg 2 on a second page in the SAME context. `addInitScript` is PER-PAGE
    // (scene-attribution-recorder.ts:66-70), so this page is genuinely NOT reached by the
    // fixture's recorder; the script is installed here, BEFORE any navigation, and read
    // back by the one `readAttribution` evaluate after the window closes. NO recorder
    // object is constructed for it: that tier's finalize would write a SECOND
    // `.attribution.json` under the same test title and clobber the fixture's (§4.3).
    bare = await context.newPage();
    await bare.addInitScript(
      buildSceneAttributionScript(ATTRIBUTION_WINDOW_KEY, ATTRIBUTION_CAP),
    );
    await runLeg(bare, "untraced", row, windowFn, untraced);
  } finally {
    if (bare) {
      try {
        await bare.close();
      } catch {
        /* a page that will not close is recorded by absence, never raised */
      }
    }
    // §8.A A1's ONLY failure mode is an ABSENT or EMPTY sidecar, which is
    // indistinguishable from never arming. The write is therefore in a test-scope
    // `finally` and is UNCONDITIONAL.
    writeSidecarAndMarkers(specFile, testTitle, row, traced, untraced);
  }
}

test("[STALL_BUCKET-R4] row-4 replica: the D4 grab window, traced and untraced", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP_REASON);
  // Two full legs, each a page load + generate (30 s cap) + canvas (30 s cap) + up to five
  // grab attempts at a 3 s chip budget, plus the traced leg's drain.
  // playwright.preview.config.ts sets no `use.timeout`, so without this the 30 s Playwright
  // default would fail the probe outright.
  //
  // 600 s, not the earlier 300 s, because OPERATOR ADDENDUM 9 measured this replica's two
  // legs (`tracedElapsedMs + untracedElapsedMs`) against the 300 s ceiling on every run that
  // produced a sidecar and found perfect separation: 275 162 ms (run 30974496465, probe
  // green) and 292 562 ms (run 30979986765, probe green) under it; 303 945 ms (run
  // 30987612386, probe red) and 306 455 ms (run 30981359834, probe red) over it. The probe's
  // colour was being decided by its own clock, not by what it measures.
  //
  // A per-test ceiling is not a per-test spend: 600 s costs nothing when the test finishes
  // early, and it is ~2x the 306 455 ms observed worst case. The pathological path is
  // separately bounded by DRAIN_TIMEOUT_MS = 45_000 in
  // e2e/fixtures/stall-bucket-recorder.ts, so the realistic added wall-clock versus the
  // 300 s regime is the ~6 s a red run was previously killed before finishing, not 300 s.
  //
  // The D4 retry counts and the 3 000 ms chip budget are copied verbatim from the donor row
  // (spec §2.5) and are UNCHANGED. They may not be reduced to make the clock fit: changing
  // them changes what is measured.
  test.setTimeout(600_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await runReplica(page, context, baseURL, 4, attemptGrabs);
});

test("[STALL_BUCKET-R6] row-6 replica: the D3 click-pair window, traced and untraced", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP_REASON);
  // Two legs, each a page load + generate (30 s cap) + canvas (30 s cap) + up to three click
  // pairs at a 3 s clear-button budget, plus the traced leg's drain.
  //
  // Row 6 no longer shares the row-4 replica's envelope, and keeps its 300 s ceiling
  // DELIBERATELY: across the same four runs OPERATOR ADDENDUM 9 measured, this replica's two
  // legs summed 100 614 - 103 351 ms and were never at risk of the clock, and ADDENDUM 9
  // directs that row 6 not be touched. 300 s is a CEILING, not an expectation.
  test.setTimeout(300_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await runReplica(page, context, baseURL, 6, attemptClickPairs);
});
