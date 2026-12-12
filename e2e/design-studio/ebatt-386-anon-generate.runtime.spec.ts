/**
 * EBATT-386 §8.A runtime acceptance (Sprint 4) — the SIGNED-OUT Design Studio
 * leg, proven in a real browser against a real Workers runtime.
 *
 * Sprints 1-2 opened POST /api/v1/spatial/optimize to anonymous callers and
 * metered it; sprint 3 fixed the UI copy. Every proof so far has been either a
 * vitest mock or a browser-free `fetch` probe
 * (scripts/verify-ebatt-386-anon-optimize-runtime.ts). Neither can answer the
 * question the spec actually asks — does a signed-out visitor SEE a layout? A
 * 200 on the wire with a blank canvas is the drawings-500 failure shape (#304)
 * wearing a different hat.
 *
 *   A1 — a fresh context with NO session cookie clicks Generate Layout and the
 *        optimize POST answers 200. This request returned 401 in every
 *        configuration before EBATT-386 (spec §Problem).
 *   A2 — the scene canvas mounts and has a bounding box. It renders only once
 *        `effectiveScene` exists (RoomLayout3DClient.tsx:977), so its presence
 *        is itself evidence the response was consumed, not just received.
 *   A3 — PIXEL EVIDENCE. A downscaled 2D readback counts SATURATED pixels in
 *        the canvas. This is the assertion that separates "the API answered"
 *        from "the user saw something".
 *   A4 — the exhaustion copy: after the whole allowance is spent in ONE
 *        context, the next click shows "You have used your N free layouts.
 *        Sign in to continue." with a working /auth/login link — and never
 *        "Session expired", which a visitor who never had a session cannot
 *        have suffered (spec §Sprint 3).
 *
 * Each assertion is its own `test()`: Playwright gives every test a fresh
 * BrowserContext → fresh cookie jar → fresh `ebatt_anon_sid` → its own budget,
 * so A1-A3 cannot starve each other or A4 (the R-5 reasoning at
 * e2e/ebatt-363-anon-quota.runtime.spec.ts:24-26).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL) — a `next dev` run cannot populate
 * `__cloudflare-context__` and proves nothing. Auto-discovered by that config's
 * `**\/*.runtime.spec.ts` glob; NOT added to scripts/rebaseline-runtime-registry.ts,
 * so the 26-row runtime summary is unchanged (the EBATT-378/383 treatment).
 * It runs NON-BLOCKING in e2e-runtime-acceptance.yml (the Playwright step ends
 * in `|| true`).
 *
 * HONEST STATUS AT AUTHORING TIME: this file has NEVER been executed, on any
 * runtime, by any agent. Standing up a preview is a full opennextjs-cloudflare
 * build and the browser suite's observed CI wall-clock is 21-26 min, which does
 * not fit an agent dispatch window (the #333 false-halt pattern). It compiles
 * and it mirrors two proven idioms — that is not "it passes". Its first real
 * execution is the push-to-`main` run of e2e-runtime-acceptance.yml after this
 * PR merges: that workflow's `on.pull_request.paths` is a hand-maintained
 * per-file allowlist which this file is NOT in (adding it needs a PAT with
 * `workflow` scope, which the pipeline lacks), while its `push: branches:[main]`
 * trigger carries no paths filter. Read the numbers there, not here.
 */
import { test, expect, type Page, type Response } from "@playwright/test";
// Relative, not "@/": no e2e spec relies on the tsconfig path alias
// (drag-edit.runtime.spec.ts:44-46). The allowance is READ, never restated —
// `spatial: 3` is a placeholder the spec invites the operator to change
// (ADDENDUM 1 CORRECTION B item 3).
import { ANON_CALC_FREE_USES_BY_SCOPE } from "../../src/lib/quota/anon-calc-quota";
// EBATT-BUGFIX-632 (#632): the shared bounded poll for the scene canvas' box, extracted
// from ebatt-383-stall-bucket.runtime.spec.ts. See e2e/fixtures/scene-box.ts.
import { readSceneBox } from "../fixtures/scene-box";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** The consolidated studio surface. /room-layout-3d is a pure redirect to it
 *  (src/app/room-layout-3d/page.tsx:28) — go straight to the destination. */
const STUDIO_URL = "/design-studio";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";

