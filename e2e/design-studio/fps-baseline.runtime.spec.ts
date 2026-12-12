/**
 * EBATT-308 §8.A browser leg (Sprint 2) — FPS/render-stats baseline on the
 * seeded reference scene against a REAL Workers runtime (no page.route
 * mocks). Drives the Sprint-1 probe: armed via ?fpsProbe=1, polled through
 * window.__EBATT_FPS_PROBE__ (src/lib/3d/fps-probe.ts contract).
 *
 * Reference scene (§4.6): FIXTURE project; 8×6×3 m room (form defaults);
 * Battery Count filled to 8 EXPLICITLY; Generate Layout; engineering mode.
 *
 * CAPTURE mode (FPS_BASELINE_CAPTURE=1): writes + prints fps-baseline.json —
 * not a gate. The printed JSON is the operator's copy-paste source (the
 * fps_baseline_capture workflow_dispatch input on e2e-runtime-acceptance.yml).
 * GATE mode (default): a zero/absent baseline fails EXPLICITLY ("baseline
 * not captured", spec case 4); drawCalls/triangles must equal the baseline
 * EXACTLY on ANY runner (case 3); fpsMedian ≥ 0.9 × baseline only on a
 * matching runner class (case 2 — CI SwiftShader FPS vs local GPU is
 * meaningless). ONE runner-class helper serves both modes.
 *
 * Prereqs + self-skip discipline: identical to auto-update.runtime.spec.ts
 * (chromium install, local D1 migrations, seed-design-studio-e2e, run via
 * `npm run test:e2e:runtime` or E2E_PREVIEW_BASE_URL — a `next dev` run
 * cannot populate __cloudflare-context__ and proves nothing).
 */
import { readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports — the donor convention (auto-update spec).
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
const CAPTURE_MODE = process.env.FPS_BASELINE_CAPTURE === "1";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";

/** Spec-directory-relative, CWD-independent ("type":"module" → ESM specs,
 *  so import.meta.url, not __dirname). */
const BASELINE_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "fps-baseline.json",
);

/** The §4.6 baseline shape (fps-baseline.json). */
interface FpsBaseline {
  capturedAt: string;
  runner: string;
  scene: string;
  fpsMedian: number;
  drawCalls: number;
  triangles: number;
}

/** §4.6 scene contract string, written at capture. */
const SCENE =
  "seed-design-studio-e2e FIXTURE project; 8x6x3 m room; 8 batteries; Generate Layout; engineering mode";

/** The ONE runner-class source used by BOTH modes; the workflow only ever
 *  runs ubuntu-latest, so the CI class is a constant. */
function runnerClass(): string {
  return process.env.GITHUB_ACTIONS === "true"
    ? "github-actions/ubuntu-latest"
    : `local/${os.platform()}`;
}

