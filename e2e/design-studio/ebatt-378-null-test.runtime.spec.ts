/**
 * EBATT-378 Sprint 4 (spec §2.4 Rule N, §5 Sprint 4) — THE NULL TEST for the
 * paint-window instrument that Sprints 1 and 3 built.
 *
 * The question this file exists to answer, and nothing else: does OBSERVING the
 * 150 ms pending-point gap change the thing being observed? EBATT-375 Sprint 4
 * wrapped that gap in `deadline.measure`, the wrap's two `page.evaluate`
 * round-trips injected ~1.2 s into a 150 ms window on a main thread that stalls
 * ~800 ms at a time, row 6 FLIPPED GREEN, and the edit was reverted at
 * `09d5a5b7` (measure-tool.runtime.spec.ts:222-246). Sprint 1's instrument
 * claims to be transparent because `mark()` performs ZERO page round-trips
 * (paint-timeline-recorder.ts:22-29). A claim is not a measurement. This spec
 * runs row 6's B1–B3 core TWICE — once instrumented, once not — on one runner,
 * in one run, in one test, and reports both.
 *
 * OFF-REGISTRY BY CONSTRUCTION. Neither this filename nor its `[PAINT_NULL]`
 * tag appears in `scripts/rebaseline-runtime-registry.ts` or
 * `scripts/green-board-skip-budget.ts`, so the classifier join fails on both
 * predicates and the 26-row summary is unchanged. Pinned by
 * `src/__tests__/e2e/ebatt-378-probe-specs-guard.test.ts` (S4-G1..G3).
 *
 * REPORTS, NEVER GATES (the `ebatt-375-scene-throughput.runtime.spec.ts:12-18`
 * contract). NOTHING is asserted about any Rule N quantity — not the elapsed
 * times, not the click gap, not the clear-button outcome. Sprint 6 adjudicates
 * N1/N2/N3 against §2.4's pre-committed thresholds; this sprint only produces
 * the numbers. A non-2xx optimize status is RECORDED and the probe continues:
 * copying `measure-tool.runtime.spec.ts:189-195`'s second `test.skip` would
 * spend skip budget the spec forbids and break §8.A A6/A7. The ONLY permitted
 * skip is the runtime-config guard below.
 *
 * ── The `[PAINT_NULL]` line format (spec plan §3.1 — Sprint 6 parses this) ──
 *
 *   [PAINT_NULL] leg=armed optimizeStatus=200 canvasVisible=true \
 *     clearButtonOutcome=met clickGapMs=163 legElapsedMs=24180
 *
 * One line per leg, emitted once, every field on that one line.
 *   leg                 armed | unarmed
 *   optimizeStatus      HTTP status, or `none` when no response was observed
 *   clearButtonOutcome  met | expired — the N1 PROXY, see below
 *   clickGapMs          Node-side wall time from click 1 RETURNING to click 2
 *                       being ISSUED. This is the N3 quantity (§2.4 threshold
 *                       ≤200 ms). Recorded here; asserted nowhere.
 *   legElapsedMs        whole-leg wall time, for the §7 budget audit.
 *
 * N2's `E_armed` / `E_unarmed` are deliberately NOT in that line. They are the
 * `elapsedMs` of the two matched `[DEADLINE]` records
 * `ebatt378.null.armed.clearButton` and `ebatt378.null.unarmed.clearButton`,
 * produced by the same `measureDeadline` on both legs and already byte-pinned by
 * `formatDeadlineMarker` (deadline-probe.ts:143-154). Reusing a unit-pinned
 * formatter beats inventing a second one.
 *
 * ── `clearButtonOutcome` IS A PROXY. The binding N1 is §8.A A4. ──
 *
 * §2.4's N1 is "the instrumented spec's outcome equals its uninstrumented
 * outcome". A probe cannot observe row 6's own pass/fail — row 6 is a different
 * file, and this one is off-registry precisely so it never becomes row 6. What
 * this file CAN observe is whether the same sequence reached a measurement on
 * each leg, which is `clearButtonOutcome`, and that is a proxy and must never be
 * read as the rule. The binding N1 is §8.A A4: `[S6-B1..B6]`'s status in
 * `runtime-results.json` must equal its merge-base status, checkable only on the
 * real row AFTER Sprint 5 arms it (spec §2.6).
 *
 * ── Why ARMED runs FIRST ──
 *
 * Whichever leg runs second inherits a warm HTTP/JS cache. Running armed first
 * denies the armed leg that advantage, so any warm-cache bias inflates
 * |E_armed − E_unarmed| and makes N2 HARDER to pass — conservative in the
 * "declare the instrument void" direction, which is the direction §2.5 requires
 * of an experiment that could exonerate its own author.
 *
 * ── What makes the two legs the SAME sequence ──
 *
 * `runLeg` is ONE function, called twice. The ONLY difference between the legs
 * is the injected `gap` callback: armed wraps the 150 ms wait in `paint.mark`,
 * unarmed performs the bare wait. "Identical sequence" is therefore a structural
 * property of this file, not a claim in its header.
 *
 * The unarmed leg runs on `context.newPage()`. That page is genuinely
 * uninstrumented because `createPaintRecorder` installs via `page.addInitScript`
 * (paint-timeline-recorder.ts:96-103), which is per-PAGE — verified this sprint
 * by grepping `context.addInitScript` across `e2e/`, which has no occurrences.
 * The new page inherits the context's forged session cookie, so both legs
 * authenticate identically. Same browser, same context, same runner, same run,
 * instrument absent.
 *
 * `console.log` here IS the deliverable, not a quality-gate violation: this is
 * Playwright infrastructure under `e2e/`, never bundled into a Worker, and
 * Sprint 6 reads these lines out of the job log (fps-probe-wait.ts precedent,
 * restated at paint-timeline-recorder.ts:31-34).
 *
 * Prereqs + self-skip discipline: identical to
 * `ebatt-375-scene-throughput.runtime.spec.ts` (chromium install, local D1
 * migrations, seed-design-studio-e2e, run via `npm run test:e2e:runtime` or
 * E2E_PREVIEW_BASE_URL — a `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing).
 */
