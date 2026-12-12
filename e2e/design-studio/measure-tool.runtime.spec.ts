/**
 * EBATT-310 §8.A runtime acceptance (Sprint 6) — the FR-304 measure-tool
 * journey B1–B6 against a REAL Workers runtime with a REAL optimizer:
 *
 *   B1 — seeded session, Generate Layout → optimize POST 2xx, canvas visible.
 *   B2 — capture A (no measurements); measure-toggle → aria-pressed="true".
 *   B3 — two floor-apron clicks (bounded ≤3-pair retry, D3/D4 hygiene) →
 *        measure-clear visible: deterministic DOM evidence a measurement exists.
 *   B4 — capture B; diff(A,B) > PIXEL_DIFF_MIN — the amber annotation drew into
 *        the screenshot byte-source (canvas.toDataURL on the preserveDrawingBuffer
 *        canvas — the exact call src/lib/3d/screenshot.ts L18 downloads).
 *   B5 — Esc → aria-pressed="false", measure-clear still visible; capture C
 *        still differs from A (annotations persist after mode exit).
 *   B6 — measure-clear click → hidden; capture D back under the threshold vs A.
 *
 * Prerequisites (tester — mirrors candidate-cards.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Run via `npm run test:e2e:runtime`, whose config boots `npm run preview:local`
 * (routes-stripped) so the in-browser optimize POST returns 2xx and B1 asserts.
 * Under a plain `npm run preview` the production `routes` binding makes wrangler
 * dev simulate Host/Origin as ebatt.ai, which 403s that POST (root cause:
 * No-Smoke/iwo-dbos-stack#46 — not a code failure; see
 * scripts/verify-design-studio-runtime.ts header); B1 keeps a SKIP-WITH-NOTE
 * guard for that (and any other non-2xx) environment, a no-op under preview:local,
 * exactly as EBATT-294/296/309 ship. The browser-free probe
 * (scripts/verify-measure-tool-runtime.ts, Sprint 5) carries the deterministic
 * §8.A verdict; this spec is fully meaningful on a production-shaped origin.
 * Self-skips unless the Workers-runtime config ran it.
 */
// EBATT-375 Sprint 4: importing `test` from the composed fixture IS the opt-in
// mechanism (auto-update.runtime.spec.ts:39-45 precedent) — it attaches BOTH the
// EBATT-354 event recorder and this item's deadline recorder. `Page`/`Response`
// move to a type-only import: the fixture module re-exports only `expect`, and
// both are used here solely as types.
//
// EBATT-378 Sprint 5 swaps that import one tier up, to `paint-timeline.fixture`.
// It extends `deadline-probe.fixture` and re-exports the same `expect`, so the
// `deadline` recorder and the EBATT-354 capture stay attached exactly as before;
// what it adds is the `paint` window recorder this sprint arms below.
import type { Page, Response } from "@playwright/test";
import { test, expect } from "../fixtures/paint-timeline.fixture";
// EBATT-BUGFIX-632 (#632): the shared bounded poll for the scene canvas' box, extracted
// from ebatt-383-stall-bucket.runtime.spec.ts. See e2e/fixtures/scene-box.ts.
import { readSceneBox } from "../fixtures/scene-box";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;

/** Differing-pixel floor for "the annotation is in the screenshot bytes": the
 *  amber line + billboarded mm label + endpoint dots span thousands of device
 *  pixels; 200 sits far above residual noise (absorbed per-channel first) and
 *  far below the real signal. B6 uses the same constant as a ceiling. */
const PIXEL_DIFF_MIN = 200;
/** Per-channel tolerance — absorbs MSAA/precision noise between captures. */
const CHANNEL_TOLERANCE = 24;
/** §2.2: a measurement set-change drives an ~800 ms invalidation burst plus a
 *  ~600 ms spring fade; captures wait this out for a settled buffer. */
const SETTLE_MS = 1400;
/** D3: floor-apron click pairs as (x,y) canvas-box fractions — the isometric
 *  framing projects open floor into the lower-central band; units project
 *  mid-canvas (the drag-edit donor grabs them at mid-height). */
