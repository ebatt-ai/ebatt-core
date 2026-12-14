/**
 * EBATT-378 Sprint 4 (spec §2.4 Rule D, §5 Sprint 4) — THE STALL DISCRIMINATOR.
 *
 * Rule D asks whether the ~790-880 ms main-thread stalls that dilate row 6's
 * measurements are a property of the DESIGN-STUDIO SCENE or a property of this
 * runner class. The two answers imply opposite fixes, and nothing in the
 * artifacts collected so far distinguishes them, because every drift figure the
 * program has ever captured came from a page with a WebGL scene on it.
 *
 * So: measure 95th-percentile main-thread timer drift on a route with no 3D at
 * all, then on the design-studio scene, in ONE test, on ONE runner, in ONE run,
 * with identical window length and identical settling. §2.4's D1/D2 then
 * discriminate:
 *   D1 — L_p95 comparable on both ⇒ runner-class property.
 *   D2 — L_p95 materially higher on the studio page ⇒ scene property.
 *
 * The non-3D route runs FIRST and deliberately: it is the cheap, public one, so
 * a failure to reach the studio still leaves a usable baseline in the artifact.
 *
 * ── Where L_p95 comes from, and where it does NOT ──
 *
 * `measureDeadline` brackets its window with `startLagSampler` /
 * `readLagSampler` and publishes a `DeadlineRecord` whose `lag.driftP95Ms`
 * (deadline-probe.ts:64-72, :124-139) IS the L_p95 of Rule D. No new drift code
 * is written by this file, and `e2e/fixtures/deadline-probe.ts` is not modified.
 * Both records are captured on their live page, before any navigation.
 *
 * ── D-4: the `ebatt378.drift.non3d` PAINT record will read `paints: 0`, and
 *         that zero is an ARTEFACT, not a measurement ──
 *
 * `buildPaintTimelineScript` is registered once via `addInitScript` and re-runs
 * on every navigation against a FRESH `window` (paint-timeline-recorder.ts:96-99).
 * The recorder's only page read is at teardown (`finalize`, :143), on whatever
 * document is current THEN. This spec navigates twice, so by the time `finalize`
 * runs, the page-side timeline collected on `/tools/ieee-485-battery-sizing` has
 * already been destroyed by the second `goto`, and the non-3D window in
 * `.paint-windows.json` will therefore be attributed ZERO paints.
 *
 * That zero does NOT mean the calculator page painted zero times. Any reader —
 * Sprint 6 included — who treats it as a finding is reading an artefact of
 * navigation as data. Rule D's L_p95 for BOTH pages comes from the `[DEADLINE]`
 * records and the `.deadlines.json` sidecar, never from the paint sidecar.
 * (Fixing this would mean reading the timeline before each navigation, which is
 * a change to Sprint 3's recorder — out of scope here, and stated rather than
 * silently worked around.)
 *
 * Relatedly (R8): each drift record carries `outcome: "met"` and
 * `budgetMs: 5000`. Those two fields are MEANINGLESS for a fixed-length drift
 * window — the "deadline" is a `waitForTimeout` that cannot expire. Only
 * `driftP95Ms` / `driftMaxMs` / `samples` / `paints` mean anything here.
 *
 * OFF-REGISTRY BY CONSTRUCTION, and REPORTS, NEVER GATES: neither this filename
 * nor its `[PAINT_DRIFT]` tag is in `scripts/rebaseline-runtime-registry.ts` or
 * `scripts/green-board-skip-budget.ts` (pinned by
 * `src/__tests__/e2e/ebatt-378-probe-specs-guard.test.ts`, S4-G1..G3). Nothing
 * about drift is asserted; the only assertions are that each page reached the
 * state it was supposed to be measured in. A non-2xx optimize status is RECORDED
 * and the probe continues — copying `measure-tool.runtime.spec.ts:189-195`'s
 * second `test.skip` would spend skip budget the spec forbids (§8.A A6/A7). The
 * ONLY permitted skip is the runtime-config guard below.
 *
 * Prereqs + self-skip discipline: identical to
 * `ebatt-375-scene-throughput.runtime.spec.ts`.
 */
