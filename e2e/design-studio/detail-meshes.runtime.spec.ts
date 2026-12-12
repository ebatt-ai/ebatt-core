/**
 * EBATT-313 §8.A browser leg (Sprint 6) — the PRD §9 phase gate on a REAL
 * Workers runtime (no page.route mocks): Presentation renders the detail
 * meshes (drawCalls delta ≥ EXPECTED_MIN_DETAIL_DRAW_CALLS) and toggling back
 * EXACTLY restores the Engineering drawCalls/triangles (the invariance
 * contract, executed). Donor: fps-baseline.runtime.spec.ts. Never reads
 * fps-baseline.json — the invariance leg needs no checked-in baseline.
 *
 * D1 (plan §3): ONE continuous session — a mid-session localStorage write
 * never switches the mounted QualityModeContext, and reload-per-leg would
 * weaken exact-equality to a cross-generation compare. addInitScript pins the
 * initial engineering mode; both switches use the live quality-toggle click +
 * aria-pressed waits (the donor-executed click-then-probe path).
 *
 * D2 (plan §3): deterministic dolly-in BEFORE all probes — terminals/links
 * LOD-drop beyond 8 m, and the default camera leaves the 5x4x3 INITIAL_FORM
 * room's cabinets 7.5–9.2 m away, straddling the cutoff. Over-dollying to
 * CameraControls' minDistance = 0.4 clamp gives a deterministic end pose with
 * every cabinet well inside 8 m; all three probes share that static camera
 * (identical frustum culling), and the dolly executes spec §2's UNVERIFIED
 * LOD-under-frameloop-demand claim.
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") imports — the donor convention (fps-baseline spec).
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
import { QUALITY_MODE_STORAGE_KEY } from "../../src/lib/3d/quality-mode";
import {
  FPS_PROBE_QUERY_PARAM,
  FPS_PROBE_WINDOW_KEY,
  FPS_SAMPLE_FRAMES,
  type FpsProbeResult,
} from "../../src/lib/3d/fps-probe";
import { awaitProbeDone } from "../fixtures/fps-probe-wait";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";

/** Spec §4.5: door panel + handle + terminals-Instances + links-Instances;
 *  shadow passes can only add. */
const EXPECTED_MIN_DETAIL_DRAW_CALLS = 4;
/** D2 dolly: over-send so the minDistance clamp defines the end pose. */
const DOLLY_WHEEL_STEPS = 12;
const DOLLY_WHEEL_DELTA = 600;
const DOLLY_SETTLE_MS = 2500;

/** One full probe run (donor's inline blocks, deduped). start() is re-entrant:
 *  it re-zeroes and sets status "running" synchronously (FpsProbe.tsx), so no
 *  stale-done race across probes.
 *
 *  `label` distinguishes probes 1/2/3 in the FPS_THROUGHPUT_MARKER lines
 *  awaitProbeDone emits (EBATT-372 Sprint 2); the wait bound is unchanged. */
async function runProbe(page: Page, label: string): Promise<FpsProbeResult> {
  await page.evaluate((key) => {
    (window as unknown as Record<string, { start(): void }>)[key].start();
  }, FPS_PROBE_WINDOW_KEY);
  await awaitProbeDone(page, "detail-meshes", label, 180_000);
  const raw = await page.evaluate(
    (key) => (window as unknown as Record<string, { result?: FpsProbeResult }>)[key].result ?? null,
    FPS_PROBE_WINDOW_KEY,
  );
  expect(raw, "probe result must be present once status === 'done'").not.toBeNull();
  return raw as FpsProbeResult;
}

