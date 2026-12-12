/**
 * EBATT-311 §8.A runtime acceptance (Sprint 6) — the FR-305 walk-through
 * journey W1–W6 against a REAL Workers runtime with a REAL optimizer:
 *
 *   W1 — seeded session, Generate Layout → optimize POST 2xx; canvas visible,
 *        view-toolbar visible.
 *   W6 — free-orbit origin (no preset — the natural post-generate state):
 *        capture F0, enter walk-through (HUD visible), KeyW 500 ms, Esc →
 *        HUD detached; settled capture F1 matches F0 under the threshold
 *        (the exact pose-restore path — rAF-deferred setCameraPose).
 *   W2 — Plan preset (orthographic origin — exercises the Canvas remount
 *        path): capture P0 pre-entry; walkthrough-toggle click → HUD visible,
 *        toggle aria-pressed="true" + active class.
 *   W3 — capture M0; keyboard.down("KeyW") 500 ms → capture M1 differs beyond
 *        PIXEL_DIFF_MIN (movement rendered; keyboard movement is
 *        lock-independent by design, spec §2.5, so this holds in headless CI).
 *   W4 — keyboard.press("Escape") → HUD chip detached; toggle inactive.
 *   W5 — the Plan button carries the active-preset class again (state
 *        restore); settled capture P1 matches P0 under the threshold (view
 *        restore — deterministic canonical preset re-application, spec §2.2).
 *
 * Execution order W1 → W6 → W2–W5 (plan D1): the post-generate state IS the
 * no-preset perspective origin W6 needs, so running its leg first keeps the
 * whole journey in one seeded session with one optimize round-trip. All six
 * spec assertions execute; only the order differs from the spec numbering.
 *
 * D4 pointer-lock hygiene: the mouse NEVER clicks the canvas while the mode
 * is active (a granted lock's native unlock event fires onExit — a stray
 * unlock would end the mode early). Movement is keyboard-only; settle()'s
 * pointer park is a move, not a click; exit is asserted purely via DOM state
 * (HUD count, aria-pressed) — never via pointer-lock state itself.
 *
 * Prerequisites (tester — mirrors measure-tool.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the in-browser optimize POST is 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — the ebatt.ai `routes` binding makes wrangler dev present Host/Origin
 * as http://ebatt.ai, and `npm run preview:local` avoids it — see
 * scripts/verify-design-studio-runtime.ts header); W1 SKIPS-WITH-NOTE there,
 * exactly as EBATT-294/296/309/310 ship. The browser-free probe
 * (scripts/verify-walkthrough-runtime.ts, Sprint 5) carries the deterministic
 * §8.A verdict; this spec is fully meaningful on a production-shaped origin.
 * Self-skips unless the Workers-runtime config ran it.
 */
// EBATT-375 Sprint 4: importing `test` from the composed fixture IS the opt-in
// mechanism (auto-update.runtime.spec.ts:39-45 precedent) — it attaches BOTH the
// EBATT-354 event recorder and this item's deadline recorder. `Page`/`Response`
// move to a type-only import: the fixture module re-exports only `expect`, and
// both are used here solely as types.
// EBATT-381 Sprint 4 moved the base one tier up to the scene-attribution
// fixture, which EXTENDS the deadline one — both recorders stay attached and
// row 8 also records attribution, passively. No assertion, budget, locator or
// title changed; the row must stay red.
import type { Page, Response } from "@playwright/test";
import { test, expect } from "../fixtures/scene-attribution.fixture";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
// EBATT-382 Sprint 1: the pose-restore discriminator — a pure module whose arm
// rule was unit-pinned BEFORE any of these numbers was known.
// Sprint 3b adds classifyResidual/formatResidualMarker — a SECOND pre-committed
// rule, likewise unit-pinned (T15–T20) before any of its numbers was known.
import {
  DIFF_GRID_N,
  bottomRightShare,
  classifyArm,
  classifyResidual,
  formatPoseRestoreMarker,
  formatResidualMarker,
} from "../../src/lib/3d/pose-restore-diagnostic";
import type { DiffGeometry } from "../../src/lib/3d/pose-restore-diagnostic";
// EBATT-385 Sprint 3: the transparency probe's contract. The module carries a
// module-level registry, but in THIS (Playwright Node) process that registry is
// always empty — readPanels() is deliberately NOT imported. Every sample comes
// out of the browser via page.evaluate, which is exactly why
// formatTransparencyMarker takes `samples` as an argument (spec §4.2).
import {
  TRANSPARENCY_PROBE_QUERY_PARAM,
  TRANSPARENCY_PROBE_WINDOW_KEY,
  formatTransparencyMarker,
} from "../../src/lib/3d/transparency-probe";
import type { PanelSample } from "../../src/lib/3d/transparency-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;

