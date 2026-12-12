/**
 * EBATT-BUGFIX-632 (#632) — the shared bounded poll for the `/design-studio` scene canvas'
 * bounding box.
 *
 * PROVENANCE. The implementation below is EBATT-383 Sprint 5, DIRECTED FIX 1, lifted
 * byte-for-byte out of `e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts` (where it
 * was declared locally at :333). #632 extracted it here so every call site that carries the
 * pinned bounding-box assertion reads the box the same way. Consumers, all under
 * `e2e/design-studio/`: `ebatt-383-stall-bucket.runtime.spec.ts` (2 sites),
 * `ebatt-378-null-test.runtime.spec.ts`, `drag-edit.runtime.spec.ts`,
 * `measure-tool.runtime.spec.ts` and `ebatt-386-anon-generate.runtime.spec.ts`.
 * `src/__tests__/e2e/ebatt-632-scene-box-guard.test.ts` pins that set statically.
 *
 * TWO INDEPENDENT MECHANISMS make a single `boundingBox()` read return `null` against a
 * fully healthy page. Both are covered by the same bounded poll.
 *
 * 1. FIRST-SIZING RACE (#604, measured 4/4). R3F's `<Canvas>` is attached and `visible`
 *    BEFORE its first ResizeObserver sizing pass, and Playwright returns `null` from
 *    `boundingBox()` for a zero-area element: `i=0 box=null dom w=0 h=0`, then
 *    `i=1 box 960x590` about 400 ms later. Sampling once right after `toBeVisible()` races
 *    that pass — which is exactly how `[PAINT_NULL] row 6` came to fail 2 runs in 3 on
 *    identical tree content (#632).
 *
 * 2. REMOUNT RACE (EBATT-383 Sprint 5, OPERATOR ADDENDUM 6). The scene canvas can REMOUNT
 *    between a visibility wait and the read: `BatterySceneCanvas.tsx:209` keys the
 *    `<Canvas>` on `cameraType` (`:210`; its own prop doc at `:44` reads "Changing this
 *    remounts the Canvas"), and `src/app/room-layout-3d/RoomLayout3DClient.tsx:969-998`
 *    renders `mode === "fixtures"` (`:971`) and `mode === "design"` (`:978`) from two
 *    SEPARATE call sites, so a mode change is a full unmount + remount and `:994-998` has no
 *    canvas at all while `effectiveScene` is still falsy. The
 *    reading in ADDENDUM 6 was `canvasVisible` true, box null, every request 200.
 *
 * This is NOT "a more specific locator": there is exactly ONE canvas on `/design-studio`
 * (`src/app/design-studio/page.tsx:29` ->
 * `src/app/room-layout-3d/RoomLayout3DClient.tsx:969-998` ->
 * `src/components/3d/BatterySceneCanvas.tsx:209`), its wrapper (`:208`) carries no
 * testid/id/aria-label, and tagging it would be the `src/components/**` edit EBATT-383's
 * ADDENDUM 7 forbids in the same paragraph.
 *
 * DO NOT REPLACE THIS WITH A BARE `waitForTimeout`. A fixed sleep is the papering-over #604's
 * own comment warns against: it is simultaneously too short on a slow runner and pure dead
 * time on a fast one, and it hides a canvas that genuinely never sizes. Polling STRENGTHENS
 * the call sites' assertion — a canvas that never sizes still fails, just after the poll
 * budget instead of instantly.
 *
 * CONTAINS NO ASSERTION, DELIBERATELY. `src/__tests__/e2e/ebatt-383-probe-guard.test.ts`
 * case S4-5 pins the EXACT COUNT of assertions in
 * `e2e/design-studio/ebatt-383-stall-bucket.runtime.spec.ts` at two, each byte-identical to
 * the one permitted bounding-box check; that pin is what stops the stall-bucket probe
 * becoming a gate (EBATT-383 §8.A A5). A helper that asserted internally would defeat it for
 * five specs at once. This function returns `null` and lets each call site's own pinned
 * assertion speak. `src/__tests__/e2e/ebatt-632-scene-box-guard.test.ts` case G2 enforces it.
 *
 * `e2e/design-studio/ebatt-387-render-cost.runtime.spec.ts` is DELIBERATELY NOT a consumer.
 * It keeps its own copy at a 6-attempt budget, its two call sites carry no assertion at all
 * (`if (!box) return ...`), and `src/__tests__/e2e/ebatt-387-render-cost-guard.test.ts` pins
 * that file's shape. Folding it in here would silently change a render-cost probe's timing
 * budget from 6 attempts to 60.
 *
 * TYPE-ONLY Playwright import, load-bearing. A value import from `@playwright/test` would
 * fail vitest collection of any test that imports this module with "Playwright Test did not
 * expect test() to be called here" (`e2e/fixtures/stall-bucket.ts` precedent, consumed by
 * `src/__tests__/e2e/stall-bucket.test.ts:31`). Enforced by G3.
 */
import type { Page } from "@playwright/test";

/** A Playwright bounding box, structurally. Declared rather than imported: `boundingBox()`
 *  returns an anonymous object type and there is no exported name for it. */
export type BoxT = { x: number; y: number; width: number; height: number };

/** How long `readSceneBox` will keep re-waiting for a laid-out canvas: 60 attempts x 500 ms
 *  of sleep, i.e. a 30 s floor. That matches the `expect.poll(…, { timeout: 30_000 })` budget
 *  #604 proved sufficient and which
 *  `e2e/design-studio/ebatt-386-anon-generate.runtime.spec.ts:281-284` still carries. The
 *  previous 10-attempt (5 s) ceiling expired under CI runner starvation and returned `null`
 *  for a canvas that had simply not sized yet — which is why `[PAINT_NULL]` stayed red after
 *  #632's consolidation (EBATT-BUGFIX-632B). An attempt whose canvas is absent rather than
 *  merely unsized also pays the `waitFor` below, so a pathological worst case is ~90 s; that
 *  is still inside every consumer's `test.setTimeout` (120 s at the tightest). The budget is
 *  spent ONLY by a leg that is already failing: the poll returns the moment the canvas sizes. */
export const BOX_POLL_ATTEMPTS = 60;
export const BOX_POLL_INTERVAL_MS = 500;

export async function readSceneBox(page: Page): Promise<BoxT | null> {
  for (let i = 0; i < BOX_POLL_ATTEMPTS; i += 1) {
    try {
      const canvas = page.locator("canvas").first();
      await canvas.waitFor({ state: "visible", timeout: BOX_POLL_INTERVAL_MS * 2 });
      const box = await canvas.boundingBox();
      if (box && box.width > 0 && box.height > 0) return box;
    } catch {
      /* a remount is in flight, or the page is momentarily canvas-less — poll again */
    }
    await page.waitForTimeout(BOX_POLL_INTERVAL_MS).catch(() => {});
  }
  return null;
}
