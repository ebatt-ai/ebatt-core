/**
 * EBATT-375 Sprint 1 (axis 1) — saturated-loop frame throughput (`T_sat`) for
 * the TWO design-studio scene configurations the six failing runtime-acceptance
 * rows actually drive:
 *
 *   config A — /design-studio, NO projectId, Battery Count 9: the scene of
 *              registry row 1 (auto-update [S4-A-R3]) and of both off-registry
 *              ebatt-306-dc-send strays (STUDIO_PATH = "/design-studio").
 *   config B — /design-studio?projectId=FIXTURE, seeded values UNTOUCHED: the
 *              scene of rows 4 (drag-edit), 6 (measure-tool), 8 (walkthrough).
 *
 * REPORTS, NEVER GATES. Its only assertion is that the canvas became visible —
 * that the capture itself happened (ebatt-354-a2-cluster-probe precedent).
 * Nothing is asserted about fps, frames, renderer or the optimize status; a
 * non-2xx optimize status is RECORDED and the probe continues. The only skip
 * condition permitted is the runtime-config guard below: R1-skips is computed
 * over the flat spec list (scripts/green-board-judge.ts), so any unbudgeted
 * skip makes P23's green board unreachable (SPEC §7.2 constraint 1).
 *
 * awaitProbeDone (e2e/fixtures/fps-probe-wait.ts) is deliberately NOT reused:
 * it waits for status === "done" — all FPS_PROBE_TOTAL_FRAMES (600) frames,
 * minutes on a CPU rasteriser — then re-throws the timeout (LOAD-BEARING for
 * EBATT-372's gating rows, wrong for a bounded measurement). This spec samples
 * a fixed window and reuses formatThroughputMarker so one grep serves both.
 * console.log here IS the deliverable, not a quality-gate violation
 * (fps-probe-wait.ts precedent): Sprint 6 reads those lines out of the job log.
 *
 * OFF-REGISTRY BY CONSTRUCTION: neither this filename nor the [P22B-FPS] tag
 * appears in scripts/rebaseline-runtime-registry.ts, so the classifier join
 * fails on both predicates and the 26-row summary is unchanged. It must never
 * be admitted to the registry (SPEC §7.3).
 *
 * DO NOT arm ?fpsProbe=1 on the six instrumented specs: FpsProbe self-drives
 * the demand frameloop via invalidate(), so arming converts World.tsx's
 * frameloop:"demand" into a saturated one and would change the very behaviour
 * under measurement (SPEC §2.3, §7.3) — hence axis 1's own spec.
 *
 * Prereqs + self-skip discipline: identical to auto-update.runtime.spec.ts
 * (chromium install, local D1 migrations, seed-design-studio-e2e, run via
 * `npm run test:e2e:runtime` or E2E_PREVIEW_BASE_URL — a `next dev` run cannot
 * populate __cloudflare-context__ and proves nothing).
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") imports — the donor convention (auto-update spec).
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
import {
  FPS_PROBE_QUERY_PARAM,
  FPS_PROBE_WINDOW_KEY,
  formatThroughputMarker,
} from "../../src/lib/3d/fps-probe";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";

/** Bounded sample window. The single tunable of SPEC §7.1's CI budget. */
const SAMPLE_WINDOW_MS = 20_000;

/** Grep anchor for this spec's own non-throughput diagnostics. */
const DIAG_TAG = "[P22B-FPS]";

/**
 * Arm, start, sample a BOUNDED window, report. Never throws on slowness —
 * slowness is the observation, not a failure (a2-cluster-probe precedent).
 *
 * outcome:"timeout" is correct and intentional: the window is bounded and
 * never reaches the 600-frame terminal at which the probe publishes `result`.
 */
async function sampleThroughput(page: Page, probe: string): Promise<void> {
  const startedAt = Date.now();
  await page.evaluate((key) => {
    (window as unknown as Record<string, { start(): void } | undefined>)[
      key
    ]?.start();
  }, FPS_PROBE_WINDOW_KEY);
  await page.waitForTimeout(SAMPLE_WINDOW_MS);
  const snapshot = await page.evaluate((key) => {
    const h = (
      window as unknown as Record<
        string,
        { framesRendered?: number; renderer?: string } | undefined
      >
    )[key];
    return { frames: h?.framesRendered ?? 0, renderer: h?.renderer ?? "unknown" };
  }, FPS_PROBE_WINDOW_KEY);
  console.log(
    formatThroughputMarker({
      spec: "ebatt-375-scene-throughput",
      probe,
      framesRendered: snapshot.frames,
      elapsedMs: Date.now() - startedAt,
      renderer: snapshot.renderer,
      outcome: "timeout",
    }),
  );
}

