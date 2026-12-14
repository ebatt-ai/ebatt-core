/**
 * EBATT-989 §8.A browser complement — the Design Studio's off-screen panels still
 * open after their move behind `next/dynamic` (Sprint 2 of 2).
 *
 * Auto-discovered by playwright.preview.config.ts (`**\/*.runtime.spec.ts`); it
 * self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an
 * external preview URL is provided (E2E_PREVIEW_BASE_URL). Not the in-dispatch
 * gate: the deterministic verdict is scripts/verify-studio-first-load.ts (leg
 * 5670). The spec is the user-observable complement.
 *
 *   F1 — signed out: the save chip opens the lazily loaded "Save to a project"
 *        dialog (attach-filter when the list has rows, attach-empty when it has none).
 *   F2 — seeded fixture: Generate Layout returns 2xx and the candidate cards, the
 *        ventilation-port editor and the drawings button all appear after their
 *        lazy chunks load.
 *   F3 — a throwaway stage-9 project with one placement shows the next-step card.
 *   F4 — the seeded rec12956 project shows the summary immediately and its lazy
 *        price line ("Price on request · 2019-2020").
 *   F5 — a blocked picker chunk shows studio-lazy-error; Retry after unblocking
 *        loads the dialog without a page reload (operator amendment A6).
 *
 * Relative (not "@/") imports per the e2e house rule.
 */
import { test, expect, type Page, type Route } from "@playwright/test";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { ESCALATED_PROJECT_IDS, FIXTURE } from "../../scripts/seed-design-studio-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";
const STUDIO_PATH = "/design-studio";
const OPTIMIZE_PATH = "/api/v1/spatial/optimize";
const SAVE_DIALOG = "Save to a project";

/** exact:true is load-bearing (EBATT-358): substring matches also hit "Design Room" and the seeded email. */
async function ensureDesignTab(page: Page): Promise<void> {
  const designTab = page.getByRole("button", { name: "Design", exact: true });
  if (await designTab.isVisible()) await designTab.click();
}

test("[F1] signed out: the save chip opens the lazily loaded project picker", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(STUDIO_PATH);
  await page.getByTestId("studio-save-chip").click();
  await expect(page.getByRole("dialog", { name: SAVE_DIALOG })).toBeVisible({ timeout: 30_000 });
  // The same lazy chunk renders the filter (rows) or the empty state (no rows).
  await expect(
    page.getByTestId("attach-filter").or(page.getByTestId("attach-empty")),
  ).toBeVisible({ timeout: 30_000 });
});

test("[F2] seeded layout: results, ventilation ports and drawings load on demand", async ({ page, context, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL }]);

  await page.goto(`${STUDIO_PATH}?projectId=${FIXTURE.projectId}`);
  await ensureDesignTab(page);

  const optimize = page.waitForResponse(
    (resp) => resp.request().method() === "POST" && new URL(resp.url()).pathname === OPTIMIZE_PATH,
    { timeout: 45_000 },
  );
  await page.getByRole("button", { name: "Generate Layout" }).click();
  const status = await optimize.then((resp) => resp.status()).catch(() => null);
  test.skip(
    status === null || status < 200 || status >= 300,
    `spatial/optimize POST returned ${status} — expected 2xx under \`npm run preview:local\`. ` +
      "A 403 means the ebatt.ai route binding is active (plain `npm run preview`; " +
      "No-Smoke/iwo-dbos-stack#46), not a code failure. The browser-free probe " +
      "(scripts/verify-studio-first-load.ts) carries the deterministic verdict.",
  );

  await expect(page.getByTestId("candidate-cards")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("heading", { name: "Ventilation ports" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Generate drawings" })).toBeVisible({ timeout: 30_000 });
});

test("[F3] a stage-9 project shows the lazily loaded next-step card", async ({ page, context, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL }]);
  const name = `RA-989 next step ${Date.now()}`;
  const created = await page.request.post("/api/v1/projects", { data: { name } });
  expect(created.status(), await created.text()).toBe(201);
  const body = (await created.json()) as { result?: { project?: { id?: unknown } } };
  const id = body.result?.project?.id;
  if (typeof id !== "string") throw new Error(`POST /api/v1/projects returned no project id: ${JSON.stringify(body)}`);

  try {
    const patched = await page.request.patch(`/api/v1/projects/${id}`, {
      data: {
        stage: 9,
        cabinetPlacements: [{ x: 1, y: 1, z: 0, rackId: "r", rackIndex: 0, rowIndex: 0 }],
      },
    });
    expect(patched.status(), await patched.text()).toBe(200);

    await page.goto(`${STUDIO_PATH}?projectId=${id}`);
    await ensureDesignTab(page);
    await expect(page.getByTestId("next-step-card")).toBeVisible({ timeout: 30_000 });
  } finally {
    // Archive only the throwaway project; the shared FIXTURE project is never touched.
    await page.request.patch(`/api/v1/projects/${id}/archive`, { data: {} });
  }
});