// Importing `test` from the composed paint fixture attaches the EBATT-354 event
// recorder, the EBATT-375 `deadline` recorder (auto, so `deadlineSink` is reset
// and drained around this test) and this item's `paint` window recorder.
import { test, expect } from "./fixtures/paint-timeline.fixture";
// The pure module: `measureDeadline` takes an explicit `page`
// (deadline-probe.ts:260) and publishes the `lag.driftP95Ms` that IS Rule D's
// L_p95. Imported directly rather than via the `deadline` fixture only so the
// call site reads the same on both windows as it does in the null test.
import { measureDeadline } from "./fixtures/deadline-probe";
// Relative (not "@/") imports — the donor convention (auto-update spec).
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
/** Config B — the scene of rows 4, 6 and 8, the rows Rule D is about. Measuring
 *  `/design-studio` with NO rendered scene would under-measure exactly the
 *  property D2 exists to detect, so the layout is generated first. */
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;
/** The non-3D control. Public (page.tsx:6 sets `force-dynamic` and no session
 *  guard), server-rendered, no WebGL context anywhere on it. */
const NON_3D_URL = "/tools/ieee-485-battery-sizing";

/** IDENTICAL on both pages — that identity is what makes the two L_p95 figures
 *  comparable at all. At LAG_SAMPLE_INTERVAL_MS = 50 (deadline-probe.ts:55) this
 *  is ≤100 samples, enough for a nearest-rank p95 (summarizeDrift, :124-139) and
 *  ≥5x the observed 786-1300 ms stall band, so a stall cannot hide between
 *  samples. */
const DRIFT_WINDOW_MS = 5_000;
/** Reused VERBATIM from measure-tool.runtime.spec.ts:56-61 (an ~800 ms
 *  invalidation burst plus a ~600 ms spring fade), applied identically before
 *  both windows so neither page is measured mid-load. Not new arithmetic. */
const SETTLE_MS = 1_400;

/** Grep anchor for this spec's provenance lines. */
const DIAG_TAG = "[PAINT_DRIFT]";

test("[PAINT_DRIFT] Rule D stall discriminator — L_p95 on /tools/ieee-485-battery-sizing then /design-studio, one run one runner", async ({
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
  // Two page loads + generate (30 s cap) + canvas (30 s cap) + two 5 s windows
  // and two 1.4 s settles. playwright.preview.config.ts sets no `use.timeout`,
  // so without this the 30 s Playwright default would fail the probe.
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }
  // Harmless on the public calculator route; required for the studio route.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // ── Window 1: the non-3D control ──
  await page.goto(NON_3D_URL);
  // `.first()` is LOAD-BEARING, and this is the EBATT-358 trap in a new place:
  // the page shell renders this exact h1 text
  // (src/app/tools/ieee-485-battery-sizing/page.tsx:95-97) AND the calculator
  // component below it renders the SAME text in its own h1 (whichever of
  // CosmicIEEE485SizingCalculator.tsx:1245 / LegacyIEEE485SizingCalculator.tsx:752
  // the `ui` flag selects). The bare locator therefore resolves to 2 elements and
  // throws in strict mode. `.first()` is the server-rendered shell heading, which
  // is present regardless of the flag and needs no hydration — the cheapest
  // stable anchor on the route.
  const anchor = page
    .getByRole("heading", {
      level: 1,
      name: "Standby Battery Sizing Calculator",
    })
    .first();
  await expect(anchor).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(SETTLE_MS);
  console.log(`${DIAG_TAG} window=non3d url=${NON_3D_URL} windowMs=${DRIFT_WINDOW_MS}`);
  await paint.mark("ebatt378.drift.non3d", DRIFT_WINDOW_MS, () =>
    measureDeadline(page, "ebatt378.drift.non3d", DRIFT_WINDOW_MS, () =>
      page.waitForTimeout(DRIFT_WINDOW_MS),
    ),
  );

  // ── Window 2: the design-studio scene, config B, layout rendered ──
  await page.goto(STUDIO_URL);
  // exact:true is LOAD-BEARING (EBATT-358) — see the null test's note.
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) {
    await designTab.click();
  }
  await page.waitForTimeout(700);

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
  await page.waitForTimeout(SETTLE_MS);
  console.log(
    `${DIAG_TAG} window=designStudio url=${STUDIO_URL} ` +
      `optimizeStatus=${optimizeStatus} windowMs=${DRIFT_WINDOW_MS} ` +
      `(status recorded, never gated)`,
  );
  await paint.mark("ebatt378.drift.designStudio", DRIFT_WINDOW_MS, () =>
    measureDeadline(page, "ebatt378.drift.designStudio", DRIFT_WINDOW_MS, () =>
      page.waitForTimeout(DRIFT_WINDOW_MS),
    ),
  );
});
