/**
 * EBATT-309 §8.A runtime acceptance (Sprint 6) — the PRD §9 P3 phase-gate
 * beats G1–G5 against a REAL Workers runtime with a REAL optimizer:
 *
 *   G1 — seeded session, Generate Layout → optimize POST 2xx, canvas visible.
 *   G2 — drag a unit wall-ward (bounded grab retry); sample canvas pixels
 *        mid-path (green family) and near-wall (red family) — the canvas has
 *        `preserveDrawingBuffer: true`, so 2D readback is meaningful. Presence
 *        assertions, not exact-shade: the verdict flip is pinned by unit T3.
 *   G3 — commit: `manual-placements-chip` + the debounced PATCH carried
 *        `placementOverrides: {version:1, entries}`.
 *   G4 — undo: Ctrl+Z → chip gone, a follow-up PATCH carried null.
 *   G5 — camera not left suppressed: Plan preset still works, zero pageerror
 *        events (DOM proxy; truth pinned by the Sprint-4 unit contract).
 *
 * Prerequisites (tester — mirrors candidate-cards.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the in-browser optimize POST is 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — the ebatt.ai `routes` binding makes wrangler dev present Host/Origin
 * as http://ebatt.ai, and `npm run preview:local` avoids it — see
 * scripts/verify-design-studio-runtime.ts header); G1 SKIPS-WITH-NOTE there,
 * exactly as EBATT-294/296 ship. The browser-free probe
 * (scripts/verify-placement-overrides-runtime.ts) carries the deterministic
 * §8.A verdict; this spec is fully meaningful on a production-shaped origin.
 * Self-skips unless the Workers-runtime config ran it — a `next dev` run
 * cannot populate __cloudflare-context__ and proves nothing.
 */