/** Free anonymous layouts. Derived, so changing the allowance changes A4's
 *  loop and its expected copy with no edit here. */
const LIMIT = ANON_CALC_FREE_USES_BY_SCOPE.spatial;

/**
 * A pixel counts as "drawn geometry" when its channel spread
 * (max(r,g,b) - min(r,g,b)) exceeds this. Read the palette honestly before
 * trusting the number:
 *
 *   - The colours that clear 40 are all CONDITIONAL, not guaranteed to be in
 *     frame: #2563eb (198) and #16a34a (141) are clearance annotations
 *     (ClearanceAnnotations.tsx:57,78,100), #16a34a/#dc2626 (141/182) are the
 *     drag valid/invalid states (CabinetDragControls.tsx:27-28), #1e3a5f (65)
 *     is the charger role and #7f1d1d (98) the non-compliant state
 *     (SpatialCabinet.tsx:22,24).
 *   - The COMPLIANT cabinet — i.e. the dominant geometry of exactly the scene
 *     A3 expects — is DEFAULT_COLOR #1b1b1d (SpatialCabinet.tsx:23), spread 2.
 *     It does NOT clear the threshold on its own. A3 therefore leans on
 *     lighting/shading spread and on whichever conditional colours the scene
 *     happens to draw, not on the cabinets' base colour.
 *   - A near-threshold band sits just UNDER the cut and is unconditional room
 *     chrome: #94a3b8 (36) wall labels, #334155 (34) walls, #1e293b (29) floor
 *     (RoomEnvelope.tsx:14,24,30). 40 is chosen to sit above these; it has ~4
 *     points of headroom over #94a3b8, so shading on the wall labels could in
 *     principle cross it.
 *
 * The <Canvas> declares no background, so anything the renderer did not draw
 * reads back fully transparent (spread 0) rather than as a colour that might
 * accidentally qualify — which is what keeps the blank-canvas defect at 0.
 *
 * This value is REASONED, not measured. The first post-merge CI run supplies
 * the measurement; retune from that observation, per plan §F2 — not from a
 * further reading of the palette.
 */
const CHANNEL_SPREAD_THRESHOLD = 40;

/** Square readback size — 240x240 = 57 600 sampled pixels. */
const SAMPLE_SIZE = 240;

/**
 * Minimum saturated pixels for A3 to pass — 500, i.e. ~0.87% of the sample.
 *
 * NOT ~13 000 (the spec's *observed* healthy signed-in figure) and not an
 * equality: scene nondeterminism is explicitly out of scope for EBATT-386
 * (#578), so a threshold near the observed value would go red for reasons this
 * spec does not own. 500 sits two orders of magnitude above the defect value
 * (0 — a blank canvas) and more than an order of magnitude below the healthy
 * observation, so it discriminates the reported bug without importing #578's
 * variance. The observed count is always logged so drift toward the floor is
 * visible in CI rather than silent.
 */
const SATURATED_FLOOR = 500;

interface CanvasSample {
  /** Pixels whose channel spread exceeds CHANNEL_SPREAD_THRESHOLD. */
  saturated: number;
  /** Pixels with any alpha at all — separates "blank" from "drawn but grey". */
  opaque: number;
  /** Total pixels inspected, or -1 when the readback itself could not run. */
  sampled: number;
}

/** Returned when there is no canvas or no 2D context: harness broken, NOT
 *  feature broken. Callers must distinguish the two (plan §Phase 2 A3). */
const HARNESS_FAILURE = -1;

/**
 * Downscaled 2D readback of the first canvas. `preserveDrawingBuffer: true` is
 * set on the studio's <Canvas> (BatterySceneCanvas.tsx:206), which is what
 * makes `drawImage` off a WebGL canvas return real pixels instead of a blank
 * frame. Modelled on countPixelsNear (drag-edit.runtime.spec.ts:63-95), but
 * with a saturation predicate rather than a colour-family match: this spec
 * asks "was ANYTHING drawn?", not "was this particular ghost drawn?".
 */
