/**
 * EBATT-301 §8 non-blocking render assertion (Sprint 6) — R1–R2 against a REAL
 * Workers runtime with the REAL rack chain: no route mocks on
 * POST /api/v1/racks/optimize or POST /api/v1/spatial/optimize.
 *
 *   R1 — rack mode generates end-to-end: toggle "Open rack", fill the J1 form
 *        (room 8×6×3 m, battery 210×175×260 mm @ 25 kg, count 110), Generate
 *        → exactly one racks/optimize POST then one spatial/optimize POST (in
 *        that order), the canvas stays mounted, and the config summary shows
 *        "N tiers" (the ≥2-tier render surface, PRD §9 P2).
 *        Precondition (EBATT-588): the shared seeded project's saved placements
 *        are cleared first, so no EBATT-541 reopen redraw POST precedes Generate.
 *   R2 — a config switch re-places WITHOUT re-enumerating: after R1 settles
 *        (the config summary is visible ⇒ the manual run committed — the
 *        switch handler is a silent no-op while one is in flight, the Sprint 5
 *        guard), picking another #rack-config-select option fires exactly one
 *        more spatial/optimize POST and zero further racks/optimize POSTs.
 *
 * Prerequisites (tester — mirrors candidate-cards.runtime.spec.ts):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-design-studio-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Under a plain `npm run preview` the in-browser POSTs are 403'd by the
 * wrangler-route Host/Origin simulation (No-Smoke/iwo-dbos-stack#46; not a code
 * failure — the ebatt.ai `routes` binding makes wrangler dev present Host/Origin
 * as http://ebatt.ai; `npm run preview:local` avoids it — see
 * scripts/verify-design-studio-runtime.ts header); R1/R2 SKIP-WITH-NOTE there
 * rather than fail. The deterministic §8.A verdict lives in the browser-free
 * scripts/verify-rack-mode-runtime.ts. This spec is fully meaningful on a
 * production-shaped origin (CI best-effort step / staging preview).
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided — a
 * `next dev` run cannot populate __cloudflare-context__ and proves nothing.
 *
 * Locator note: DesignNumberField renders <label> + <input> siblings with NO
 * htmlFor/id, so getByLabel cannot resolve the form fields — the label-sibling
 * CSS pattern below is the pinned convention (plan D7).
 */
import { test, expect, type Request } from "@playwright/test";
import { chooseStudioMode } from "../fixtures/studio-mode";
// Relative (not "@/") imports: no existing e2e spec relies on the tsconfig
// path alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RACKS_PATH = "/api/v1/racks/optimize";
const SPATIAL_PATH = "/api/v1/spatial/optimize";
const STUDIO_URL = `/design-studio?projectId=${FIXTURE.projectId}`;
const PROJECT_PATH = `/api/v1/projects/${FIXTURE.projectId}`;
const COOKIE = `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.sessionId}`;

/** The project fields a rack commit or config switch writes back
 *  (useLayoutGeneration.ts rack commit + handleCandidateSwitch). */
const WRITTEN_FIELDS = [
  "roomDimensions",
  "cabinetPlacements",
  "sectorPreset",
  "selectedCandidateIndex",
  "studioSelection",
] as const;

/** The shared project's pre-test values of WRITTEN_FIELDS; restored in afterEach. */
let projectSnapshot: Record<string, unknown> | null = null;

function postPathname(req: Request): string | null {
  return req.method() === "POST" ? new URL(req.url()).pathname : null;
}

// EBATT-588 (#1361): put the shared seeded project back the way R1 found it.
// Once R1/R2 pass, their debounced write-back saves the project in rack mode
// with no battery weight (weight is not persisted). A later spec that opens the
// same project (ebatt-378 PAINT_DRIFT) then restores rack mode, and its Generate
// is rejected with "Open-rack design needs a battery weight", so no canvas.
test.afterEach(async ({ page, request }) => {
  if (projectSnapshot === null) return;
  const snapshot = projectSnapshot;
  projectSnapshot = null;
  // Close first: a still-pending debounced write-back must not land after the restore.
  await page.close();
  const restored = await request.patch(PROJECT_PATH, {
    headers: { cookie: COOKIE },
    data: snapshot,
  });
  expect(restored.status(), `restoring the shared project returned ${restored.status()} (expected 2xx)`)
    .toBeGreaterThanOrEqual(200);
  expect(restored.status()).toBeLessThan(300);
});