test("[S2] FPS baseline — reference-scene probe on the live Worker runtime (capture/gate)", async ({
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
    "Runner-capability gate (EBATT-372 Arm B): this test needs 2 probe runs x 600 " +
      "rendered frames. Measured throughput on github-actions/ubuntu-latest is " +
      "2.750 fps (496/600 frames in 180353 ms, run 30567293129; see " +
      "docs/test-plans/EBATT-372-fps-throughput-measurement.md), so each probe " +
      "overruns its 180 s bound. Set E2E_FPS_PROBE_CAPABLE=1 on a GPU-class runner.",
  );
  // 600 frames (120 warm-up + 480 sampled) can take minutes on SwiftShader.
  test.setTimeout(300_000);
  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Forge the user session (donor discipline): optimize resolves the opaque
  // seeded cookie against the seeded user_sessions row.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  const result = await test.step("generate the reference scene, run the probe to done", async (): Promise<FpsProbeResult> => {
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
    // Let projectId hydration settle (candidate-cards precedent; fallback F-B
    // drops projectId if this proves disruptive in CI), then pin the scene:
    // Battery Count filled EXPLICITLY — never rely on defaults. The <label>
    // has no htmlFor, hence the adjacent-sibling locator (donor L111-113).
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
    await page.evaluate((key) => {
      (window as unknown as Record<string, { start(): void }>)[key].start();
    }, FPS_PROBE_WINDOW_KEY);
    await awaitProbeDone(page, "fps-baseline", "engineering", 180_000);
    const raw = await page.evaluate(
      (key) =>
        (window as unknown as Record<string, { result?: FpsProbeResult }>)[key]
          .result ?? null,
      FPS_PROBE_WINDOW_KEY,
    );
    expect(raw, "probe result must be present once status === 'done'").not.toBeNull();
    return raw as FpsProbeResult;
  });

  await test.step("probe integrity (both modes, spec case 1)", async () => {
    expect(result.frameCount, "frames sampled").toBe(FPS_SAMPLE_FRAMES);
    expect(result.fpsMedian, "fpsMedian must be positive").toBeGreaterThan(0);
    expect(result.drawCalls, "drawCalls must be positive").toBeGreaterThan(0);
    expect(result.triangles, "triangles must be positive").toBeGreaterThan(0);
  });

  if (CAPTURE_MODE) {
    await test.step("CAPTURE mode: write + print the baseline JSON", async () => {
      const baseline: FpsBaseline = {
        capturedAt: new Date().toISOString(),
        runner: runnerClass(),
        scene: SCENE,
        fpsMedian: result.fpsMedian,
        drawCalls: result.drawCalls,
        triangles: result.triangles,
      };
      writeFileSync(BASELINE_PATH, `${JSON.stringify(baseline, null, 2)}\n`);
      console.log(`[FPS_BASELINE_CAPTURE] wrote ${BASELINE_PATH}`);
      console.log(JSON.stringify(baseline, null, 2));
    });
    return;
  }

  await test.step("GATE mode: compare against the checked-in baseline", async () => {
    const baseline = JSON.parse(
      readFileSync(BASELINE_PATH, "utf8"),
    ) as FpsBaseline;
    const captured =
      baseline.fpsMedian > 0 && baseline.drawCalls > 0 && baseline.triangles > 0;
    expect(
      captured,
      "baseline not captured: e2e/design-studio/fps-baseline.json still " +
        "carries placeholder zeros — run the e2e-runtime-acceptance " +
        "workflow_dispatch with fps_baseline_capture=true and commit the " +
        "printed JSON (a zero baseline must never silently pass, spec case 4)",
    ).toBe(true);

    // Deterministic render stats: EXACT equality on ANY runner (case 3).
    expect(
      result.drawCalls,
      "Engineering-mode drawCalls must equal the baseline exactly",
    ).toBe(baseline.drawCalls);
    expect(
      result.triangles,
      "Engineering-mode triangles must equal the baseline exactly",
    ).toBe(baseline.triangles);

    // FPS envelope: matching runner class only (case 2).
    const runner = runnerClass();
    if (runner === baseline.runner) {
      expect(
        result.fpsMedian,
        `fpsMedian must be ≥ 0.9 × baseline (${baseline.fpsMedian})`,
      ).toBeGreaterThanOrEqual(0.9 * baseline.fpsMedian);
    } else {
      console.log(
        `SKIP fps envelope: runner class "${runner}" ≠ baseline.runner ` +
          `"${baseline.runner}" — FPS compares only on a matching runner ` +
          `class; the exact render-stats gate above still enforced`,
      );
    }
  });

  // EBATT-308 Sprint 6 — Presentation leg (spec §5-Sprint-6 case 3, §8.A leg 2).
  // Runs only in GATE mode (CAPTURE returns early above, by design — the
  // baseline is an Engineering-mode artifact).
  await test.step("Presentation leg: toggle → canvas renders, probe completes (recorded, NOT gated)", async () => {
    const toggle = page.getByTestId("quality-toggle");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.locator("canvas").first()).toBeVisible();
    // start() is re-entrant: it re-zeroes the buffers and sets status
    // "running" synchronously (FpsProbe.tsx), so no stale-done race here.
    await page.evaluate((key) => {
      (window as unknown as Record<string, { start(): void }>)[key].start();
    }, FPS_PROBE_WINDOW_KEY);
    await awaitProbeDone(page, "fps-baseline", "presentation", 180_000);
    const presentation = await page.evaluate(
      (key) =>
        (window as unknown as Record<string, { result?: FpsProbeResult }>)[key]
          .result ?? null,
      FPS_PROBE_WINDOW_KEY,
    );
    expect(
      presentation,
      "Presentation-mode probe result must be present",
    ).not.toBeNull();
    // Recorded for visibility only — Presentation carries no envelope/stats
    // gate in P01 (spec §7).
    console.log(
      `Presentation-mode probe (recorded, no gate): ${JSON.stringify(presentation)}`,
    );
  });

  await test.step("reload: quality mode persists (localStorage round-trip)", async () => {
    await page.reload();
    const stored = await page.evaluate(
      (key) => localStorage.getItem(key),
      QUALITY_MODE_STORAGE_KEY,
    );
    expect(stored, "persisted quality mode after reload").toBe("presentation");
    // The toolbar renders only once a scene exists — regenerate (the flow
    // above, compacted), then assert the toggle restored Presentation
    // (plan D3 half b; F-D drops this half only if it proves flaky).
    // exact:true is load-bearing (EBATT-358) — see the first site in this file.
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) {
      await designTab.click();
    }
    await page.waitForTimeout(700);
    await page.locator('label:text-is("Battery Count") + input').fill("8");
    await page.getByRole("button", { name: "Generate Layout" }).click();
    await expect(page.locator("canvas").first()).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByTestId("quality-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });
});
