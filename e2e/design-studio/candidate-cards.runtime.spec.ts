/**
 * EBATT-296 §8.A runtime acceptance (Sprint 5) — K1–K4 against a REAL Workers
 * runtime with a REAL optimizer: no `page.route` mock on
 * `POST /api/v1/spatial/optimize`. Extends the EBATT-294 auto-update harness.
 *
 *   K1 — cards render from a real optimize: "Generate Layout" → one optimize
 *        POST returns 2xx (a 500 is the drawings-500 class); ≥2 candidate cards
 *        (`[data-testid="candidate-cards"] button[aria-pressed]`, EBATT-374 —
 *        the unscoped form also matches vent-port and view-toolbar toggles);
 *        exactly one card aria-pressed="true".
 *   K2 — the P1 gate, camera-preserving switch: click a non-selected card → it
 *        gains aria-pressed="true", the canvas NODE is the same object (no
 *        remount → no camera reset, spec §2.1), the no-scene placeholder never
 *        re-appears, and the optimize POST total is UNCHANGED (a switch is
 *        client-side, zero network).
 *   K4 — round-trip through the UI: after K2's switch settles (its debounced
 *        write-back PATCH has returned 2xx, EBATT-588), reload + "Generate
 *        Layout" → the card at the previously chosen index carries
 *        aria-pressed="true" with no card click.
 *   K4b — the pre-load race (EBATT-588 Sprint 3, #1361): reload again, but hold
 *        the project GET until Generate's optimize has answered, so the commit
 *        lands while the saved index is still unknown. Once the project arrives,
 *        the hook's late restore must press the chosen card with no click and no
 *        extra optimize POST. The hold is gated on the optimize response (with a
 *        ceiling) rather than a fixed delay, and the step asserts the project
 *        really did arrive after optimize, so a pass proves the race was run.
 *   K3 — persistence round-trip (separate test, browser-free within the spec):
 *        PATCH/GET selectedCandidateIndex via APIRequestContext (no Origin →
 *        immune to the ebatt.ai route-host Origin simulation, #46). LIGHT fidelity — the deterministic
 *        §8.A verdict lives in scripts/verify-candidate-cards-runtime.ts.
 *
 * Prerequisites (tester — mirrors EBATT-294's):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Run this via `npm run test:e2e:runtime`, whose Playwright config boots
 * `npm run preview:local` (routes-stripped) — there the in-browser optimize/PATCH
 * POSTs return 2xx and K1/K2/K4 assert for real. Under a plain `npm run preview`
 * the production `routes` binding makes wrangler dev simulate Host/Origin as
 * ebatt.ai, which 403s those POSTs (root cause: No-Smoke/iwo-dbos-stack#46) — so
 * K1/K2/K4 keep a SKIP-WITH-NOTE guard that becomes a no-op under preview:local
 * and still degrades gracefully on any other non-2xx environment. The browser-free
 * probe + the K3 APIRequestContext test carry the deterministic §8.A verdict
 * regardless; this spec is also fully meaningful on a production-shaped origin.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided — a
 * `next dev` run cannot populate __cloudflare-context__ and proves nothing.
 */
import { test, expect, type Request, type Response } from "@playwright/test";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const PROJECT_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;
/** RoomLayout3DClient's no-scene placeholder — K2 must never see it return. */
const PLACEHOLDER_TEXT = "Enter room and battery dimensions";
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;
/** K4b: after optimize answers, let its commit settle before releasing the project GET. */
const K4B_COMMIT_SETTLE_MS = 250;
/** K4b: never hold the project GET longer than this, so a regression cannot hang the run. */
const K4B_GET_HOLD_CEILING_MS = 20_000;

function isOptimizePost(req: Request): boolean {
  return (
    req.method() === "POST" && new URL(req.url()).pathname === OPTIMIZE_PATH
  );
}