test("[S6] detail meshes — presentation drawCalls delta + exact engineering restore on the live Worker runtime", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  test.skip(
    !process.env.E2E_FPS_PROBE_CAPABLE,
    "Runner-capability gate (EBATT-372 Arm B): this test needs 3 probe runs x 600 " +
      "rendered frames. Measured throughput on github-actions/ubuntu-latest is " +
      "1.148 fps (207/600 frames in 180326 ms, run 30567293129; see " +
      "docs/test-plans/EBATT-372-fps-throughput-measurement.md), so the run cannot " +
      "fit the 45-minute job cap. Set E2E_FPS_PROBE_CAPABLE=1 on a GPU-class runner.",
  );
  // Three probe runs (120 warm-up + 480 sampled frames each) on SwiftShader.
  test.setTimeout(480_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // D1: pin the initial mode BEFORE first load (no suite-level state bleed).
  await page.addInitScript(
    ([key, value]) => localStorage.setItem(key, value),
    [QUALITY_MODE_STORAGE_KEY, "engineering"] as const,
  );
  // Forge the user session (donor discipline).
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  await test.step("generate the reference scene (donor flow)", async () => {
    // Scene contract: FIXTURE project; 5x4x3 m room (INITIAL_FORM — the
    // donor's "8x6x3" comment is stale, plan D3); Battery Count 8 EXPLICIT.
    await page.goto(
      `/design-studio?projectId=${FIXTURE.projectId}&${FPS_PROBE_QUERY_PARAM}=1`,
    );
    // Defensively ensure the Design sidebar tab is active (donor pattern).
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
    // Hydration settle; adjacent-sibling locator (no htmlFor) — donor rationale.
    await page.waitForTimeout(700);
    await page.locator('label:text-is("Battery Count") + input').fill("8");

    const optimizeResponse = page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout: 30_000 },
    );
    await page.getByRole("button", { name: "Generate Layout" }).click();
    const resp = await optimizeResponse;
    expect(
      resp.status(),
      `optimize POST returned ${resp.status()} (expected 2xx — a 500 is the drawings-500 class)`,
    ).toBeGreaterThanOrEqual(200);
    expect(resp.status()).toBeLessThan(300);
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    // The probe handle exists only once the Canvas mounts (post-generation).
    await page.waitForFunction(
      (key) => Boolean((window as unknown as Record<string, unknown>)[key]),
      FPS_PROBE_WINDOW_KEY,
      { timeout: 30_000 },
    );
  });

  await test.step("D2: dolly to the minDistance clamp BEFORE all probes", async () => {
    const canvas = page.locator("canvas").first();
    await canvas.hover();
    for (let i = 0; i < DOLLY_WHEEL_STEPS; i++) {
      await page.mouse.wheel(0, -DOLLY_WHEEL_DELTA);
      await page.waitForTimeout(100);
    }
    // Camera-controls damping settles: ONE static pose for all three probes.
    await page.waitForTimeout(DOLLY_SETTLE_MS);
    await expect(canvas).toBeVisible();
  });

  const engineering1 = await test.step("probe 1: engineering baseline", async () => {
    const result = await runProbe(page, "engineering-1");
    expect(result.frameCount, "frames sampled").toBe(FPS_SAMPLE_FRAMES);
    expect(result.drawCalls, "drawCalls must be positive").toBeGreaterThan(0);
    expect(result.triangles, "triangles must be positive").toBeGreaterThan(0);
    return result;
  });

  await test.step("probe 2: presentation renders the detail meshes (delta gate)", async () => {
    const toggle = page.getByTestId("quality-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const presentation = await runProbe(page, "presentation");
    expect(
      presentation.drawCalls - engineering1.drawCalls,
      "detail drawCalls delta (door + handle + terminals + links)",
    ).toBeGreaterThanOrEqual(EXPECTED_MIN_DETAIL_DRAW_CALLS);
    await expect(page.locator("canvas").first()).toBeVisible();
  });

  await test.step("probe 3: toggling back restores the EXACT engineering scene", async () => {
    const toggle = page.getByTestId("quality-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    const engineering2 = await runProbe(page, "engineering-2");
    expect(engineering2.drawCalls, "exact drawCalls restore").toBe(engineering1.drawCalls);
    expect(engineering2.triangles, "exact triangles restore").toBe(engineering1.triangles);
    await expect(page.locator("canvas").first()).toBeVisible();
  });
});