function sampleCanvas(page: Page): Promise<CanvasSample> {
  return page.evaluate(
    ({ size, spread }) => {
      const src = document.querySelector("canvas");
      if (!src) return { saturated: -1, opaque: -1, sampled: -1 };
      const scratch = document.createElement("canvas");
      scratch.width = size;
      scratch.height = size;
      const ctx = scratch.getContext("2d");
      if (!ctx) return { saturated: -1, opaque: -1, sampled: -1 };
      ctx.drawImage(src, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      let saturated = 0;
      let opaque = 0;
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        if (data[i + 3] > 0) opaque += 1;
        if (Math.max(r, g, b) - Math.min(r, g, b) > spread) saturated += 1;
      }
      return { saturated, opaque, sampled: size * size };
    },
    { size: SAMPLE_SIZE, spread: CHANNEL_SPREAD_THRESHOLD },
  );
}

/** Wait for the next optimize POST to answer; null when it never does. */
function waitForOptimize(page: Page, timeout: number): Promise<Response> {
  return page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      new URL(resp.url()).pathname === OPTIMIZE_PATH,
    { timeout },
  );
}

/** Click Generate Layout; return the optimize status (null = never answered). */
async function generate(page: Page, timeout = 60_000): Promise<number | null> {
  const button = page.getByRole("button", { name: "Generate Layout" });
  await expect(button).toBeEnabled({ timeout: 30_000 });
  const respPromise = waitForOptimize(page, timeout);
  await button.click();
  try {
    return (await respPromise).status();
  } catch {
    return null;
  }
}

/**
 * Land on the studio as an ANONYMOUS visitor. No `context.addCookies` — the
 * absence of the session-forging call at drag-edit.runtime.spec.ts:119-122 is
 * the entire point of this file, so it is spelled out rather than implied.
 */
async function gotoStudioAnonymously(page: Page): Promise<void> {
  const resp = await page.goto(STUDIO_URL);
  expect(resp, `GET ${STUDIO_URL} returned no response`).not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `GET ${STUDIO_URL} returned ${resp!.status()} (expected 2xx/3xx)`,
  ).toBe(true);
  // Design/Safety rail. `exact` is load-bearing (EBATT-358): a substring match
  // would also hit the "Design Room" mode toggle (RoomLayout3DClient.tsx:697).
  // Both default to design already; this is belt-and-braces for a deep link.
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

/**
 * A 403 here is the wrangler-route Host/Origin simulation, not a code failure:
 * under a plain `npm run preview` the ebatt.ai `routes` binding rewrites the
 * browser's Origin to http://ebatt.ai, which auth-middleware.ts:99-104 rejects
 * for anonymous callers too (authenticateRequestAllowAnon propagates hard
 * failures verbatim). `npm run preview:local` — what playwright.preview.config.ts
 * actually starts — avoids it. 401 is NOT excused: that is the defect.
 */
function skipIfOriginSimulated(status: number | null): void {
  test.skip(
    status === 403,
    "optimize POST returned 403 — the ebatt.ai routes-binding Host/Origin " +
      "simulation under plain `npm run preview` (No-Smoke/iwo-dbos-stack#46), " +
      "not an auth failure. Run `npm run preview:local`. The browser-free probe " +
      "`npm run verify:runtime:anon-optimize` carries the deterministic verdict.",
  );
}

test("[§8.A A1] a signed-out visitor's Generate Layout returns 200, not 401", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  await gotoStudioAnonymously(page);
  const status = await generate(page);
  skipIfOriginSimulated(status);
  expect(
    status,
    `POST ${OPTIMIZE_PATH} answered ${String(status)} for an anonymous caller. ` +
      "401 means EBATT-386 sprints 1-2 regressed; null means it never answered.",
  ).toBe(200);
});

test("[§8.A A2] the scene canvas mounts for a signed-out visitor", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  await gotoStudioAnonymously(page);
  const status = await generate(page);
  skipIfOriginSimulated(status);
  expect(status).toBe(200);

  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  // R3F's <Canvas> is attached and `visible` before its first ResizeObserver
  // sizing pass, and Playwright returns null from boundingBox() for a zero-area
  // element. Measured 4/4 (#604): i=0 box=null dom w=0 h=0, i=1 box 960x590.
  // Poll for a non-zero rect instead of sampling once. This STRENGTHENS the
  // assertion — a canvas that never sizes still fails, after 30s instead of
  // instantly. Do not replace with a bare waitForTimeout; A3 only passes today
  // because it happens to sleep 2s first.
  //
  // EBATT-BUGFIX-632 (#632): the sample below now routes through the shared
  // readSceneBox helper (e2e/fixtures/scene-box.ts), so this site reads the box
  // exactly as the other four specs do. The poll here is KEPT, not redundant:
  // its 30s budget is strictly longer than the helper's ~10s (10 x 500ms plus
  // per-attempt waits), so on a pathologically slow size-up it still buys the
  // extra time, and on a healthy run it returns first and the helper then hits
  // on its first iteration at ~0ms extra cost.
  await expect
    .poll(async () => (await canvas.boundingBox())?.width ?? 0, {
      timeout: 30_000,
    })
    .toBeGreaterThan(0);
  const box = await readSceneBox(page);
  expect(box, "the scene canvas must have a bounding box").not.toBeNull();
  expect(box!.height, "canvas height").toBeGreaterThan(0);
});

