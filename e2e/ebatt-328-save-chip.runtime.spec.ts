/**
 * EBATT-328 §8.A runtime acceptance (Sprint 3) — proves, on a REAL Workers
 * preview (not a vitest mock), that the IEEE 485 (Cosmic) SaveChip +
 * AttachToProjectModal wiring actually mounts, opens, and dispatches a save on
 * the live edge (green vitest ≠ working edge — cf. drawings-500, #304).
 *
 *   §8.A #1 (structural, anonymous): drive the Cosmic IEEE 485 calculator to a
 *          result, assert the SaveChip (data-testid="ieee485-save-chip") renders
 *          reading "Save to project", and that clicking it opens the shared
 *          AttachToProjectModal (the "Save to a project" dialog). No auth — the
 *          Calculate path is client-side; this proves chip + modal mount and
 *          interact on the real runtime.
 *   §8.A #2 (auth-stubbed save round-trip, route-intercepted): with auth +
 *          projects + doc-register/save stubbed, pick a project in the modal and
 *          assert POST /api/v1/doc-register/save FIRES and the chip flips to
 *          "Saved to … ✓" with a /projects/{id} link. This is the authoritative
 *          guard for R1 — it proves the save runs against the just-attached
 *          project rather than silently no-opping on the stale project=null
 *          closure the spec's naïve onSave would have captured.
 *
 * This self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is provided
 * (E2E_PREVIEW_BASE_URL). It is auto-discovered by the `**\/*.runtime.spec.ts`
 * glob and runs NON-BLOCKING in e2e-runtime-acceptance.yml — NOT an in-dispatch
 * gate (the local-preview hang #333 / iwo-dbos-stack#43 has blocked in-dispatch
 * runtime probing on every client-only sprint of this program). Case #2 forges no
 * session — it stubs auth via page.route, per the ebatt-305 idiom — so it needs
 * no seeded D1.
 *
 * The route is /tools/ieee-485-battery-sizing (the spec's /tools/ieee485-sizing
 * does not exist — verified against src/app/tools/, matching the existing
 * ieee485-323-h2-bridge.runtime.spec.ts correction). The Cosmic variant is the
 * default UI, so a bare goto renders it with no flag handling.
 */
import { test, expect } from "@playwright/test";
// EBATT-371 Sprint 2: one shared owner of the "was the compute accepted?"
// verdict, so the three specs that drive this calculator cannot drift apart.
import { clickCalculateAndAssertAccepted } from "./fixtures/ieee485-compute";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const PAGE_PATH = "/tools/ieee-485-battery-sizing";

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/** Drive the Cosmic IEEE 485 calculator to a sizing result (mirrors the proven
 *  ieee485-323-h2-bridge idiom — stable id-prefix + role locators). */
async function computeSizing(page: import("@playwright/test").Page): Promise<void> {
  await page.getByRole("button", { name: "+ Add Load" }).click();
  await page.locator('input[id^="load-power-"]').first().fill("10");
  await page.locator('input[id^="load-start-"]').first().fill("0");
  await page.locator('input[id^="load-end-"]').first().fill("180");
  // EBATT-371 §2.3: every locator above lands on the PRE-SEEDED row, while
  // `+ Add Load` appended a SECOND row seeded at zero power — which the server
  // rejects at loads.1.power, leaving the whole result block unmounted. Its
  // start/end defaults (0 → 60) are already valid.
  await page.locator('input[id^="load-power-"]').last().fill("10");
  await clickCalculateAndAssertAccepted(page);
}

test("[§8.A #1] anonymous: SaveChip renders on a result and clicking opens the attach modal", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  // A route-2xx here is itself part of the §8.A guard (the throwing-
  // useProjectContext modal was added to the tree — the page must still render).
  const resp = await page.goto(PAGE_PATH);
  expect(resp, "GET /tools/ieee-485-battery-sizing returned no response").not.toBeNull();
  expect(
    resp!.status() >= 200 && resp!.status() < 400,
    `page returned ${resp!.status()} (expected 2xx/3xx, not 5xx)`,
  ).toBe(true);

  await computeSizing(page);

  const chip = page.getByTestId("ieee485-save-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).toHaveText("Save to project");

  // No active project → clicking opens the shared AttachToProjectModal.
  await chip.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.getByText("Save to a project")).toBeVisible();
});

test("[§8.A #2] auth-stubbed: pick a project → POST doc-register/save fires → chip flips to Saved", async ({
  page,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const PROJECT_ID = "proj-e2e-328";
  const PROJECT_NAME = "E2E Save Chip Project";

  // Authenticated (useAuthCheck contract: 200 + authenticated + complete user).
  await page.route("**/api/auth/check", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        authenticated: true,
        user: { id: "e2e-user", email: "e2e@example.com", role: "user" },
      }),
    }),
  );

  // activate(id): GET /api/v1/projects/{id} → apiFetch expects { success, result:{ project } }.
  await page.route("**/api/v1/projects/*", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          project: {
            id: PROJECT_ID,
            name: PROJECT_NAME,
            stage: 1,
            stageStatuses: {},
            application: null,
            roomDimensions: null,
            temperatureRangeC: null,
          },
        },
      }),
    });
  });

  // listProjects(): GET /api/v1/projects[?…] → apiFetch expects { success, result:{ projects:[] } }.
  // Trailing `*` required to match the app's `?limit=50` — see the comment at
  // e2e/ebatt-330-dcsc-persistence.runtime.spec.ts:181 for why (EBATT-368 Sprint 7).
  await page.route("**/api/v1/projects*", (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    return route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          projects: [
            { id: PROJECT_ID, name: PROJECT_NAME, stage: 1, updatedAt: "2026-07-18T00:00:00Z" },
          ],
        },
      }),
    });
  });

  // POST /api/v1/doc-register/save → useSaveToProject success contract
  // (res.ok && json.success === true).
  await page.route("**/api/v1/doc-register/save", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    return route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({
        success: true,
        result: {
          docRegisterId: "reg-e2e",
          docVersionId: "ver-e2e",
          revisionLetter: "A",
          docNumber: "E2E-IEEE485-001",
          sha256: "a".repeat(64),
          createdAt: "2026-07-18T00:00:00Z",
        },
        metadata: {},
      }),
    });
  });

  await page.goto(PAGE_PATH);
  await computeSizing(page);

  const chip = page.getByTestId("ieee485-save-chip");
  await expect(chip).toBeVisible({ timeout: 60_000 });
  await expect(chip).toHaveText("Save to project");

  // Click with no active project → attach modal → pick the stubbed project.
  const savePost = page.waitForRequest(
    (req) =>
      req.url().includes("/api/v1/doc-register/save") && req.method() === "POST",
    { timeout: 60_000 },
  );
  await chip.click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.getByTestId("attach-project-row").first().click();

  // R1: the post-attach save must actually fire against the attached project.
  await savePost;

  // …and the chip flips to the saved affordance with a link into the project.
  await expect(page.getByTestId("ieee485-save-chip")).toContainText(
    `Saved to ${PROJECT_NAME} ✓`,
    { timeout: 60_000 },
  );
  await expect(
    page.locator(`a[href="/projects/${PROJECT_ID}"]`),
  ).toBeVisible();
});