/** Differing-pixel floor for "movement rendered" (W3) and ceiling for "view
 *  restored" (W5/W6): a ~1 m eye-height walk shifts the whole perspective
 *  frustum — nearly every pixel moves — while a restored view re-renders the
 *  same framing. 200 sits far above residual noise (absorbed per-channel
 *  first) and far below the movement signal (donor threshold, CI-passing). */
const PIXEL_DIFF_MIN = 200;
/** Per-channel tolerance — absorbs MSAA/precision noise between captures. */
const CHANNEL_TOLERANCE = 24;
/** Invalidation burst + preset/pose transition budget between captures. */
const SETTLE_MS = 1400;
/** KeyW hold: MOVE_SPEED_MPS = 2.0 → ~1 m of travel from the south-centre
 *  spawn — a scene-wide perspective shift orders of magnitude above
 *  PIXEL_DIFF_MIN even if a cabinet face clamps the walk early. */
const WALK_HOLD_MS = 500;

/** The screenshot byte-source itself (screenshot.ts L18): toDataURL on the
 *  preserveDrawingBuffer canvas — what the toolbar camera button downloads.
 *  Re-queries document.querySelector per call, so it is remount-safe. */
function capturePng(page: Page): Promise<string> {
  return page.evaluate(() => {
    const c = document.querySelector("canvas");
    return c ? c.toDataURL("image/png") : "";
  });
}

/** Count pixels differing beyond CHANNEL_TOLERANCE between two captures,
 *  decoded in-browser (Image + 2D scratch canvas — no Node PNG dependency). */
function diffPixels(page: Page, a: string, b: string): Promise<number> {
  return page.evaluate(
    async ({ a, b, tol }) => {
      const load = (src: string): Promise<HTMLImageElement> =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("capture decode failed"));
          img.src = src;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const w = Math.min(ia.width, ib.width);
      const h = Math.min(ia.height, ib.height);
      const read = (img: HTMLImageElement): Uint8ClampedArray => {
        const scratch = document.createElement("canvas");
        scratch.width = w;
        scratch.height = h;
        const ctx = scratch.getContext("2d");
        if (!ctx) throw new Error("2d context unavailable");
        ctx.drawImage(img, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const da = read(ia);
      const db = read(ib);
      let count = 0;
      for (let i = 0; i < da.length; i += 4) {
        if (
          Math.abs(da[i] - db[i]) > tol ||
          Math.abs(da[i + 1] - db[i + 1]) > tol ||
          Math.abs(da[i + 2] - db[i + 2]) > tol
        )
          count += 1;
      }
      return count;
    },
    { a, b, tol: CHANNEL_TOLERANCE },
  );
}

/** EBATT-382 Sprint 1 (spec §4.3): the same decode and CHANNEL_TOLERANCE
 *  comparison as diffPixels above, additionally accumulating the residual's
 *  bounding box and its DIFF_GRID_N² row-major histogram in the SAME single
 *  pass. `diffPixels` is deliberately NOT modified, so the W6 assertion's own
 *  number keeps its existing provenance. */
async function diffGeometry(page: Page, a: string, b: string): Promise<DiffGeometry> {
  const raw = await page.evaluate(
    async ({ a, b, tol, n }) => {
      const load = (src: string): Promise<HTMLImageElement> =>
        new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.onerror = () => reject(new Error("capture decode failed"));
          img.src = src;
        });
      const [ia, ib] = await Promise.all([load(a), load(b)]);
      const w = Math.min(ia.width, ib.width);
      const h = Math.min(ia.height, ib.height);
      const read = (img: HTMLImageElement): Uint8ClampedArray => {
        const scratch = document.createElement("canvas");
        scratch.width = w;
        scratch.height = h;
        const ctx = scratch.getContext("2d");
        if (!ctx) throw new Error("2d context unavailable");
        ctx.drawImage(img, 0, 0, w, h);
        return ctx.getImageData(0, 0, w, h).data;
      };
      const da = read(ia);
      const db = read(ib);
      const grid: number[] = new Array(n * n).fill(0);
      let count = 0;
      let x0 = w, y0 = h, x1 = -1, y1 = -1;
      for (let i = 0; i < da.length; i += 4) {
        if (
          Math.abs(da[i] - db[i]) > tol ||
          Math.abs(da[i + 1] - db[i + 1]) > tol ||
          Math.abs(da[i + 2] - db[i + 2]) > tol
        ) {
          const p = i >> 2;
          const x = p % w;
          const y = (p / w) | 0;
          count += 1;
          if (x < x0) x0 = x;
          if (y < y0) y0 = y;
          if (x > x1) x1 = x;
          if (y > y1) y1 = y;
          const gx = Math.min(n - 1, ((x * n) / w) | 0);
          const gy = Math.min(n - 1, ((y * n) / h) | 0);
          grid[gy * n + gx] += 1;
        }
      }
      const bbox: number[] = count === 0 ? [-1, -1, -1, -1] : [x0, y0, x1, y1];
      return { count, width: w, height: h, bbox, grid };
    },
    { a, b, tol: CHANNEL_TOLERANCE, n: DIFF_GRID_N },
  );
  // The in-page shape returns bbox as number[]; DiffGeometry.bbox is a readonly
  // 4-tuple. Build the tuple out here rather than asserting one across the
  // evaluate boundary (plan §8 fallback F1).
  const [bx0, by0, bx1, by1] = raw.bbox;
  return { ...raw, bbox: [bx0, by0, bx1, by1] as const };
}

