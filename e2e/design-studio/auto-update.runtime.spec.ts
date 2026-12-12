/**
 * EBATT-294 §8.A runtime acceptance (Sprint 4) — R1–R4 against a REAL Workers
 * runtime with a REAL optimizer: no `page.route` mock on
 * `POST /api/v1/spatial/optimize`.
 *
 * EBATT-791 split the single row into two `test()` calls so the runner-capability
 * gate covers ONLY the deadline that needs a GPU-class renderer:
 *
 *   [S4-A] — UNGATED, runs on a software renderer:
 *   R1 — default-OFF discipline: fresh load → switch aria-checked="false";
 *        editing Battery Count fires ZERO optimize POSTs.
 *   R2 — manual baseline: "Generate Layout" → one optimize POST returning 2xx
 *        (a 500 is the drawings-500 class); canvas visible; canvas-identity
 *        probe stored.
 *   R4 — persistence: reload → switch aria-checked="true" (real-origin
 *        localStorage round-trip).
 *
 *   [S4-A-R3] — GPU-GATED on E2E_GPU_INTERACTIVE_CAPABLE (EBATT-769):
 *   R3 — the P1 gate: toggle ON, settle the toggle-on refresh, then one edit →
 *        an optimize POST completes 2xx within 2000 ms, total exactly 1,
 *        in-flight never >1; the canvas NODE is the same object (no remount →
 *        no camera reset, spec §2.1); the placeholder never re-appeared.
 *        Burst: three rapid edits ≤200 ms apart → settled total ≤2 (the
 *        exactly-1 collapse is pinned deterministically by unit test T7).
 *
 * Prerequisites (tester — mirrors EBATT-269's):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the R2/R3 optimize POSTs are 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — the ebatt.ai `routes` binding makes wrangler dev present Host/Origin
 * as http://ebatt.ai; `npm run preview:local` avoids it — see
 * scripts/verify-design-studio-runtime.ts header); the browser-free probe
 * carries the deterministic §8.A verdict there. This spec is fully meaningful
 * on a production-shaped origin (CI best-effort step / staging preview).
 *
 * This spec MUST NOT run against the default `next dev` config — it would
 * 503 on the missing cloudflare-context and prove nothing. Both tests therefore
 * self-skip unless the Workers-runtime config ran them (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is provided.
 */
// EBATT-375 Sprint 3: importing `test` from the composed fixture IS the opt-in
// mechanism (ebatt-354-a2-cluster-probe.runtime.spec.ts:45 precedent) — it
// attaches BOTH the EBATT-354 event recorder and this item's deadline recorder.
// `Request` moves to a type-only import: the fixture module re-exports only
// `expect`, and `Request` is used here solely as a type.
// EBATT-381 Sprint 3 moved the base one tier up to the scene-attribution
// fixture, which EXTENDS the deadline one — both recorders stay attached and
// row 1 also records attribution, passively. No assertion, budget, locator or
// title changed; the row must stay red.
// EBATT-769 (#698, owner ruling M of 2026-11-23): capability-gated on
// E2E_GPU_INTERACTIVE_CAPABLE, as EBATT-390 gated rows 4, 6 and 8. With the var set the
// row runs exactly as before; no assertion, budget, locator or title changed.
// EBATT-791: that gate now sits in the `[S4-A-R3]` test only — it covers R3's
// 2000 ms deadline and nothing else — so `[S4-A]` (R1, R2, R4) runs ungated.
// No assertion, deadline, locator, wait or skip reason changed.
import type { Page, Request } from "@playwright/test";
import { test, expect } from "../fixtures/scene-attribution.fixture";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
/** RoomLayout3DClient's no-scene placeholder — R3 must never see it return. */
const PLACEHOLDER_TEXT = "Enter room and battery dimensions";

function isOptimizePost(req: Request): boolean {
  return (
    req.method() === "POST" && new URL(req.url()).pathname === OPTIMIZE_PATH
  );
}

/**
 * Forge the seeded user session, load /design-studio and activate the Design
 * sidebar tab. The optimize POST resolves the opaque seeded cookie via
 * getSession() against the seeded user_sessions row — no signing, no cloud
 * credentials. /design-studio itself is not auth-gated.
 */
async function openStudio(
  page: Page,
  baseURL: string | undefined,
): Promise<void> {
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }
  await page.context().addCookies([
    {
      name: SESSION_CONFIG.COOKIE_NAME,
      value: FIXTURE.sessionId,
      url: baseURL,
    },
  ]);
  await page.goto("/design-studio");
  // Defensively ensure the Design sidebar tab is active (it is the default;
  // mirrors 05-studio.e2e.ts).
  // exact:true is load-bearing (EBATT-358): the default substring +
  // case-insensitive name match also hits "Design Room"
  // (RoomLayout3DClient.tsx:660) and, once authenticated, "Account menu for
  // e2e-design-studio@ebatt.ai" (AccountMenu.tsx:87 — the seeded email
  // contains "design"), so the bare locator resolves to 2-3 elements and
  // isVisible() throws in strict mode.
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) {
    await designTab.click();
  }
}