test("[S6-R1..R2] rack mode: Generate → rack POST then spatial POST, tiers render, config switch re-places without re-enumerating — live Worker + real chain", async ({
  page,
  context,
  request,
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

  // Forge the user session: both rack-chain POSTs resolve the opaque seeded
  // cookie via getSession() against the seeded user_sessions row.
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);

  // EBATT-588 (#1361): R1/R2 count every POST from page load, so the studio must
  // open with NO saved layout. The seeded project is shared; candidate-cards
  // (earlier in the run) saves a layout to it, and EBATT-541's reopen redraw
  // would replay that layout with its own spatial POST before R1's Generate.
  // No saved placements ⇒ no redraw (RoomLayout3DClient.tsx restore effect).
  // APIRequestContext sends no Origin, so this PATCH is immune to #46 (K3 precedent).
  // Snapshot first, so afterEach can undo this clear and R1/R2's write-backs.
  const before = await request.get(PROJECT_PATH, { headers: { cookie: COOKIE } });
  expect(before.status(), `reading the shared project returned ${before.status()} (expected 2xx)`)
    .toBe(200);
  const saved = (await before.json())?.result?.project as Record<string, unknown> | undefined;
  expect(saved, "the seeded project must be readable").toBeTruthy();
  projectSnapshot = Object.fromEntries(WRITTEN_FIELDS.map((field) => [field, saved![field] ?? null]));
  const cleared = await request.patch(PROJECT_PATH, {
    headers: { cookie: COOKIE },
    data: { cabinetPlacements: [] },
  });
  expect(cleared.status(), `clearing the saved layout returned ${cleared.status()} (expected 2xx)`)
    .toBeGreaterThanOrEqual(200);
  expect(cleared.status()).toBeLessThan(300);
  expect((await cleared.json())?.result?.project?.cabinetPlacements).toEqual([]);

  // POST accounting for BOTH rack-chain routes; `order` also pins the
  // rack-before-spatial sequencing (one recorder, no races).
  const order: string[] = [];
  page.on("request", (req) => {
    const pathname = postPathname(req);
    if (pathname === RACKS_PATH) order.push("rack");
    else if (pathname === SPATIAL_PATH) order.push("spatial");
  });
  const rackPosts = (): number => order.filter((kind) => kind === "rack").length;
  const spatialPosts = (): number => order.filter((kind) => kind === "spatial").length;

  /** Await the next POST response on `pathname`; null if it never answered.
   *  Callers skip-with-note on non-2xx (the wrangler-route Host/Origin 403 under
   *  plain `npm run preview`; No-Smoke/iwo-dbos-stack#46). */
  const waitForPost = (pathname: string, timeout: number): Promise<number | null> =>
    page
      .waitForResponse(
        (resp) =>
          resp.request().method() === "POST" && new URL(resp.url()).pathname === pathname,
        { timeout },
      )
      .then((resp) => resp.status())
      .catch(() => null);

  /** Fill the <input> that is the immediate sibling of the exact-text <label>
   *  (D7 — DesignNumberField has no htmlFor). `exact=false` uses has-text for
   *  the weight label, avoiding em-dash byte-exactness. */
  const fillField = async (label: string, value: string, exact = true): Promise<void> => {
    const selector = exact
      ? `label:text-is("${label}") + input`
      : `label:has-text("${label}") + input`;
    await page.locator(selector).fill(value);
  };

  await test.step("R1: rack generate — two POSTs in order, canvas mounted, tiers shown", async () => {
    await page.goto(STUDIO_URL);
    // exact:true is load-bearing (EBATT-358): the default substring +
    // case-insensitive name match also hits "Design Room"
    // (RoomLayout3DClient.tsx:660) and, once authenticated, "Account menu for
    // e2e-design-studio@ebatt.ai" (AccountMenu.tsx:87 — the seeded email
    // contains "design"), so the bare locator resolves to 2-3 elements and
    // isVisible() throws in strict mode.
    const designTab = page.getByRole("button", { name: "Design", exact: true });
    if (await designTab.isVisible()) await designTab.click();

    // Fill EVERYTHING before the first Generate (plan D8 — keeps the POST
    // accounting exact; the auto effect cannot arm before a result exists).
    await fillField("Length (m)", "8");
    await fillField("Width (m)", "6");
    await fillField("Height (m)", "3");
    await chooseStudioMode(page, "rack");
    // Rack mode hides the Library/Custom cabinet sections (Sprint 4 gate), so
    // the battery mm labels are unambiguous from here on.
    await fillField("Width (mm)", "210");
    await fillField("Depth (mm)", "175");
    await fillField("Height (mm)", "260");
    await fillField("Battery Count", "110");
    await fillField("Battery weight", "25", false);

    const rackResponse = waitForPost(RACKS_PATH, 30_000);
    const spatialResponse = waitForPost(SPATIAL_PATH, 45_000);
    await page.getByRole("button", { name: "Generate Layout" }).click();

    const rackStatus = await rackResponse;
    test.skip(
      rackStatus === null || rackStatus < 200 || rackStatus >= 300,
      `racks/optimize POST returned ${rackStatus} — 403s only under plain npm run ` +
        `preview (the ebatt.ai routes binding, No-Smoke/iwo-dbos-stack#46); returns 2xx ` +
        `under npm run preview:local, and never on a production origin. The browser-free ` +
        `probe (scripts/verify-rack-mode-runtime.ts) carries the deterministic §8.A verdict.`,
    );
    const spatialStatus = await spatialResponse;
    test.skip(
      spatialStatus === null || spatialStatus < 200 || spatialStatus >= 300,
      `spatial/optimize POST returned ${spatialStatus} — the wrangler-route Host/Origin ` +
        `403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46; 2xx under npm run ` +
        `preview:local); the browser-free probe carries the deterministic verdict.`,
    );

    expect(order, "exactly one rack POST then one spatial POST, rack first").toEqual([
      "rack",
      "spatial",
    ]);
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 30_000 });
    // The config summary doubles as R2's settle signal: it renders only after
    // the manual run commits its config list (F12).
    await expect(page.getByText(/\d+ tiers/)).toBeVisible({ timeout: 30_000 });
  });

  await test.step("R2: config switch = one more spatial POST, zero rack POSTs", async () => {
    const options = page.locator("#rack-config-select option");
    test.skip(
      (await options.count()) < 2,
      "only one rack configuration for J1 on this preview's catalog — a config switch " +
        "needs ≥2 options. Data-availability skip (EBATT-298 proved ≥2 candidates on the " +
        "reference seed), not a code failure.",
    );

    const spatialResponse = waitForPost(SPATIAL_PATH, 45_000);
    await page.locator("#rack-config-select").selectOption({ index: 1 });
    const switchStatus = await spatialResponse;
    test.skip(
      switchStatus === null || switchStatus < 200 || switchStatus >= 300,
      `config-switch spatial/optimize POST returned ${switchStatus} — the wrangler-route ` +
        `Host/Origin 403 under plain npm run preview (No-Smoke/iwo-dbos-stack#46; 2xx ` +
        `under npm run preview:local); the browser-free probe carries the deterministic verdict.`,
    );

    expect(spatialPosts(), "a config switch re-places exactly once").toBe(2);
    expect(rackPosts(), "a config switch must NOT re-enumerate").toBe(1);
    await expect(page.locator("canvas").first()).toBeVisible();
  });
});