import type { Page } from "@playwright/test";
// Importing `test` from the composed paint fixture IS the opt-in mechanism
// (paint-timeline.fixture.ts:1-6). This is that fixture's FIRST consumer.
import { test, expect } from "../fixtures/paint-timeline.fixture";
// The pure module, not the fixture: `measureDeadline` takes an explicit `page`
// (deadline-probe.ts:260), which is what lets the unarmed leg measure its
// clear-button deadline on a page the fixture does not own. Records from both
// pages land in the same module-level `deadlineSink` and therefore in this
// test's single `.deadlines.json` sidecar — safe only because
// playwright.preview.config.ts sets fullyParallel:false, retries:0, workers:1.
import { measureDeadline } from "../fixtures/deadline-probe";
// EBATT-BUGFIX-632 (#632): the shared bounded poll for the scene canvas' box, extracted
// from ebatt-383-stall-bucket.runtime.spec.ts. See e2e/fixtures/scene-box.ts.
import { readSceneBox } from "../fixtures/scene-box";
// Relative (not "@/") imports — the donor convention (auto-update spec).
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
/** Config B — the scene of rows 4, 6 and 8 (measure-tool.runtime.spec.ts:50). */
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;

/** The quantity under study: row 6's pending-point commit gap
 *  (measure-tool.runtime.spec.ts:247). Identical on both legs. */
const GAP_MS = 150;
/** Row 6's authored clear-button budget (measure-tool.runtime.spec.ts:254-258).
 *  COPIED, never recalibrated — a recalibrated budget measures a different row. */
const CLEAR_BUDGET_MS = 3_000;
/** CLICK_PAIRS[0] ONLY (measure-tool.runtime.spec.ts:65-69). Row 6's bounded
 *  3-pair retry loop is itself a candidate explanation for its expiry, so
 *  re-running it twice inside a wall-clock-capped probe would confound the very
 *  comparison this file exists to make. One pair, both legs, no retry. */
const PAIR = [
  [0.4, 0.72],
  [0.6, 0.72],
] as const;

type Leg = "armed" | "unarmed";

/** What one leg reports. Every field lands in that leg's `[PAINT_NULL]` line. */
interface LegResult {
  optimizeStatus: string;
  clearButtonOutcome: "met" | "expired";
  clickGapMs: number;
  legElapsedMs: number;
}

/**
 * Row 6's B1–B3 core, retry loop removed, run against whichever page it is
 * given. Called once per leg; `gap` is the ONLY thing that differs.
 *
 * The canvas and `aria-pressed` assertions are kept because they are row 6's own
 * B1/B2 — a leg that never rendered a scene or never armed the tool has not run
 * the sequence, and reporting a number from it would be worse than failing. No
 * assertion touches any Rule N quantity, which is the constraint that matters.
 */