// EBATT-375 Sprint 3: importing `test` from the composed fixture IS the opt-in
// mechanism (ebatt-354-a2-cluster-probe.runtime.spec.ts:45 precedent) — it
// attaches BOTH the EBATT-354 event recorder and this item's deadline recorder.
// `Page`/`Response` move to a type-only import: the fixture module re-exports
// only `expect`, and both are used here solely as types.
// EBATT-381 Sprint 4 moved the base one tier up to the scene-attribution
// fixture, which EXTENDS the deadline one — both recorders stay attached and
// row 4 also records attribution, passively. No assertion, budget, locator or
// title changed; the row must stay red.
import type { Page, Response } from "@playwright/test";
import { test, expect } from "../fixtures/scene-attribution.fixture";
// EBATT-BUGFIX-632 (#632): the shared bounded poll for the scene canvas' box, extracted
// from ebatt-383-stall-bucket.runtime.spec.ts. See e2e/fixtures/scene-box.ts.
import { readSceneBox } from "../fixtures/scene-box";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";
// EBATT-389: the scene-target contract is a dependency-free module in
// src/lib/3d/ precisely so a Playwright spec can import it without pulling R3F
// in (the src/lib/3d/fps-probe.ts ← detail-meshes.runtime.spec.ts:28-33 split).
import {
  SCENE_TARGET_WINDOW_KEY,
  type SceneTarget,
} from "../../src/lib/3d/scene-target";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const PROJECT_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
// EBATT-389: `&sceneTargets=1` arms SceneTargetProbe so G2 can aim at the
// cabinet the scene reports instead of guessing five fixed canvas fractions.
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}&sceneTargets=1`;

/** Sprint-4 ghost verdict colors (CabinetDragControls.tsx DRAG_VALID_COLOR /
 *  DRAG_INVALID_COLOR) — inlined: importing the component would pull R3F in. */
const GHOST_GREEN = { r: 0x16, g: 0xa3, b: 0x4a }; // #16a34a
const GHOST_RED = { r: 0xdc, g: 0x26, b: 0x26 }; // #dc2626
/** Generous per-channel distance — tolerant of opacity blend + lighting. */
const CHANNEL_TOLERANCE = 90;

/** Count canvas pixels within CHANNEL_TOLERANCE of rgb on every channel, via
 *  a downscaled 2D readback (preserveDrawingBuffer makes drawImage real). */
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

/** The overrides value of a recorded PATCH body; undefined when the body does
 *  not carry the key (scene-commit patches hit the same route without it). */
function overridesOfPatch(body: unknown): unknown {
  if (body === null || typeof body !== "object") return undefined;
  return Object.prototype.hasOwnProperty.call(body, "placementOverrides")
    ? (body as { placementOverrides: unknown }).placementOverrides
    : undefined;
}

test("[S6-G1..G5] drag moves a unit with a live clearance ghost, commit persists, Ctrl+Z reverts — live Worker + real optimizer", async ({
  page,
  context,
  baseURL,
  deadline,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.skip(
    !process.env.E2E_GPU_INTERACTIVE_CAPABLE,
    "Runner-capability gate (EBATT-390): D4's grab-retry window is exhausted at " +
      "every render tier — EBATT-387 measured a 4x frame-rate improvement with no " +
      "change in outcome. Measured on github-actions/ubuntu-latest at run " +
      "31330590452: long-task p50 431 ms and blockedMs/wallClockMs 95-98 % " +
      "(ANGLE/SwiftShader, CPU rasterisation, no GPU), so the retry window renders " +
      "~1 frame and the grab cannot commit. See " +
      "docs/test-plans/EBATT-390-runner-capability.md. Set " +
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

  // G5's error accounting: zero uncaught page errors across every beat.
  const pageErrors: string[] = [];
  page.on("pageerror", (err) => pageErrors.push(err.message));

  // PATCH accounting — the beats assert on request payloads, not responses.
  const patchBodies: unknown[] = [];
  page.on("request", (req) => {
    if (req.method() === "PATCH" && new URL(req.url()).pathname === PROJECT_PATH) {
      try {
        patchBodies.push(req.postDataJSON());
      } catch {
        patchBodies.push(null); // unparsable body — surfaces as a beat failure
      }
    }
  });

  const waitForOptimizeResponse = (timeout: number): Promise<Response> =>
    page.waitForResponse(
      (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === OPTIMIZE_PATH,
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

  const chip = page.getByTestId("manual-placements-chip");
  const canvas = page.locator("canvas").first();

  await test.step("G1: load + generate on the live Worker", async () => {
    await page.goto(STUDIO_URL);
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `optimize POST returned ${status} — 403s only under plain npm run preview ` +
        `(the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); returns 2xx under ` +
        `npm run preview:local. Not a code failure; the browser-free probe carries ` +
        `the deterministic verdict.`,
    );
    await expect(canvas).toBeVisible({ timeout: 30_000 });
  });

  let midGreen = -1;
  let wallRed = -1;

  await test.step("G2: drag with ghost pixel sampling (bounded grab retry)", async () => {
    // #632: poll for a laid-out canvas instead of sampling once (#604's race).
    const box = await readSceneBox(page);
    expect(box, "the scene canvas must have a bounding box").not.toBeNull();
    const wallX = box!.x + box!.width * 0.06; // wall-ward target (left edge)

    // EBATT-389: D4's five fixed X offsets along the canvas mid-line landed
    // mostly on floor — three small cabinets in a large, mostly empty room, and
    // retrying X cannot fix a wrong Y. Ask the scene where the units are and
    // aim there. The retry survives unchanged as a guard against a genuinely
    // dead point (occlusion, a unit whose handler is mid-remount); it is no
    // longer the targeting strategy. There is deliberately NO fallback to the
    // old offsets — a silent fallback would hide the exact signal this buys.
    const readTargets = async (): Promise<SceneTarget[]> =>
      (await page.evaluate((key) => {
        const read = (
          window as unknown as Record<string, undefined | (() => unknown[])>
        )[key];
        return read ? read() : [];
      }, SCENE_TARGET_WINDOW_KEY)) as SceneTarget[];

    // Bounded at the existing per-attempt budget — this is new time in the
    // test, so it must not exceed 3 000 ms. A timeout falls through to the
    // diagnostic assertion below, which names the counts.
    let targets: SceneTarget[] = [];
    try {
      await expect
        .poll(async () => (targets = await readTargets()).length, {
          timeout: 3_000,
        })
        .toBeGreaterThan(0);
    } catch {
      /* diagnostic assertion below reports it with the counts */
    }

    // The x/y bound is REQUIRED, not cosmetic: an in-frustum ndcZ with an
    // off-canvas projection would send page.mouse outside the canvas and click
    // unrelated DOM.
    const inCanvas = (t: SceneTarget): boolean =>
      t.ndcZ >= -1 &&
      t.ndcZ <= 1 &&
      t.x >= 0 &&
      t.x <= box!.width &&
      t.y >= 0 &&
      t.y <= box!.height;
    const candidates = targets.filter(inCanvas).slice(0, 5); // ≤5 bound UNCHANGED

    // Added, not weakened (EBATT-389): without this a future red is ambiguous
    // between "the probe is broken" and "the product is broken".
    expect(
      candidates.length,
      `the scene reported ${targets.length} target(s), ${candidates.length} on-canvas — ` +
        `the ?sceneTargets=1 probe did not install, or no cabinet carries ` +
        `userData.isSpatialCabinet (EBATT-389)`,
    ).toBeGreaterThan(0);

    let grabbed = false;
    // `.entries()` only to number the attempts for the EBATT-375 deadline label.
    for (const [attempt, t] of candidates.entries()) {
      const startX = box!.x + t.x;
      const startY = box!.y + t.y;
      await page.mouse.move(startX, startY);
      await page.mouse.down();
      // ≥5 intermediate steps: Playwright fires a pointermove per step. The
      // drag stays horizontal — wall-ward at the target's own y, not the
      // canvas mid-line.
      await page.mouse.move((startX + wallX) / 2, startY, { steps: 5 });
      midGreen = await countPixelsNear(page, GHOST_GREEN);
      await page.mouse.move(wallX, startY, { steps: 5 });
      wallRed = await countPixelsNear(page, GHOST_RED);
      await page.mouse.up();
      try {
        // isVisible() returns immediately — waitFor gives the commit 3 s.
        // EBATT-375 Sprint 3: measured PER grab attempt, because the D4 retry is
        // itself a candidate explanation for the expiry (spec §5 Sprint 3 case 4).
        // `measure` re-throws, so the catch below still advances to the next
        // offset and the 3 000 ms budget is unchanged.
        await deadline.measure(
          `row4.chipCommit.attempt${attempt + 1}`,
          3_000,
          () => chip.waitFor({ state: "visible", timeout: 3_000 }),
        );
        grabbed = true;
        break;
      } catch {
        /* pointer-down missed this unit — try the next reported target */
      }
    }
    expect(
      grabbed,
      `no drag committed across ${candidates.length} scene-reported target(s) ` +
        `(of ${targets.length} total), ≤5 bounded grab retries (EBATT-389)`,
    ).toBe(true);
    expect(midGreen, "green-family ghost pixels mid-room during drag").toBeGreaterThan(0);
    expect(wallRed, "red-family ghost pixels wall-ward during drag").toBeGreaterThan(0);
  });

  await test.step("G3: commit persists — chip + debounced PATCH carries the overrides envelope", async () => {
    await expect(chip).toContainText("1 unit(s) manually positioned");
    await page.waitForTimeout(700); // 500 ms patchContextDebounced (K4 precedent)
    const committed = patchBodies.map(overridesOfPatch).filter((v) => v !== undefined).pop() as
      | { version?: unknown; entries?: Record<string, unknown> }
      | null
      | undefined;
    expect(committed, "a PATCH carrying placementOverrides must have fired").toBeTruthy();
    expect(committed?.version, "the persisted envelope is version 1").toBe(1);
    expect(Object.keys(committed?.entries ?? {}).length).toBeGreaterThanOrEqual(1);
  });

  await test.step("G4: Ctrl+Z removes the chip and PATCHes placementOverrides null", async () => {
    const countBefore = patchBodies.length;
    await page.keyboard.press("Control+z");
    await expect(chip).toHaveCount(0);
    // Debounce again; poll for a NEW overrides-carrying PATCH that is null.
    const lastNewOverridesPatch = (): unknown =>
      patchBodies.slice(countBefore).map(overridesOfPatch).filter((v) => v !== undefined).pop();
    await expect.poll(lastNewOverridesPatch, { timeout: 5_000 }).toBeNull();
  });

  await test.step("G5: camera not left suppressed — Plan preset works, zero page errors", async () => {
    await page.getByTitle(/^Plan View/).click();
    await expect(canvas).toBeVisible();
    expect(pageErrors, `pageerror events: ${pageErrors.join("; ")}`).toHaveLength(0);
  });
});