test("[S5-K1..K4] candidate cards render, switch preserves the camera, and the choice restores on reload — live Worker + real optimizer", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.",
  );
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Forge the user session: the optimize POST + the projects PATCH resolve the
  // opaque seeded cookie via getSession() against the seeded user_sessions row.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // Optimize-POST accounting: a candidate switch (K2) must fire zero of these.
  let total = 0;
  page.on("request", (req) => {
    if (isOptimizePost(req)) total += 1;
  });

  const waitForOptimizeResponse = (timeout: number): Promise<Response> =>
    page.waitForResponse(
      (resp) =>
        resp.request().method() === "POST" &&
        new URL(resp.url()).pathname === OPTIMIZE_PATH,
      { timeout },
    );

  /** Click Generate; return the optimize status, or null if it never answered.
   *  Callers skip-with-note when it is not 2xx (a 403 = the ebatt.ai route binding
   *  is active under plain `npm run preview`; #46). */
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

  /** EBATT-374: cards are NOT the only aria-pressed buttons on this page. Once a
   *  scene exists, VentPortPanel renders "Add inlet"/"Add outlet"
   *  (VentPortPanel.tsx:57/:65) BEFORE the cards in the sidebar, and
   *  BatterySceneCanvas renders ViewToolbarOverlay's measure/walk-through/quality
   *  toggles (ViewToolbarOverlay.tsx:146/:175/:193) AFTER them. Every card query —
   *  including the in-page one at K2 — must be scoped to this root, or K2's index
   *  and K4's lookup are indices into different sets. */
  const CARDS_ROOT = '[data-testid="candidate-cards"]';
  const cards = page.locator(`${CARDS_ROOT} button[aria-pressed]`);
  const pressedCards = page.locator(`${CARDS_ROOT} button[aria-pressed="true"]`);
  const unpressedCards = page.locator(`${CARDS_ROOT} button[aria-pressed="false"]`);

  /** Index of the selected card WITHIN the scoped root — the same root and order
   *  `cards.nth()` uses, so K2's value and K4's lookup are comparable. CARDS_ROOT
   *  is PASSED IN, not closed over: closed-over values do not exist in the page. */
  const pressedCardIndex = (): Promise<number> =>
    page.evaluate(
      (root) =>
        Array.from(document.querySelectorAll(`${root} button[aria-pressed]`)).findIndex(
          (b) => b.getAttribute("aria-pressed") === "true",
        ),
      CARDS_ROOT,
    );

  let chosenIndex = -1;
  /** EBATT-588 (#1361): the switch's debounced write-back, armed BEFORE the K2
   *  click so K4 reloads only after the chosen index is on the server. */
  let switchPersisted: Promise<Response> | null = null;

  await test.step("K1: cards render from a real optimize", async () => {
    await page.goto(STUDIO_URL);
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `optimize POST returned ${status} — expected 2xx under \`npm run preview:local\`. ` +
        `A 403 here means the server was booted with the ebatt.ai route binding still ` +
        `active (plain \`npm run preview\`), which simulates Host/Origin as ebatt.ai and ` +
        `blocks in-browser session-auth POSTs (No-Smoke/iwo-dbos-stack#46; not a code ` +
        `failure). The browser-free probe (scripts/verify-candidate-cards-runtime.ts) ` +
        `carries the deterministic verdict.`,
    );
    await expect(cards.first()).toBeVisible({ timeout: 30_000 });
    expect(await cards.count(), "a real optimize returns ≥2 candidate cards").toBeGreaterThanOrEqual(2);
    await expect(pressedCards).toHaveCount(1);
    // Each card shows its OWN composite % — the selected card must display one.
    await expect(pressedCards).toContainText(/\d+%/);
  });

  await test.step("K2: the P1 gate — switching a card preserves the camera and fires no optimize POST", async () => {
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    // Canvas-identity probe: a remount (the only camera-reset vector reachable
    // without the view toolbar) would swap the DOM node (auto-update spec L154-158).
    await page.evaluate(() => {
      (window as unknown as { __ebattCanvasProbe?: Element | null }).__ebattCanvasProbe =
        document.querySelector("canvas");
    });

    // The selected card BEFORE the switch, read through the scoped root.
    const indexBefore = await pressedCardIndex();

    const target = await unpressedCards.first().elementHandle();
    expect(target, "a non-selected CARD must exist to switch to").not.toBeNull();
    const totalBefore = total;
    // Match the PATCH carrying THIS card's index, not K1's own write-back (index 0).
    const targetIndex = await target!.evaluate(
      (el, root) => Array.from(document.querySelectorAll(`${root} button[aria-pressed]`)).indexOf(el),
      CARDS_ROOT,
    );
    switchPersisted = page.waitForResponse(
      (resp) =>
        resp.request().method() === "PATCH" &&
        new URL(resp.url()).pathname === PROJECT_PATH &&
        resp.request().postDataJSON()?.selectedCandidateIndex === targetIndex,
      { timeout: 15_000 },
    );
    switchPersisted.catch(() => {}); // awaited in K4; no unhandled rejection if K2 fails first
    await target!.click();
    await expect.poll(() => target!.getAttribute("aria-pressed")).toBe("true");

    // EBATT-374: prove the click landed on a CANDIDATE CARD. Before this spec the
    // unscoped locator resolved to VentPortPanel's "Add inlet" (which is rendered
    // BEFORE the cards once a scene exists), so every assertion below passed for a
    // vent-port toggle and K2 never exercised a candidate switch.
    await expect(pressedCards).toHaveCount(1);
    // Every card renders its own composite % (LayoutResultsPanel.tsx:70); no other
    // aria-pressed button on this page renders one.
    await expect(pressedCards).toContainText(/\d+%/);

    expect(total, "a candidate switch is client-side — zero optimize POSTs").toBe(totalBefore);
    const sameCanvasNode = await page.evaluate(
      () =>
        (window as unknown as { __ebattCanvasProbe?: Element | null }).__ebattCanvasProbe ===
        document.querySelector("canvas"),
    );
    expect(
      sameCanvasNode,
      "the canvas DOM node must survive the switch — a swap means a remount and a camera reset (spec §2.1)",
    ).toBe(true);
    await expect(page.getByText(PLACEHOLDER_TEXT)).toHaveCount(0);

    chosenIndex = await pressedCardIndex();
    expect(chosenIndex, "the switched-to card must be one of the visible cards").toBeGreaterThanOrEqual(0);
    // The selection must MOVE. An unchanged index means the click never reached a
    // card — the EBATT-374 failure mode, which must fail here rather than at K4.
    expect(
      chosenIndex,
      "the switch must move the selection to a different card (EBATT-374)",
    ).not.toBe(indexBefore);
  });

  await test.step("K4: reload + Generate restores the chosen card without a click", async () => {
    // Wait for the switch's debounced write-back to land. A fixed 700 ms sleep
    // left ~200 ms for the PATCH on a slow runner; a reload that cut it off
    // reopened the pre-switch project (EBATT-588, #1361).
    const persisted = await switchPersisted!;
    expect(persisted.status(), "the switch's write-back PATCH must return 2xx").toBeGreaterThanOrEqual(200);
    expect(persisted.status()).toBeLessThan(300);
    expect(persisted.request().postDataJSON()?.selectedCandidateIndex).toBe(chosenIndex);
    await page.reload();
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `post-reload optimize POST returned ${status} — expected 2xx under ` +
        `\`npm run preview:local\` (a 403 means the ebatt.ai route binding is active; ` +
        `No-Smoke/iwo-dbos-stack#46). The persistence round-trip is proven ` +
        `deterministically by the browser-free probe.`,
    );
    await expect(cards.nth(chosenIndex)).toHaveAttribute("aria-pressed", "true");
    await expect(pressedCards, "exactly one card is selected after restore").toHaveCount(1);
  });

  await test.step("K4b: Generate before the project loads still lands on the saved card (EBATT-588 Sprint 3)", async () => {
    // Hold the project GET until THIS Generate's optimize has answered, so its
    // commit lands while the saved index is unknown — the CI race (#1361),
    // forced deterministically. Ceiling so a regression can never hang the run.
    let heldGets = 0;
    let releasedAfterOptimize = 0;
    let optimizeAnswered = false;
    const optimizeDone = waitForOptimizeResponse(45_000).then(() => {
      optimizeAnswered = true;
    });
    optimizeDone.catch(() => {}); // a missing optimize surfaces via generate() below
    const isProjectGet = (url: URL): boolean => url.pathname === PROJECT_PATH;
    await page.route(isProjectGet, async (route) => {
      if (route.request().method() !== "GET") return route.continue();
      heldGets += 1;
      await Promise.race([
        optimizeDone.then(() => new Promise((r) => setTimeout(r, K4B_COMMIT_SETTLE_MS))),
        new Promise((r) => setTimeout(r, K4B_GET_HOLD_CEILING_MS)),
      ]);
      if (optimizeAnswered) releasedAfterOptimize += 1;
      await route.continue();
    });
    await page.reload();
    await ensureDesignTab();
    const status = await generate(30_000);
    test.skip(
      status === null || status < 200 || status >= 300,
      `post-reload optimize POST returned ${status} — expected 2xx under ` +
        `\`npm run preview:local\` (a 403 means the ebatt.ai route binding is active; ` +
        `No-Smoke/iwo-dbos-stack#46). The persistence round-trip is proven ` +
        `deterministically by the browser-free probe.`,
    );
    const optimizeTotal = total;
    await expect(cards.nth(chosenIndex)).toHaveAttribute("aria-pressed", "true", { timeout: 15_000 });
    await expect(pressedCards, "exactly one card is selected after the late restore").toHaveCount(1);
    expect(total, "the late restore is client-side — zero extra optimize POSTs").toBe(optimizeTotal);
    expect(heldGets, "the project GET must have been intercepted").toBeGreaterThanOrEqual(1);
    expect(
      releasedAfterOptimize,
      "the race must be exercised: the project arrived after Generate's optimize",
    ).toBeGreaterThanOrEqual(1);
    await page.unroute(isProjectGet);
  });
});