const CLICK_PAIRS: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]> = [
  [[0.40, 0.72], [0.60, 0.72]],
  [[0.42, 0.66], [0.58, 0.78]],
  [[0.35, 0.75], [0.65, 0.75]],
];

/** The screenshot byte-source itself (screenshot.ts L18): toDataURL on the
 *  preserveDrawingBuffer canvas — what the toolbar camera button downloads. */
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

test("[S6-B1..B6] two clicks measure, the screenshot bytes carry it, Esc exits, Clear restores — live Worker + real optimizer", async ({
  page,
  context,
  baseURL,
  deadline,
  paint,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.skip(
    !process.env.E2E_GPU_INTERACTIVE_CAPABLE,
    "Runner-capability gate (EBATT-390): the bounded click-pair window budgets " +
      "150 ms between the two measure clicks. Measured on " +
      "github-actions/ubuntu-latest at run 31330590452: long-task p50 431 ms and " +
      "blockedMs/wallClockMs 95-98 % (ANGLE/SwiftShader, CPU rasterisation, no " +
      "GPU), so that gap falls inside a single frame and the pair cannot be " +
      "observed. See docs/test-plans/EBATT-390-runner-capability.md. Set " +
      "E2E_GPU_INTERACTIVE_CAPABLE=1 on a GPU-class runner.",
  );
  test.setTimeout(120_000);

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
    // isVisible() throws in strict mode.
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) await designTab.click();
  };

  const toggle = page.getByTestId("measure-toggle");
  const clearBtn = page.getByTestId("measure-clear");
  const chip = page.getByTestId("manual-placements-chip");
  const canvas = page.locator("canvas").first();

  /** D5: park the pointer off the canvas and let the invalidation burst +
   *  spring fade finish, so hover/preview state never contaminates a capture. */
  const settle = async (): Promise<void> => {
    await page.mouse.move(4, 4);
    await page.waitForTimeout(SETTLE_MS);
  };

  await test.step("B1: load + generate on the live Worker", async () => {
    await page.goto(STUDIO_URL);
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `optimize POST returned ${status} — expected 2xx under \`npm run preview:local\`. ` +
        `A 403 means the ebatt.ai route binding is active (plain \`npm run preview\`), which ` +
        `simulates Host/Origin as ebatt.ai (No-Smoke/iwo-dbos-stack#46; not a code failure); ` +
        `the browser-free probe (scripts/verify-measure-tool-runtime.ts) carries the verdict.`,
    );
    await expect(canvas).toBeVisible({ timeout: 30_000 });
  });

  let captureA = "";

  await test.step("B2: baseline capture, then arm measure mode", async () => {
    await expect(toggle).toBeVisible();
    await settle();
    captureA = await capturePng(page);
    expect(captureA.length, "capture A must carry real PNG bytes").toBeGreaterThan(1_000);
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  });

  await test.step("B3: two floor clicks produce a measurement (bounded pair retry)", async () => {
    // #632: poll for a laid-out canvas instead of sampling once (#604's race). B2's
    // settle() runs before the baseline capture, so this read had no guard of its own.
    const box = await readSceneBox(page);
    expect(box, "the scene canvas must have a bounding box").not.toBeNull();

    let measured = false;
    // `.entries()` only to number the labels — `pairIdx` for the EBATT-375
    // deadline record, both indices for the EBATT-378 paint records; the 3
    // pairs, the 2 clicks in each, and their order are unchanged.
    for (const [pairIdx, [p1, p2]] of CLICK_PAIRS.entries()) {
      for (const [clickIdx, [fx, fy]] of [p1, p2].entries()) {
        await page.mouse.click(box!.x + box!.width * fx, box!.y + box!.height * fy);
        // EBATT-378 Sprint 5: the 150 ms pending-point gap, ARMED. The window is
        // taken from Node's clock ONLY — `createPaintRecorder`'s `mark`
        // (e2e/fixtures/paint-timeline-recorder.ts) brackets `body()` with two
        // `Date.now()` reads and issues no in-page call of any kind. Paint counts
        // come from one read of the in-page stamp buffer at teardown, long after
        // every window has closed.
        //
        // That zero-round-trip property is the entire point. EBATT-375 Sprint 4
        // wrapped this same gap in the `deadline` recorder instead, whose two
        // bracketing in-page evaluations must each be serviced by a main thread
        // this scene stalls ~790-880 ms at a time (driftMaxMs=790.4 on the
        // clearButton record). Measured, run 30700025906 attempt 1: click 1 and
        // click 2 of pair 1 are ~1360 ms apart while the records still report
        // elapsedMs=154. That ~9x dilation of the exact gap under study is what
        // let the first click pair register a measurement, after this row had
        // been red in 11 consecutive runs — it FLIPPED THIS ROW GREEN and so
        // destroyed the measurement it was added to take. Reverted at 09d5a5b7.
        // Adding ANY in-page call inside the callback below reintroduces that
        // defect and voids every number this instrument produces (spec §2.1,
        // §4.2); it is turned red by src/__tests__/e2e/ebatt-378-row6-arm-guard.test.ts.
        //
        // The 3 000 ms `clearButton` wrap below deliberately keeps the `deadline`
        // recorder: it brackets the D3 deadline that actually expires (the row's
        // real failure mode) and its budget is ~20x the per-evaluation stall, so
        // it does not invert the semantics the way a 150 ms budget does.
        await paint.mark(
          `row6.clickGap.pair${pairIdx + 1}.click${clickIdx + 1}`,
          150,
          () => page.waitForTimeout(150), // let the pending-point state commit
        );
      }
      try {
        // EBATT-375 Sprint 4: measured PER click pair, because the D3 retry is
        // itself a candidate explanation for the expiry (spec §5 Sprint 4 case 2).
        // `measure` re-throws, so the catch below still presses Escape and
        // re-arms, and the 3 000 ms budget is unchanged.
        await deadline.measure(
          `row6.clearButton.pair${pairIdx + 1}`,
          3_000,
          () => clearBtn.waitFor({ state: "visible", timeout: 3_000 }),
        );
        measured = true;
        break;
      } catch {
        // D4: cancel any stranded pending point; Esc EXITS the mode when no
        // pending point existed — re-arm in that case.
        await page.keyboard.press("Escape");
        if ((await toggle.getAttribute("aria-pressed")) !== "true") {
          await toggle.click();
        }
      }
    }
    expect(measured, "no measurement completed within 3 bounded click-pair retries (D3)").toBe(true);

    // D4: a click that accidentally grabbed a unit (drag-to-edit is live)
    // commits a same-position override — undo exactly that, gated on the chip.
    if (await chip.isVisible()) {
      await page.keyboard.press("Control+z");
      await expect(chip).toHaveCount(0);
    }
  });

  await test.step("B4: the screenshot byte-source carries the annotation", async () => {
    await settle();
    const captureB = await capturePng(page);
    const diffAB = await diffPixels(page, captureA, captureB);
    expect(
      diffAB,
      "the amber line/label must draw into the preserveDrawingBuffer canvas",
    ).toBeGreaterThan(PIXEL_DIFF_MIN);
  });

  await test.step("B5: Esc exits the mode; annotations persist", async () => {
    await page.keyboard.press("Escape");
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect(clearBtn).toBeVisible();
    await settle();
    const captureC = await capturePng(page);
    expect(
      await diffPixels(page, captureA, captureC),
      "annotations must persist in the buffer after mode exit",
    ).toBeGreaterThan(PIXEL_DIFF_MIN);
  });

  await test.step("B6: Clear restores the baseline", async () => {
    await clearBtn.click();
    await expect(clearBtn).toHaveCount(0);
    await settle();
    const captureD = await capturePng(page);
    expect(
      await diffPixels(page, captureA, captureD),
      "clearing must return the buffer under the diff threshold vs the baseline",
    ).toBeLessThan(PIXEL_DIFF_MIN);
  });
});