/**
 * Load one scene configuration and measure it.
 *
 * `batteryCount` null means "leave the form exactly as the page produced it" —
 * config B deliberately keeps the SEEDED project's own values, which is the
 * whole difference from EBATT-372's probes (they force 8, SPEC §2.3). A future
 * reader must not "fix" that by filling it.
 */
async function probeSceneConfig(
  page: Page,
  url: string,
  probe: string,
  batteryCount: string | null,
): Promise<void> {
  await page.goto(url);
  // Defensively ensure the Design sidebar tab is active (donor pattern).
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
  if (batteryCount !== null) {
    // DesignNumberField renders a bare sibling <label> with no htmlFor, so
    // getByLabel() would silently resolve nothing — the adjacent-sibling CSS
    // locator is the working form (donor auto-update).
    await page.locator('label:text-is("Battery Count") + input').fill(batteryCount);
  }

  // Register the response wait BEFORE the click (donor fps-baseline). The
  // status is RECORDED, never asserted and never a skip trigger (SPEC §5
  // Sprint 1 case 2); a missing response degrades to optimizeStatus=none.
  const optimizeStatus = page
    .waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout: 30_000 },
    )
    .then((resp) => String(resp.status()))
    .catch(() => "none");
  await page.getByRole("button", { name: "Generate Layout" }).click();
  console.log(
    `${DIAG_TAG} probe=${probe} optimizeStatus=${await optimizeStatus} ` +
      `(recorded, never gated — formatThroughputMarker's field set is closed)`,
  );

  // The ONLY assertion in this file: the capture itself happened.
  await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });

  // The probe handle exists only once the Canvas mounts (World.tsx → FpsProbe,
  // armed by ?fpsProbe=1). Swallowing this timeout is safe BECAUSE the marker
  // line still prints — an absent handle degrades to a zero-frame line, which
  // is a reportable observation, not a failure (justified-bare-catch precedent,
  // fps-probe-wait.ts).
  await page
    .waitForFunction(
      (key) => Boolean((window as unknown as Record<string, unknown>)[key]),
      FPS_PROBE_WINDOW_KEY,
      { timeout: 30_000 },
    )
    .catch(() => {
      console.log(
        `${DIAG_TAG} probe=${probe} fps-probe handle absent after 30s — ` +
          `the marker below will report framesRendered=0 (T_sat unmeasured)`,
      );
    });

  await sampleThroughput(page, probe);
}

test("[P22B-FPS] scene throughput — config A: /design-studio, no projectId (row 1 + dc-send strays)", async ({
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
  // Page load + hydration settle + generate (30 s cap) + canvas (30 s cap) +
  // handle wait (30 s cap) + the 20 s sample window ≈ 85 s worst case.
  // playwright.preview.config.ts sets no `use.timeout`, so without this the
  // 30 s Playwright default would fail the probe and add a 7th red row.
  test.setTimeout(180_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }
  // Forge the user session (donor discipline): optimize resolves the opaque
  // seeded cookie against the seeded user_sessions row.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // Battery Count 9 is row 1's first edit — the value in the form when its
  // Generate Layout fires (auto-update.runtime.spec.ts R1 → R2).
  await probeSceneConfig(
    page,
    `/design-studio?${FPS_PROBE_QUERY_PARAM}=1`,
    "config-a-no-project",
    "9",
  );
});

test("[P22B-FPS] scene throughput — config B: /design-studio?projectId=FIXTURE (rows 4, 6, 8)", async ({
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
  test.setTimeout(180_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // Battery Count is deliberately NOT filled — rows 4/6/8 drive the seeded
  // project's own values. Filling it would reproduce EBATT-372's scene instead
  // of the one under investigation.
  await probeSceneConfig(
    page,
    `/design-studio?projectId=${FIXTURE.projectId}&${FPS_PROBE_QUERY_PARAM}=1`,
    "config-b-seeded-project",
    null,
  );
});