async function runLeg(
  page: Page,
  leg: Leg,
  gap: (label: string) => Promise<void>,
): Promise<LegResult> {
  const startedAt = Date.now();

  await page.goto(STUDIO_URL);
  // exact:true is LOAD-BEARING (EBATT-358): the default substring +
  // case-insensitive match also hits "Design Room" and, once authenticated,
  // "Account menu for e2e-design-studio@ebatt.ai" (the seeded email contains
  // "design"), so the bare locator resolves to 2-3 elements and isVisible()
  // throws in strict mode.
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) {
    await designTab.click();
  }
  // Let projectId hydration settle (donor fps-baseline precedent).
  await page.waitForTimeout(700);

  // Register the response wait BEFORE the click (donor fps-baseline). The status
  // is RECORDED, never asserted and never a skip trigger.
  const optimizePending = page
    .waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout: 30_000 },
    )
    .then((resp) => String(resp.status()))
    .catch(() => "none");
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const optimizeStatus = await optimizePending;

  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 30_000 });

  const toggle = page.getByTestId("measure-toggle");
  const clearBtn = page.getByTestId("measure-clear");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");

  // #632: poll for a laid-out canvas instead of sampling once. This read is where the
  // row-6 null test died 2 runs in 3 — see #604 and e2e/fixtures/scene-box.ts.
  const box = await readSceneBox(page);
  expect(box, "the scene canvas must have a bounding box").not.toBeNull();
  const at = (fraction: readonly [number, number]): [number, number] => [
    box!.x + box!.width * fraction[0],
    box!.y + box!.height * fraction[1],
  ];

  await page.mouse.click(...at(PAIR[0]));
  const clickOneReturnedAt = Date.now();
  await gap(`ebatt378.null.${leg}.pair1.click1`);
  // Read BEFORE issuing click 2: the N3 quantity is defined as the wall time
  // from click 1 returning to click 2 being ISSUED, i.e. exactly the gap wait
  // plus whatever the instrument costs. Reading it after the click would fold
  // the click's own dispatch time into the measurement and mask the effect.
  const clickTwoIssuedAt = Date.now();
  await page.mouse.click(...at(PAIR[1]));
  await gap(`ebatt378.null.${leg}.pair1.click2`);

  let clearButtonOutcome: "met" | "expired" = "met";
  try {
    await measureDeadline(
      page,
      `ebatt378.null.${leg}.clearButton`,
      CLEAR_BUDGET_MS,
      () => clearBtn.waitFor({ state: "visible", timeout: CLEAR_BUDGET_MS }),
    );
  } catch {
    // NOT a bare-catch violation: row 6's real failure mode IS this expiry, and
    // it is the EXPECTED outcome here. `measureDeadline` has already published
    // the `[DEADLINE] ... outcome=expired` record with its own elapsedMs before
    // re-throwing (deadline-probe.ts:272-275), so nothing is lost by continuing
    // — and reddening the probe on the outcome it was built to observe would
    // destroy the comparison and add an unexpected row to §8.A A5/A7.
    clearButtonOutcome = "expired";
  }

  return {
    optimizeStatus,
    clearButtonOutcome,
    clickGapMs: clickTwoIssuedAt - clickOneReturnedAt,
    legElapsedMs: Date.now() - startedAt,
  };
}

/**
 * The one line per leg that Sprint 6 greps. Format pinned at plan §3.1.
 *
 * `canvasVisible` is the literal `true` and that is not a fabricated claim: this
 * function is only ever reached from below `runLeg`'s
 * `expect(canvas).toBeVisible()`, so a leg whose canvas never appeared throws
 * before any line is emitted and Sprint 6 sees ONE `[PAINT_NULL]` line instead
 * of two. An absent line is the honest signal; a `canvasVisible=false` line
 * would be unreachable code claiming to be a measurement.
 */
function reportLeg(leg: Leg, result: LegResult): string {
  return (
    `[PAINT_NULL] leg=${leg} optimizeStatus=${result.optimizeStatus} ` +
    `canvasVisible=true ` +
    `clearButtonOutcome=${result.clearButtonOutcome} ` +
    `clickGapMs=${result.clickGapMs} ` +
    `legElapsedMs=${result.legElapsedMs}`
  );
}

test("[PAINT_NULL] Rule N null test — row 6 B1..B3 core, armed vs unarmed, one run one runner", async ({
  page,
  context,
  baseURL,
  paint,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  // Two full legs, each a page load + generate (30 s cap) + canvas (30 s cap) +
  // a 3 s clear-button budget. playwright.preview.config.ts sets no
  // `use.timeout`, so without this the 30 s Playwright default would fail the
  // probe and add a red row to a sprint whose whole point is moving none.
  test.setTimeout(180_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }
  // Forge the user session on the CONTEXT, so `context.newPage()` below inherits
  // it: optimize resolves the opaque seeded cookie against the seeded
  // user_sessions row on both legs.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // ── Leg 1: ARMED, on the fixture page (paint recorder installed at setup) ──
  const armed = await runLeg(page, "armed", (label) =>
    paint.mark(label, GAP_MS, () => page.waitForTimeout(GAP_MS)),
  );
  console.log(reportLeg("armed", armed));

  // ── Leg 2: UNARMED, on a second page in the SAME context ──
  const bare = await context.newPage();
  try {
    const unarmed = await runLeg(bare, "unarmed", () =>
      // Bare wait. No `paint.mark`: the recorder belongs to the fixture page,
      // and marking here would both record a window against the wrong page's
      // timeline and re-introduce on this leg the very overhead the leg exists
      // to be free of.
      bare.waitForTimeout(GAP_MS),
    );
    console.log(reportLeg("unarmed", unarmed));
  } finally {
    // `finally`, so a thrown leg still closes the page rather than leaking it
    // into the fixture teardown that follows.
    await bare.close();
  }
});