/** EBATT-382 Sprint 3b M3: a capture's PNG bytes, for `testInfo.attach`. */
function pngBytes(dataUrl: string): Buffer {
  return Buffer.from(dataUrl.slice(dataUrl.indexOf(",") + 1), "base64");
}

test("[S6-W1..W6] walk-through enters, moves, exits, and restores the view — live Worker + real optimizer", async ({
  page,
  context,
  baseURL,
  deadline,
}, testInfo) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.skip(
    !process.env.E2E_GPU_INTERACTIVE_CAPABLE,
    "Runner-capability gate (EBATT-390): W3 asserts a 500 ms forward walk shifts " +
      "the rendered view. Measured on github-actions/ubuntu-latest at run " +
      "31330590452: long-task p50 431 ms and blockedMs/wallClockMs 95-98 % " +
      "(ANGLE/SwiftShader, CPU rasterisation, no GPU), so that window renders " +
      "~1 frame and the view cannot shift. See " +
      "docs/test-plans/EBATT-390-runner-capability.md. Set " +
      "E2E_GPU_INTERACTIVE_CAPABLE=1 on a GPU-class runner.",
  );
  // D7: two full enter/exit cycles + five settles + two Canvas remounts
  // exceed the donor's single-cycle 120 s budget.
  test.setTimeout(180_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Forge the user session (opaque seeded cookie → seeded user_sessions row).
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  const waitForOptimizeResponse = (timeout: number): Promise<Response> =>
    page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout },
    );

  /** Click Generate; return the optimize status (null = never answered). */
  const generate = async (timeout: number): Promise<number | null> => {
    const respPromise = waitForOptimizeResponse(timeout);
    await page.getByRole("button", { name: "Generate Layout" }).click();
    try {
      return (await respPromise).status();
    } catch {
      return null;
    }
  };

  const ensureDesignTab = async (): Promise<void> => {
    // exact:true is load-bearing (EBATT-358): the default substring +
    // case-insensitive name match also hits "Design Room"
    // (RoomLayout3DClient.tsx:660) and, once authenticated, "Account menu for
    // e2e-design-studio@ebatt.ai" (AccountMenu.tsx:87 — the seeded email
    // contains "design"), so the bare locator resolves to 2-3 elements and
    // isVisible() throws in strict mode. Same idiom as the "Plan" preset
    // locator below.
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) await designTab.click();
  };

  const walkToggle = page.getByTestId("walkthrough-toggle");
  const hud = page.getByTestId("walkthrough-hud");
  const toolbar = page.getByTestId("view-toolbar");
  // D5: preset buttons carry no testid — locate by role+name inside the toolbar.
  const planBtn = toolbar.getByRole("button", { name: "Plan", exact: true });
  const canvas = page.locator("canvas").first();

  /** Park the pointer off the canvas (a move, not a click — D4) and let the
   *  invalidation burst + camera transition finish before any capture. */
  // EBATT-375 Sprint 4: `settle()` IS row 8's deadline (spec §2.2 — SETTLE_MS
  // before every capture), so it is measured at its DEFINITION and all six call
  // sites inherit the instrument; wrapping the sites instead would be five more
  // chances to nest one `measure` inside another. The counter numbers the calls
  // in journey order (W6 ×2, W2 ×1, W3 ×2, W5 ×1 — six, not the five the Sprint 4
  // plan §1.6 claims) so Sprint 6 can attribute a record to a step. `settle()`
  // cannot reject, so every record is `met`; the quantity row 8 contributes is
  // `paints` inside the 1400 ms window.
  let settleSeq = 0;
  const settle = async (): Promise<void> => {
    settleSeq += 1;
    await deadline.measure(`row8.settle.${settleSeq}`, SETTLE_MS, async () => {
      await page.mouse.move(4, 4);
      await page.waitForTimeout(SETTLE_MS);
    });
  };

  /** EBATT-382 Sprint 1: a settle for DIAGNOSTIC captures ONLY. Deliberately
   *  NOT settle() — that one emits a `row8.settle.${n}` record, and the
   *  six-call journey numbering documented above is what EBATT-375/381
   *  attribute against; reusing it would renumber those records. */
  const diagSettle = async (): Promise<void> => {
    await page.mouse.move(4, 4);
    await page.waitForTimeout(SETTLE_MS);
  };

  type ProbeRead = {
    handlePresent: boolean;
    armed: boolean;
    version: string;
    renders: number;
    glFrames: number;
    samples: PanelSample[];
  };

  /** EBATT-385 Sprint 3: read the window handle, in the fps-probe-wait.ts:55-63
   *  shape. An absent or unarmed handle is a RESULT (§5.1 rows 1/2), never an
   *  error: it reports `handle=false` with `-1` counters and no samples.
   *  `version` falls back to "-" and never to "", which would emit a bare
   *  `version=` and break the marker's own key=value split. */
  const readProbe = async (p: Page): Promise<ProbeRead> =>
    p.evaluate((key) => {
      type H = {
        version?: string; armed?: boolean; renders?: number;
        glFrames?: number; panels?: () => unknown[];
      };
      const h = (window as unknown as Record<string, H | undefined>)[key];
      return {
        handlePresent: !!h,
        armed: h?.armed === true,
        version: h?.version || "-",
        renders: h?.renders ?? -1,
        glFrames: h?.glFrames ?? -1,
        samples: (h?.panels?.() ?? []) as never[],
      };
    }, TRANSPARENCY_PROBE_WINDOW_KEY);

  /** Read at a capture point and emit one line into the parsed artifact's
   *  stdout. `console.log` is the same deliberate exception documented at the
   *  [POSE_RESTORE] emission below: this is Playwright test code, never bundled
   *  into a Worker, and the line IS the deliverable (spec §4.1). Returns the
   *  read so callers can take `renders` deltas off it. */
  const probeAt = async (at: string): Promise<ProbeRead> => {
    const r = await readProbe(page);
    console.log(
      formatTransparencyMarker({
        spec: "walkthrough",
        leg: "W6",
        at,
        handlePresent: r.handlePresent,
        armed: r.armed,
        version: r.version,
        renders: r.renders,
        glFrames: r.glFrames,
        samples: r.samples,
      }),
    );
    return r;
  };

  await test.step("W1: load + generate on the live Worker", async () => {
    // EBATT-385 Sprint 3 (spec §4.5, §7.2): arming is APPENDED here, leaving the
    // STUDIO_URL constant itself byte-unmodified. The page reads only `view` and
    // `panel` (design-studio/page.tsx:22-27), so the extra param is inert.
    await page.goto(`${STUDIO_URL}&${TRANSPARENCY_PROBE_QUERY_PARAM}=1`);
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `optimize POST returned ${status} — 403s only under plain npm run preview ` +
        `(the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); returns 2xx under ` +
        `npm run preview:local. Not a code failure; the browser-free probe ` +
        `(scripts/verify-walkthrough-runtime.ts) carries the deterministic verdict.`,
    );
    await expect(canvas).toBeVisible({ timeout: 30_000 });
    await expect(toolbar).toBeVisible();
  });

  await test.step("W6: free-orbit origin — enter, walk, Esc, exact pose restore", async () => {
    await expect(walkToggle).toBeVisible();
    await settle();
    const captureF0 = await capturePng(page);
    expect(captureF0.length, "capture F0 must carry real PNG bytes").toBeGreaterThan(1_000);
    // EBATT-385 Sprint 3: a read at every capture point, so each opacity joins
    // the pixel number it explains. page.evaluate does NOT render under
    // frameloop:"demand" (World.tsx:101), so a read cannot manufacture the
    // frames §5.1 row 4 counts. F0 is the pre-entry reference for rows 5/6.
    await probeAt("F0");
    // EBATT-382 B1 — the renderer's own noise floor: a second capture of the
    // SAME, unentered scene. F0 stays the assertion's untouched reference.
    await diagSettle();
    const captureB1 = await capturePng(page);
    await probeAt("B1"); // corroboration — the noise-floor point
    // EBATT-382 Sprint 3b M1 — dNoWalk, the no-movement control and the DECISIVE
    // measurement (plan §3/§4). Enter walk-through, Escape immediately, NO KeyW:
    // the camera provably never moves, so any residual here comes from the
    // enter/exit CYCLE (remount, annotation re-mount, controls swap), NOT from
    // pose imprecision. C0 reuses captureF0. Known coupling (test-plan §"Sprint
    // 3b"): this cycle precedes the measured leg, so iff dNoWalk is large — which
    // IS arm C-cycle — d1 may drift off the 1294 Sprints 1 and 3 reported.
    await walkToggle.click();
    await expect(hud).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(hud).toHaveCount(0);
    await diagSettle();
    const captureC1 = await capturePng(page);
    await probeAt("C1"); // corroboration — after the no-walk enter/exit cycle
    const noWalkGeometry = await diffGeometry(page, captureF0, captureC1);
    const dNoWalk = noWalkGeometry.count;
    // No preset is active post-generate: entering from perspective saves the
    // exact pose (savedPoseRef); no Canvas remount on this leg.
    await walkToggle.click();
    await expect(hud).toBeVisible();
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(WALK_HOLD_MS);
    await page.keyboard.up("KeyW");
    // EBATT-382 F_in — the negative control, captured while the mode is still
    // ACTIVE. A bare capturePng: no decode work while walk-through holds the camera.
    const captureFin = await capturePng(page);
    // Read while the mode is STILL ACTIVE: the only point that can show the
    // probe ever observed the transparent state at all (guards gap G2).
    await probeAt("Fin");
    await page.keyboard.press("Escape");
    await expect(hud).toHaveCount(0);
    // Plan D3: captureFin is taken BEFORE Escape, so renders@F1 - renders@Fin
    // spans the exit transition itself. This read — after the DOM reflects the
    // exit — makes renders@F1 - renders@exit the literal quantity §5.1 row 4
    // names ("renders between exit and F1").
    await probeAt("exit");
    await settle();
    const captureF1 = await capturePng(page);
    await probeAt("F1"); // THE verdict point
    // EBATT-382 F2 — one further settle beyond F1: does the residual clear?
    await diagSettle();
    const captureF2 = await capturePng(page);
    const pF2 = await probeAt("F2"); // does one more settle clear it?
    // Measure and classify BEFORE the assertion below, so the line lands in
    // this result's stdout whether or not W6 fails. d1 is geometry.count — the
    // same comparison the assertion makes, at the same tolerance, from the
    // same pass (so no fourth diffPixels call is needed for it).
    const geometry = await diffGeometry(page, captureF0, captureF1);
    const d2 = await diffPixels(page, captureF0, captureF2);
    // EBATT-382 Sprint 3b M2 — d12 asks whether F1 and F2 agree with EACH OTHER
    // (d2 only shows F2 sits as far from F0 as F1 does): a settled-wrong frame
    // versus a still-animating one.
    const d12 = await diffPixels(page, captureF1, captureF2);
    const baseNoise = await diffPixels(page, captureF0, captureB1);
    const neg = await diffPixels(page, captureF0, captureFin);
    const brShare = bottomRightShare(geometry);
    const arm = classifyArm({
      d1: geometry.count,
      d2,
      base: baseNoise,
      neg,
      brShare,
      threshold: PIXEL_DIFF_MIN,
    });
    // `console.log` is deliberate: the ban targets PRODUCTION code and this is
    // Playwright test code (deadline-probe.ts:16, :299 precedent). It is the
    // only path into the parsed artifact's result.stdout (spec §4.1).
    console.log(
      formatPoseRestoreMarker({
        spec: "walkthrough",
        leg: "W6",
        arm,
        d1: geometry.count,
        d2,
        base: baseNoise,
        neg,
        brShare,
        geometry,
      }),
    );
    // EBATT-382 Sprint 3b M3, REDUCED per the plan §5 cut order (200-line cap):
    // full-frame F0/F1 attachments rather than the specified bbox crops. The
    // marker carries the bbox, so the region is still locatable — and a human
    // can crop it themselves. Report-side only; asserts nothing.
    await testInfo.attach("residual-F0.png", {
      body: pngBytes(captureF0),
      contentType: "image/png",
    });
    await testInfo.attach("residual-F1.png", {
      body: pngBytes(captureF1),
      contentType: "image/png",
    });
    console.log(
      formatResidualMarker({
        spec: "walkthrough",
        leg: "W6",
        arm: classifyResidual({ dNoWalk, d12, neg, threshold: PIXEL_DIFF_MIN }),
        dNoWalk,
        d12,
        d1: geometry.count,
        neg,
        bboxNoWalk: noWalkGeometry.bbox,
      }),
    );
    // EBATT-385 Sprint 3, I4 — the positive control on the
    // render → drawing-buffer → toDataURL → decode → diff chain, proven live IN
    // THIS RUN through the app's own input path (the probe is read-only, so no
    // mutation affordance exists or is wanted — spec §9, risk R6).
    // PLACEMENT (plan D1): spec §5.3 says "after the W6 assertion's capture
    // set"; taken as after the ASSERTION it would never execute, since row 8
    // aborts there — which is why W2-W5 have never run. So it sits after the
    // capture set and BEFORE the deadline.measure below. That keeps the stated
    // intent: the assertion recomputes its diff from captureF0/captureF1, PNG
    // data-URL strings already in memory, which nothing done to the live scene
    // here can reach.
    // diagSettle, NOT settle (plan D2): settle() emits row8.settle.${n} and
    // renumbering those records would break EBATT-375/381's attribution.
    // D4 pointer-lock hygiene: the mode has been off since the Escape above, so
    // a canvas drag is safe here and only here.
    // `dragged` is load-bearing, not defensive noise: boundingBox() returns null
    // for a detached/zero-size element, and a skipped drag yields dOrbit ~ 0 with
    // a renders delta of 0 — bit-identical to reading-rule step 4's predicate,
    // which names §5.1 row 3 ("render/capture chain is dead") and pre-commits
    // Sprint 4 to `blocked` + an instrument-rework split. Recording the skip makes
    // gap G4 separable from row 3 (verdict doc, step 3b).
    const box = await canvas.boundingBox();
    const dragged = box !== null;
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width / 2 + 120,
        box.y + box.height / 2,
        { steps: 12 },
      );
      await page.mouse.up();
    }
    await diagSettle();
    const captureI4 = await capturePng(page);
    const dOrbit = await diffPixels(page, captureF2, captureI4);
    const pOrbit = await probeAt("orbit");
    // Plan D4: a test-local line, not a formatTransparencyMarker field —
    // the marker has no pixel-diff field and adding one would change the
    // grammar Sprint 4 parses.
    console.log(
      `[TRANSPARENCY_ORBIT] spec=walkthrough leg=W6 at=orbit dOrbit=${dOrbit} ` +
        `threshold=${PIXEL_DIFF_MIN} renders=${pOrbit.renders - pF2.renders} ` +
        `drag=${dragged ? "performed" : "skipped"}`,
    );
    // expect.soft, NOT expect, is load-bearing: a hard assertion here would
    // abort the test BEFORE the W6 assertion whenever the control fails,
    // changing which assertion row 8 fails on and breaking the §8.A(C)
    // requirement that row 8 stay red for the SAME assertion. Soft records the
    // failure without stealing the abort.
    expect
      .soft(
        dOrbit,
        "I4: a real canvas drag must move the rendered pixels (positive control)",
      )
      .toBeGreaterThan(PIXEL_DIFF_MIN);
    // EBATT-375 Sprint 4 (spec §2.1 UNVERIFIED): which of the two pose-restore
    // assertions actually fires is the open question. An `expired` record on
    // exactly one of row8.poseRestore.W6 / .W5 answers it machine-readably.
    //
    // The wrap encloses the ASSERTION ONLY — never the preceding settle() or
    // capturePng. Enclosing settle() would nest `measure` inside `measure`, and
    // startLagSampler RESETS the in-page paints counter on entry, so the outer
    // record's `paints` would silently cover only the tail.
    //
    // `budgetMs` is SETTLE_MS, NOT PIXEL_DIFF_MIN: DeadlineRecord.budgetMs is in
    // MILLISECONDS (deadline-probe.ts:77) and Sprint 6 feeds it into `B / F_sat
    // < 2`; a pixel count there would be a units error. `elapsedMs` (the
    // diffPixels compute time) and `lag` (the sampler resets at entry, so expect
    // samples: 0) are NOT load-bearing on these two records — row 8's
    // B/E/P_n/L_p95 come from the row8.settle.* records.
    await deadline.measure("row8.poseRestore.W6", SETTLE_MS, async () => {
      expect(
        await diffPixels(page, captureF0, captureF1),
        "exit from a free-orbit origin must restore the exact pre-entry pose (spec W6)",
      ).toBeLessThan(PIXEL_DIFF_MIN);
    });
  });

  let captureP0 = "";

  await test.step("W2: Plan preset origin — enter walk-through across the remount", async () => {
    await planBtn.click();
    await expect(planBtn).toHaveClass(/bg-emerald-600/);
    await expect(canvas).toBeVisible({ timeout: 15_000 }); // ortho Canvas remount
    await settle();
    captureP0 = await capturePng(page);
    expect(captureP0.length, "capture P0 must carry real PNG bytes").toBeGreaterThan(1_000);
    await walkToggle.click();
    await expect(canvas).toBeVisible({ timeout: 15_000 }); // perspective remount
    await expect(hud).toBeVisible();
    await expect(walkToggle).toHaveAttribute("aria-pressed", "true");
    await expect(walkToggle).toHaveClass(/bg-violet-600/);
  });

  await test.step("W3: KeyW hold renders movement into the capture bytes", async () => {
    await settle();
    const captureM0 = await capturePng(page);
    await page.keyboard.down("KeyW");
    await page.waitForTimeout(WALK_HOLD_MS);
    await page.keyboard.up("KeyW");
    await settle();
    const captureM1 = await capturePng(page);
    expect(
      await diffPixels(page, captureM0, captureM1),
      "a 500 ms forward walk must shift the rendered view beyond the floor (spec W3)",
    ).toBeGreaterThan(PIXEL_DIFF_MIN);
  });

  await test.step("W4: Escape exits — HUD detached, toggle inactive", async () => {
    await page.keyboard.press("Escape");
    await expect(hud).toHaveCount(0);
    await expect(walkToggle).toHaveAttribute("aria-pressed", "false");
  });

  await test.step("W5: Plan preset restored — state and view", async () => {
    await expect(planBtn).toHaveClass(/bg-emerald-600/);
    await expect(canvas).toBeVisible({ timeout: 15_000 }); // ortho remount again
    await settle();
    const captureP1 = await capturePng(page);
    // EBATT-375 Sprint 4: the second half of the §2.1 discriminator — see the
    // W6 wrap above for why the budget is SETTLE_MS and why only `outcome` on
    // these two records is load-bearing.
    await deadline.measure("row8.poseRestore.W5", SETTLE_MS, async () => {
      expect(
        await diffPixels(page, captureP0, captureP1),
        "exit must re-apply the Plan preset canonically across the remount (spec W5, §2.2)",
      ).toBeLessThan(PIXEL_DIFF_MIN);
    });
  });
});