/**
 * R2's wait for the manual optimize response. Deliberately duplicated with
 * `[S4-A-R3]`'s own `waitForOptimizeResponse` closure rather than shared: the
 * pinned guard `green-board-skip-budget.test.ts` matches the byte-literal
 * `waitForOptimizeResponse(2_000)`, which only holds while that name is a
 * one-argument closure inside the gated test. The predicate below is verbatim
 * what that closure uses.
 */
function waitForManualOptimize(
  page: Page,
  timeout: number,
): Promise<{ status(): number }> {
  return page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      new URL(resp.url()).pathname === OPTIMIZE_PATH,
    { timeout },
  );
}

/**
 * R2's manual baseline, so `[S4-A-R3]` can establish its own prerequisites.
 * Assertions, waits and the canvas probe are unchanged from the pre-split R2.
 */
async function generateLayout(page: Page): Promise<void> {
  const manualResponse = waitForManualOptimize(page, 30_000);
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const resp = await manualResponse;
  expect(
    resp.status(),
    `manual optimize POST returned ${resp.status()} (expected 2xx). A 500 ` +
      `is the drawings-500 regression — capture the response body and the ` +
      `spatial_optimize_error log and reject to builder.`,
  ).toBeGreaterThanOrEqual(200);
  expect(resp.status()).toBeLessThan(300);
  await expect(page.locator("canvas").first()).toBeVisible({
    timeout: 30_000,
  });
  // Canvas-identity probe: a remount (the only camera-reset vector reachable
  // without touching the view toolbar) would swap the DOM node.
  await page.evaluate(() => {
    (
      window as unknown as { __ebattCanvasProbe?: Element | null }
    ).__ebattCanvasProbe = document.querySelector("canvas");
  });
}

test("[S4-A] auto-update R1, R2 and R4 against the live Worker runtime — default-OFF, manual 2xx, persistence", async ({
  page,
  baseURL,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  test.setTimeout(120_000);

  const autoUpdateSwitch = page.getByRole("switch", { name: "Auto-update" });
  // DesignNumberField renders a bare sibling <label> with no htmlFor/id
  // association (DesignFormPanel.tsx), so getByLabel() would silently resolve
  // nothing — the adjacent-sibling CSS locator is the working form.
  const batteryCountInput = page.locator(
    'label:text-is("Battery Count") + input',
  );

  let optimizePosts = 0;
  page.on("request", (req) => {
    if (isOptimizePost(req)) optimizePosts += 1;
  });

  await openStudio(page, baseURL);

  await test.step("R1: default-OFF — an edit fires zero optimize POSTs", async () => {
    await expect(autoUpdateSwitch).toHaveAttribute("aria-checked", "false");
    await batteryCountInput.fill("9");
    await page.waitForTimeout(1500);
    expect(
      optimizePosts,
      "no optimize POST may fire while the toggle is OFF",
    ).toBe(0);
  });

  await test.step("R2: manual baseline — Generate Layout returns 2xx on the Workers runtime", async () => {
    await generateLayout(page);
  });

  await test.step("R4: persistence — reload restores aria-checked=true", async () => {
    // Before the split R3's toggle-on left the switch on. This test now owns it.
    await autoUpdateSwitch.click();
    await expect(autoUpdateSwitch).toHaveAttribute("aria-checked", "true");
    await page.reload();
    // exact:true is load-bearing (EBATT-358) — see openStudio.
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) {
      await designTab.click();
    }
    await expect(autoUpdateSwitch).toHaveAttribute("aria-checked", "true");
  });
});