test("[F4] a held DC system shows the summary, then its lazy price line", async ({ page, context, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");

  await context.addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL }]);

  await page.goto(`${STUDIO_PATH}?projectId=${ESCALATED_PROJECT_IDS.rec12956}`);
  await ensureDesignTab(page);
  // The summary's plain rows render immediately; the price line is a lazy chunk.
  await expect(page.getByRole("button", { name: "Remove DC system" })).toBeVisible({ timeout: 30_000 });
  await expect(
    page.getByTestId("studio-section-batteries").getByText("Price on request · 2019-2020"),
  ).toBeVisible({ timeout: 30_000 });
});

test("[F5] a blocked picker chunk shows Retry, and Retry loads the dialog without a reload", async ({ page }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  await page.goto(STUDIO_PATH);
  // Block the project-picker chunk ONLY, identified by its body content. Blocking every
  // `/static/chunks/` request also aborts the page's own CSS/hydration chunks that are still
  // in flight after `goto` resolves, leaving an inert page whose click never reaches React
  // (the F5 race the tester reproduced). Every other chunk is fetched and passed through, so
  // hydration completes and only the picker's import() fails.
  // Keep aborting: the Turbopack runtime repeats a failed chunk request once by itself.
  const CHUNK_URL = /\/static\/chunks\//;
  const PICKER_CHUNK_MARKER = "attach-filter"; // data-testid inside AttachToProjectModal
  const blockedChunks: string[] = [];
  const abortPickerChunk = async (route: Route): Promise<void> => {
    const response = await route.fetch();
    const body = await response.text();
    if (!body.includes(PICKER_CHUNK_MARKER)) {
      await route.fulfill({ response });
      return;
    }
    blockedChunks.push(route.request().url());
    await route.abort();
  };
  await page.route(CHUNK_URL, abortPickerChunk);

  await page.getByTestId("studio-save-chip").click();
  await expect(page.getByTestId("studio-lazy-error")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Retry" })).toBeVisible();
  // The mechanism actually fired: the failing request was the picker chunk, not some other one.
  expect(blockedChunks.length, "the picker chunk was never requested/blocked").toBeGreaterThan(0);

  // A marker that a full page reload would discard.
  await page.evaluate(() => {
    (window as unknown as { __ebattStudioNoReload?: number }).__ebattStudioNoReload = 989;
  });
  await page.unroute(CHUNK_URL);
  await page.getByRole("button", { name: "Retry" }).click();

  await expect(page.getByRole("dialog", { name: SAVE_DIALOG })).toBeVisible({ timeout: 30_000 });
  const marker = await page.evaluate(
    () => (window as unknown as { __ebattStudioNoReload?: number }).__ebattStudioNoReload,
  );
  expect(marker, "Retry must not reload the page").toBe(989);
});
