/**
 * EBATT-580 §8.A browser legs: the admin Components tab on a REAL Workers preview
 * (playwright.preview.config.ts; run by the NON-BLOCKING e2e-runtime-browser job).
 * The browser-free legs RA-580a–i (required ebatt-269-runtime job) prove the routes;
 * these prove what only a browser sees: /admin-13 renders its tabs after a
 * client-side /api/auth/check (ebatt-472 spec header), so SSR HTML has no tab body.
 * Admin session forged from scripts/seed-admin-role-update-e2e.ts (472 precedent).
 *
 * This file is deliberately NON-BLOCKING: e2e-runtime-browser.yml is
 * `continue-on-error: true`, path-filtered, and never a required context. It is
 * NOT the §8.A gate and must not be reported as the Runtime Acceptance evidence.
 *
 * Prerequisites:
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc   (0080 seeds the catalogue)
 *   npx tsx scripts/seed-admin-role-update-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an
 * external preview URL is provided — the ebatt-472 guard, copied verbatim.
 */
import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
// Relative (not "@/") imports: the ebatt-472 spec precedent.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { COMPONENT_CSV_COLUMNS } from "../src/lib/components/types";
import { FIXTURE } from "../scripts/seed-admin-role-update-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const UI_TIMEOUT_MS = 30_000;
const TEST_TIMEOUT_MS = 120_000;

/** Skip outside the Workers-runtime config; otherwise return the required baseURL. */
function requireRuntime(baseURL: string | undefined): string {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  return baseURL;
}

async function openComponentsTab(page: Page, baseURL: string): Promise<void> {
  await page.context().addCookies([{ name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.adminSessionId, url: baseURL }]);
  await page.goto(`${baseURL}/admin-13`);
  await page.getByRole("button", { name: "Components", exact: true }).click({ timeout: UI_TIMEOUT_MS });
  await expect(page.getByRole("heading", { name: "Component Catalog" })).toBeVisible({ timeout: UI_TIMEOUT_MS });
  await expect(page.getByTestId("component-row").first()).toBeVisible({ timeout: UI_TIMEOUT_MS });
}

async function filterClass(page: Page, cls: string): Promise<void> {
  await page.getByLabel("Component class").selectOption(cls);
}

test("[580-B1] the Components tab shows class and review counts from the seeded catalogue", async ({ page, baseURL }) => {
  const base = requireRuntime(baseURL);
  await openComponentsTab(page, base);
  await expect(page.getByTestId("component-class-counts")).toHaveText(/Total [1-9]\d*/);
  await expect(page.getByTestId("component-review-counts")).toContainText("Unreviewed");
});

test("[580-B2] the class filter narrows the table to sub-racks only", async ({ page, baseURL }) => {
  const base = requireRuntime(baseURL);
  await openComponentsTab(page, base);
  await filterClass(page, "subrack");
  expect(await page.getByTestId("component-row").count()).toBeGreaterThanOrEqual(1);
  const classes = await page.getByTestId("component-class").allTextContents();
  expect(classes.every((c) => c.trim() === "subrack")).toBe(true);
});

test("[580-B3] the review column is read-only", async ({ page, baseURL }) => {
  const base = requireRuntime(baseURL);
  await openComponentsTab(page, base);
  await filterClass(page, "subrack");
  const row = page.getByTestId("component-row").first();
  const id = (await row.locator("td").first().textContent())?.trim() ?? "";
  expect(id).not.toBe("");
  await expect(row.getByTestId("component-review-status")).toHaveText(/^(Unreviewed|Verified|Flagged)$/);
  await expect(page.getByRole("group", { name: `Review status of ${id}`, exact: true })).toHaveCount(0);
  // A direct status edit is refused, so nothing is written and no restore is needed.
  const refused = await page.request.patch(
    `${base}/api/v1/admin/components/${encodeURIComponent(id)}`,
    { data: { review_status: "flagged" } },
  );
  expect(refused.status()).toBe(400);
});

test("[580-B4] Export CSV downloads the dated file whose header is the COMPONENT_CSV_COLUMNS contract", async ({ page, baseURL }) => {
  const base = requireRuntime(baseURL);
  await openComponentsTab(page, base);
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: UI_TIMEOUT_MS }),
    page.getByRole("button", { name: "Export CSV" }).click(),
  ]);
  // The server's Content-Disposition name, not the client fallback "components-export.csv".
  expect(download.suggestedFilename()).toMatch(/^ebatt-components-\d{4}-\d{2}-\d{2}\.csv$/);
  const path = await download.path();
  expect(path).not.toBeNull();
  const text = await readFile(path as string, "utf8");
  expect(text.split("\n")[0]).toBe(COMPONENT_CSV_COLUMNS.join(","));
});