test("[S4-A-R3] auto-update R3 against the live Worker runtime — one 2 s camera-preserving auto refresh", async ({
  page,
  baseURL,
  deadline,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  test.skip(
    !process.env.E2E_GPU_INTERACTIVE_CAPABLE,
    "Runner-capability gate (EBATT-769, #698; #654 closed 2026-11-20, stall attributed to the " +
      "runner): R3's 2000 ms auto-refresh deadline expires on a software renderer. Measured on the " +
      "self-hosted runner at nightly run 45068472569: row1.autoRefreshResponse expired at 2005 ms, " +
      "driftP95Ms 984.7; 13 of 17 runs 2026-11-16..22 missed the deadline (ANGLE/SwiftShader, CPU " +
      "rasterisation, no GPU). Set E2E_GPU_INTERACTIVE_CAPABLE=1 on a GPU-class runner.",
  );
  test.setTimeout(120_000);

  const autoUpdateSwitch = page.getByRole("switch", { name: "Auto-update" });
  // DesignNumberField renders a bare sibling <label> with no htmlFor/id
  // association (DesignFormPanel.tsx), so getByLabel() would silently resolve
  // nothing — the adjacent-sibling CSS locator is the working form.
  const batteryCountInput = page.locator(
    'label:text-is("Battery Count") + input',
  );

  // Request accounting for the optimize POST. The in-flight counter decrements
  // on BOTH requestfinished and requestfailed — the auto path's latest-wins
  // AbortController surfaces client aborts as requestfailed.
  let total = 0;
  let inFlight = 0;
  let maxInFlight = 0;
  page.on("request", (req) => {
    if (isOptimizePost(req)) {
      total += 1;
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
    }
  });
  const onSettled = (req: Request): void => {
    if (isOptimizePost(req)) inFlight -= 1;
  };
  page.on("requestfinished", onSettled);
  page.on("requestfailed", onSettled);
  const resetCounters = (): void => {
    total = 0;
    maxInFlight = inFlight;
  };

  const waitForOptimizeResponse = (
    timeout: number,
  ): Promise<{ status(): number }> =>
    page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout },
    );

  await openStudio(page, baseURL);
  // EBATT-791 amendment 1: R3 measured a 9-battery scene before the split
  // (the pre-split R1 filled this field), so re-establish it here.
  await batteryCountInput.fill("9");
  await page.waitForTimeout(1500);
  await generateLayout(page);

  await test.step("R3: P1 gate — one 2xx auto refresh ≤2 s, camera preserved, in-flight ≤1", async () => {
    // Toggling ON with a result present schedules exactly one refresh (the
    // auto effect re-runs on the autoUpdate dep, spec §4.2) — settle it first.
    const toggleRefresh = waitForOptimizeResponse(10_000);
    await autoUpdateSwitch.click();
    await expect(autoUpdateSwitch).toHaveAttribute("aria-checked", "true");
    await toggleRefresh;
    await page.waitForTimeout(250);
    resetCounters();

    // The settled edit: one auto POST must complete 2xx within 2000 ms
    // (600 ms debounce + optimize round-trip — the PRD §9 P1 budget).
    // EBATT-375 Sprint 3: the deadline under measurement. The listener is still
    // registered BEFORE the fill (moving the fill ahead would introduce a
    // lost-response race that does not exist today), and the 2 000 ms budget is
    // unchanged — this sprint measures, it does not recalibrate. `measure`
    // re-throws, so the expects below are reached on the met path and skipped on
    // the expired path, exactly as before.
    const resp = await deadline.measure("row1.autoRefreshResponse", 2_000, async () => {
      const autoResponse = waitForOptimizeResponse(2_000);
      await batteryCountInput.fill("12");
      return autoResponse;
    });
    expect(resp.status()).toBeGreaterThanOrEqual(200);
    expect(resp.status()).toBeLessThan(300);
    await page.waitForTimeout(250);
    expect(total, "exactly one optimize POST per settled edit").toBe(1);
    expect(
      maxInFlight,
      "in-flight optimize requests must never exceed 1",
    ).toBeLessThanOrEqual(1);

    const sameCanvasNode = await page.evaluate(
      () =>
        (window as unknown as { __ebattCanvasProbe?: Element | null })
          .__ebattCanvasProbe === document.querySelector("canvas"),
    );
    expect(
      sameCanvasNode,
      "the canvas DOM node must survive the auto refresh — a swap means a " +
        "remount and therefore a camera reset (spec §2.1)",
    ).toBe(true);
    await expect(page.getByText(PLACEHOLDER_TEXT)).toHaveCount(0);

    // Burst: three rapid edits ≤200 ms apart. On a real network the abort
    // window makes exactly-1 timing-sensitive; ≤2 with in-flight ≤1 is the
    // honest hard bound (unit T7 pins the exactly-1 collapse).
    resetCounters();
    await batteryCountInput.fill("10");
    await page.waitForTimeout(150);
    await batteryCountInput.fill("11");
    await page.waitForTimeout(150);
    await batteryCountInput.fill("13");
    await page.waitForTimeout(3_000);
    expect(total, "burst must collapse to at most 2 requests").toBeLessThanOrEqual(2);
    expect(total, "burst must produce at least one refresh").toBeGreaterThanOrEqual(1);
    expect(maxInFlight, "burst in-flight must never exceed 1").toBeLessThanOrEqual(1);
  });
});