test("[§8.A A3] the signed-out scene is actually DRAWN — saturated pixels above the floor", async ({
  page,
}, testInfo) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(180_000);

  await gotoStudioAnonymously(page);
  const status = await generate(page);
  skipIfOriginSimulated(status);
  expect(status).toBe(200);

  const canvas = page.locator("canvas").first();
  await expect(canvas).toBeVisible({ timeout: 60_000 });
  // One frame of settle: the canvas element mounts before R3F's first paint,
  // and preserveDrawingBuffer only preserves frames that were actually drawn.
  await page.waitForTimeout(2_000);

  const sample = await sampleCanvas(page);
  const observed = `saturated=${sample.saturated} opaque=${sample.opaque} sampled=${sample.sampled} (threshold spread>${CHANNEL_SPREAD_THRESHOLD}, floor ${SATURATED_FLOOR})`;
  console.log(`[§8.A A3] ${observed}`);
  testInfo.annotations.push({ type: "pixel-readback", description: observed });

  expect(
    sample.saturated,
    `the readback could not run (${observed}) — no canvas or no 2D context. ` +
      "This is a BROKEN HARNESS, not a broken feature: do not lower the floor, " +
      "fix the readback (plan §F2).",
  ).not.toBe(HARNESS_FAILURE);
  expect(
    sample.saturated,
    `the signed-out scene rendered ${sample.saturated} saturated pixels (${observed}). ` +
      "0 with opaque=0 is the blank-canvas defect this spec exists to catch; 0 " +
      "with opaque>0 means something painted but nothing coloured — check the " +
      "seeded signed-in control before touching this floor (plan §F2).",
  ).toBeGreaterThanOrEqual(SATURATED_FLOOR);
});

test("[§8.A A4] spending the whole allowance shows the sign-in copy, never 'Session expired'", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(300_000);

  await gotoStudioAnonymously(page);

  // Spend the budget in ONE context, so the cookie binds every call to one row.
  for (let i = 1; i <= LIMIT; i++) {
    const status = await generate(page);
    if (i === 1) skipIfOriginSimulated(status);
    expect(status, `free layout ${i} of ${LIMIT} must still be served`).toBe(200);
  }

  const refused = await generate(page);
  expect(refused, `layout ${LIMIT + 1} must be refused`).toBe(429);

  const banner = page.getByText(/You have used your \d+ free layouts\./);
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText(
    `You have used your ${LIMIT} free layouts. Sign in to continue.`,
  );
  // Scope the CTA to the banner. A page-wide `getByRole("link", {name:"Sign in"})`
  // ALSO matches the global header's own /auth/login link, which renders for
  // exactly the visitor this test simulates (CosmicHeader.tsx:196-202 /
  // LegacyHeader.tsx:119-125, both in a `hidden md:flex` container that is
  // visible at Playwright's 1280x720) — two matches, so strict mode throws
  // before the assertion runs. `banner` is the inner <span>{error}</span>
  // (Playwright's text engine returns the innermost match), and the CTA is its
  // sibling under the wrapper <div> at RoomLayout3DClient.tsx:905-914, so `..`
  // is that wrapper and cannot reach the header.
  const bannerCta = banner
    .locator("xpath=..")
    .getByRole("link", { name: "Sign in" });
  await expect(bannerCta).toHaveAttribute("href", "/auth/login");
  // A visitor who never had a session cannot have had one expire (spec §Sprint 3).
  await expect(page.getByText("Session expired")).toHaveCount(0);
});