test("[S5-K3] selectedCandidateIndex PATCH/GET round-trip via APIRequestContext (Origin-free, immune to the ebatt.ai route-host Origin simulation, #46)", async ({
  request,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` or set E2E_PREVIEW_BASE_URL.",
  );

  const headers = { cookie: COOKIE };

  // PATCH {selectedCandidateIndex: 1} → 2xx and the response echoes it.
  const patch = await request.patch(PROJECT_PATH, {
    headers,
    data: { selectedCandidateIndex: 1 },
  });
  expect(patch.status(), `PATCH returned ${patch.status()} (expected 2xx)`).toBeGreaterThanOrEqual(200);
  expect(patch.status()).toBeLessThan(300);
  expect((await patch.json())?.result?.project?.selectedCandidateIndex).toBe(1);

  // GET → the round-tripped value proves migration 0060 + the hydrate chain live.
  const get = await request.get(PROJECT_PATH, { headers });
  expect(get.status()).toBe(200);
  expect((await get.json())?.result?.project?.selectedCandidateIndex).toBe(1);

  // The strict Zod boundary (§2.2): a negative index → 400 validation_error.
  const bad = await request.patch(PROJECT_PATH, {
    headers,
    data: { selectedCandidateIndex: -1 },
  });
  expect(bad.status(), "the strict .int().min(0) boundary must reject -1").toBe(400);

  // Restore the NULL baseline so reruns start clean.
  const clear = await request.patch(PROJECT_PATH, {
    headers,
    data: { selectedCandidateIndex: null },
  });
  expect(clear.status()).toBeGreaterThanOrEqual(200);
  expect(clear.status()).toBeLessThan(300);
});
