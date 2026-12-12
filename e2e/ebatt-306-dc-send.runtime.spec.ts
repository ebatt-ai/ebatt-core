/**
 * EBATT-306 §8.3 browser checklist — three Playwright tests against a REAL
 * Workers runtime (non-blocking CI: e2e-runtime-acceptance.yml picks this
 * file up via the `**\/*.runtime.spec.ts` glob in playwright.preview.config.ts;
 * best-effort there per that workflow's header).
 *
 *   1 — send action (route-intercepted): stubbed auth/check + calculate +
 *       recommend (both rankings win the same id → ONE merged "Cheapest &
 *       smallest" card) + ensure-default + the escalation route; click "Send
 *       to Design Studio"; assert the escalation POST body (standardSystemId
 *       12956, version 1, choice "cheapest") and that navigation lands on
 *       /design-studio?projectId=<the ensured project> (EBATT-684 A5).
 *   2 — arrival + placement (FIXTURE session, REAL optimize): the seeded
 *       escalated 12956 project (EBATT-684 A2, scripts/seed-design-studio-e2e.ts)
 *       → DC summary (vendor + "Price on request · 2019-2020" — EBATT-709
 *       withholds the stored 2019-2020 price at read time; middot U+00B7,
 *       ASCII-hyphen vintage) → Generate → BOM "DC system" row + "Enclosures 2"
 *       strip (the PRD §9 P4 browser half).
 *   3 — infeasibility (FIXTURE session, REAL optimize): the seeded escalated
 *       10775-shaped project (18,400 mm enclosure), default 5×4×3 room →
 *       Generate → the exact §3-step-6 message (em-dash U+2014, U+00D7), no crash.
 *
 * Tests 2–3 exercise the real POST /api/v1/spatial/optimize — no stubs — so
 * they skip-with-note when a plain `npm run preview` 403s the in-browser POST
 * via the wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; the
 * ebatt.ai `routes` binding presents Host/Origin as http://ebatt.ai — does NOT
 * occur on a production-shaped origin, and `npm run preview:local` avoids it —
 * see e2e/design-studio/rack-mode.runtime.spec.ts). The
 * deterministic §8.A verdict lives in scripts/verify-dc-send-runtime.ts.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is
 * provided — `next dev` cannot populate __cloudflare-context__.
 */
// EBATT-375 Sprint 4: importing `test` from the composed fixture IS the opt-in
// mechanism (auto-update.runtime.spec.ts:39-45 precedent) — it attaches BOTH the
// EBATT-354 event recorder and this item's deadline recorder. `Page` moves to a
// type-only import: the fixture module re-exports only `expect`.
import type { Page } from "@playwright/test";
import { test, expect } from "./fixtures/deadline-probe.fixture";
// Relative (not "@/") imports per the e2e house rule; the type import is
// erased at compile time — no runtime src/ dependency.
import { SESSION_CONFIG } from "../src/lib/auth/types";
// EBATT-684 (A2): the payloads come from the seed module, so the seeded
// escalation snapshots and these assertions cannot drift.
import {
  ESCALATED_PROJECT_IDS,
  FIXTURE,
  REC_12956,
  REQUIREMENT,
} from "../scripts/seed-design-studio-e2e";
import type { DcRecommendApiResult } from "../src/lib/dc-systems/configurator-form";
// EBATT-379 Sprint 3: the DC BOM render discriminator. Six candidate breaks
// produce [S6-2]'s single observable (a `DC system` cell that never appears);
// these four name which one holds, from a reading taken after the deadline has
// already expired. Nothing here changes whether the row passes.
import {
  captureDcOptimizeExchange,
  readBomRenderState,
  classifyBomRenderState,
  formatBomRenderMarker,
} from "./fixtures/dc-bom-render-state";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const WIZARD_PATH = "/tools/dc-system-configurator";
const STUDIO_PATH = "/design-studio";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const ESCALATE_PATH_RE = /\/api\/v1\/projects\/[^/]+\/design\/from-standard-system$/;
const ENSURED_PROJECT_ID = "e2e-escalation-project";
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** EBATT-379 Sprint 5, Arm A. MUST stay numerically equal to
 *  SEND_OPTIMIZE_BODY_12956.room in scripts/verify-dc-send-runtime.ts —
 *  [S6-2] and the browser-free gate were never testing the same room
 *  (docs/test-plans/EBATT-379-bom-render-diagnosis.md §4). Pinned against that
 *  literal by src/__tests__/e2e/dc-bom-render-instrumentation-guard.test.ts so
 *  the two can never drift again. */
const GATE_ROOM = { length: 10, width: 8, height: 3 } as const;

/** Test-1 stub fixture (the ebatt-305 donor envelope); cheapest === smallest
 *  (same id) → the single merged "Cheapest & smallest" card. */
const RECOMMEND_RESULT: DcRecommendApiResult = {
  requirement: REQUIREMENT,
  recommendation: { cheapest: REC_12956, smallest: REC_12956, candidateCount: 676, deliveryEstimated: true },
  skippedOriginRows: 0,
};

/** Await the next POST response on `pathname`; null if it never answered.
 *  Callers skip-with-note on non-2xx (the wrangler-route Host/Origin 403 under
 *  plain `npm run preview`; No-Smoke/iwo-dbos-stack#46). */
function waitForPost(page: Page, pathname: string, timeout: number): Promise<number | null> {
  return page
    .waitForResponse(
      (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === pathname,
      { timeout },
    )
    .then((resp) => resp.status())
    .catch(() => null);
}

const fulfillJson = (payload: unknown): { status: number; contentType: string; body: string } => ({
  status: 200, contentType: "application/json", body: JSON.stringify(payload),
});

test("[S6-1] send action — wizard card click POSTs the cheapest 12956 escalation (version 1) and lands on /design-studio?projectId=", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // The exact useAuthCheck contract + the two wizard flows, stubbed (the
  // ebatt-305 donor pattern) — deterministic with no seeded D1, no cookies.
  await page.route("**/api/auth/check", (route) =>
    route.fulfill(fulfillJson({
      authenticated: true,
      user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
    })),
  );
  await page.route("**/api/v1/dc-systems/calculate", (route) =>
    route.fulfill(fulfillJson({ success: true, result: REQUIREMENT, metadata: {} })),
  );
  await page.route("**/api/v1/dc-systems/recommend", (route) =>
    route.fulfill(fulfillJson({ success: true, result: RECOMMEND_RESULT, metadata: {} })),
  );
  // EBATT-684: no active project → ensure-default, then the escalation POST.
  await page.route("**/api/v1/project-context/ensure-default", (route) =>
    route.fulfill(fulfillJson({ success: true, result: { id: ENSURED_PROJECT_ID }, metadata: {} })),
  );
  await page.route(ESCALATE_PATH_RE, (route) =>
    route.fulfill(fulfillJson({ success: true, result: { projectId: ENSURED_PROJECT_ID }, metadata: {} })),
  );

  await page.goto(WIZARD_PATH);
  // The §2.3 defaults leave exactly these two fields empty (the ebatt-305
  // donor drive path); filling them makes the form valid.
  await page.locator("#dc-load-power-1").fill("5000");
  await page.locator("#dc-load-duration-1").fill("300");
  await page.getByRole("button", { name: "Get recommendations" }).click();
  await expect(page.getByText("Cheapest & smallest")).toBeVisible();

  const escalationRequest = page.waitForRequest(
    (req) => req.method() === "POST" && ESCALATE_PATH_RE.test(new URL(req.url()).pathname),
  );
  await page.getByRole("button", { name: "Send to Design Studio" }).click();
  const body = (await escalationRequest).postDataJSON() as { standardSystemId: number; version: number; choice: string };
  expect(body.standardSystemId).toBe(12956);
  expect(body.version).toBe(1);
  expect(body.choice).toBe("cheapest"); // the merged card's documented tie

  await page.waitForURL(
    (url) => url.pathname === STUDIO_PATH && url.searchParams.get("projectId") === ENSURED_PROJECT_ID,
  );
});

test("[S6-2] arrival + placement — seeded 12956 payload: DC summary, Generate, BOM 'DC system' row + Enclosures 2 — live Worker + real optimize", async ({ page, context, baseURL, deadline }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

  // Forge the seeded user session: the real optimize POST resolves the opaque
  // cookie via getSession() (the design-studio donor pattern).
  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL }]);

  await page.goto(`${STUDIO_PATH}?projectId=${ESCALATED_PROJECT_IDS.rec12956}`);
  // Arrival: the studio derives the held DC system from the escalated project → design mode + summary.
  await expect(page.getByText("GEN-108V-750AH")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Eaton", { exact: true })).toBeVisible();
  await expect(page.getByTestId("studio-section-batteries").getByText("Price on request · 2019-2020")).toBeVisible();

  // EBATT-379 Sprint 5 (Arm A). The studio's INITIAL_FORM room is 5×4×3 and this
  // row's project holds no room to overwrite it, so the browser was posting a room
  // the browser-free gate never posts — the measured cause of this row's failure
  // (break 2, no-commit-short-placement). Align the two. Outside every measured
  // window: the deadline below has not opened yet and the capture is not yet
  // registered, so this cannot perturb what it measures (spec §7.2).
  await page.getByTestId("design-room-length").fill(String(GATE_ROOM.length));
  await page.getByTestId("design-room-width").fill(String(GATE_ROOM.width));
  await page.getByTestId("design-room-height").fill(String(GATE_ROOM.height));
  // A silent no-op fill would read downstream as a placement failure and send the
  // next sprint back around the table for the wrong reason. Assert it landed.
  await expect(page.getByTestId("design-room-length")).toHaveValue(String(GATE_ROOM.length));
  await expect(page.getByTestId("design-room-width")).toHaveValue(String(GATE_ROOM.width));
  await expect(page.getByTestId("design-room-height")).toHaveValue(String(GATE_ROOM.height));

  // EBATT-379 Sprint 3 — capture, never intercept: a passive ONE-SHOT response
  // wait registered before the click, on the same predicate waitForPost uses. No
  // route handler, no in-page script, no added wait; the instrument must not
  // change the outcome it measures (spec §7.2; EBATT-375 Sprint 4's 09d5a5b7
  // revert is the standing demonstration). It replaces this row's waitForPost
  // call rather than sitting alongside it — one wait, not two — and carries the
  // status the skip below already needed. [S6-3] keeps waitForPost unchanged.
  const optimizeExchange = captureDcOptimizeExchange(page, OPTIMIZE_PATH, 45_000);
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const exchange = await optimizeExchange;
  test.skip(
    exchange.status < 200 || exchange.status >= 300,
    // "no response" where this note used to read "null": the -1 sentinel means
    // no optimize response was observed at all, and printing -1 would read as a
    // status code. Every other word is unchanged.
    `spatial/optimize POST returned ${exchange.status === -1 ? "no response" : exchange.status} — ` +
      `403s only under plain npm run ` +
      `preview (the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); returns 2xx under ` +
      `npm run preview:local, and never on a production origin. The browser-free ` +
      `probe (scripts/verify-dc-send-runtime.ts) carries the deterministic §8.A verdict.`,
  );

  // BOM (PRD §9 P4 browser half): the dc-system row + the DC summary strip.
  // EBATT-375 Sprint 4: this stray's 30 000 ms deadline. Its record establishes
  // whether paints and main-thread lag were healthy across the whole 30 s window
  // — spec §2.4's C3 discriminator. Budget unchanged; `measure` re-throws, so the
  // stray stays red exactly as today.
  try {
    await deadline.measure("stray.dcSend.S6-2.bomCell", 30_000, () =>
      expect(page.getByRole("cell", { name: "DC system", exact: true })).toBeVisible({ timeout: 30_000 }),
    );
  } catch (error) {
    // EBATT-379 Sprint 3. Strictly OUTSIDE the window under study: measure() has
    // already thrown, so reading here cannot dilate a deadline that has closed.
    // One line, greppable out of the CI job log ([DC_BOM_RENDER]); reading it is
    // a later sprint's job. `console.log` per the deadline-probe.ts:16 precedent.
    const state = await readBomRenderState(page, exchange);
    console.log(formatBomRenderMarker("ebatt-306-dc-send", state, classifyBomRenderState(state)));
    // The ORIGINAL error, unmodified — the row stays exactly as red as it is
    // today. Swallowing or wrapping this would turn [S6-2] green without fixing
    // anything, which is the precise accident spec §7.2 exists to prevent.
    throw error;
  }
  await expect(page.locator("div", { hasText: /^Enclosures2$/ })).toBeVisible();
});

test("[S6-3] infeasibility — seeded 10775-shaped payload in the default 5×4×3 room: exact message, no crash — live Worker + real optimize", async ({ page, context, baseURL, deadline }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL }]);

  await page.goto(`${STUDIO_PATH}?projectId=${ESCALATED_PROJECT_IDS.rec10775}`);
  await expect(page.getByTestId("studio-section-batteries").getByText("Price on request · 2019-2020")).toBeVisible({ timeout: 30_000 });

  const optimizeResponse = waitForPost(page, OPTIMIZE_PATH, 45_000);
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const optimizeStatus = await optimizeResponse;
  test.skip(
    optimizeStatus === null || optimizeStatus < 200 || optimizeStatus >= 300,
    `spatial/optimize POST returned ${optimizeStatus} — the wrangler-route Host/Origin ` +
      `403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46; 2xx under npm run ` +
      `preview:local); the browser-free probe carries the deterministic verdict.`,
  );

  // §3 step 6, byte-exact (em-dash U+2014, multiplication sign U+00D7,
  // two-decimal slot dims, String()-trimmed room dims).
  // EBATT-375 Sprint 4: the second stray's 30 000 ms deadline (spec §5
  // Sprint 4 case 4 — expect elapsedMs ≈ 30 000, outcome "expired"). The
  // §3-step-6 message below is MOVED verbatim, never retyped: em-dash U+2014,
  // multiplication sign U+00D7, two-decimal slot dims. Budget unchanged.
  await deadline.measure("stray.dcSend.S6-3.infeasibilityMessage", 30_000, () =>
    expect(
      page.getByText(
        "DC enclosure slot 18.40 × 0.80 m does not fit a 5 × 4 m room — increase the room size.",
      ),
    ).toBeVisible({ timeout: 30_000 }),
  );
  // No crash: the design form (Generate + the held DC summary's Remove
  // action) is still mounted — no route error boundary replaced the page.
  await expect(page.getByRole("button", { name: "Generate Layout" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Remove DC system" })).toBeVisible();
});
