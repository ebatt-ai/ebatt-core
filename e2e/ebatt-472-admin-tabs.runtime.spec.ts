/**
 * EBATT-472 Sprint 4 — browser leg for the admin tab-registry extraction.
 *
 * The spec's §8.A gate (scripts/verify-admin-tab-registry-runtime.ts, run in
 * the REQUIRED `ebatt-269-runtime` job) is browser-free: it can prove
 * `GET /admin-13` returns 200 with the loading placeholder, but /admin-13 gates
 * its content behind a client-side `/api/auth/check` round-trip, so the fourteen
 * tab buttons are NOT in the SSR HTML. Only a real browser against a real
 * Workers runtime can assert that the registry renders and that clicking a tab
 * swaps the panel through `activeDefinition?.render(context)`.
 *
 * This leg is deliberately NON-BLOCKING: e2e-runtime-browser.yml is
 * `continue-on-error: true`, path-filtered, and never a required context. It is
 * NOT the §8.A gate and must not be reported as the Runtime Acceptance evidence.
 *
 * Prerequisites (see docs/plans/EBATT-472-sprint4-implementation-plan.md §6):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx tsx scripts/seed-admin-role-update-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set
 * by playwright.preview.config.ts) or an external preview URL is provided — a
 * `next dev` run cannot populate __cloudflare-context__ and proves nothing.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: no existing e2e spec relies on the tsconfig path
// alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-admin-role-update-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

/**
 * Declaration order in ADMIN_TABS (src/app/admin-13/admin-tabs.tsx:68-84) IS
 * tab-bar order. Hard-coded rather than imported so a reorder of the registry
 * fails this test instead of silently re-deriving the expectation.
 */
const EXPECTED_TABS = [
  "Users",
  "Manufacturers",
  "Quotes",
  "Datasheets",
  "Review Queue",
  "Vendor Listings",
  "Expert Requests",
  "Orders",
  "Usage",
  "Cabinets",
  "Components",
  "AI Feedback",
  "Delete account",
  "Public issues",
] as const;

/**
 * Forge the seeded ADMIN session (scripts/seed-admin-role-update-e2e.ts writes
 * `role='admin'` for FIXTURE.adminId, which satisfies /admin-13's admin gate).
 * Sessions are opaque DB-backed tokens, so no signing and no cloud credentials.
 */
async function signInAsAdmin(
  context: import("@playwright/test").BrowserContext,
  baseURL: string,
): Promise<void> {
  await context.addCookies([
    {
      name: SESSION_CONFIG.COOKIE_NAME,
      value: FIXTURE.adminSessionId,
      url: baseURL,
    },
  ]);
}

/**
 * The tab bar is the sole parent of the tab buttons
 * (AdminDashboardClient.tsx:212-226 renders nothing else inside that div), so
 * anchoring on a tab button's parent scopes the ordered read without depending
 * on Tailwind class names. "Manufacturers" is used as the anchor because it is
 * unambiguous — "Users" is BOTH a tab label and the UsersTab <h2>.
 */
function tabBar(page: import("@playwright/test").Page) {
  return page
    .getByRole("button", { name: "Manufacturers", exact: true })
    .locator("xpath=..");
}

test("[472-B1] the tab bar renders all fourteen registry tabs, in declaration order, for an admin", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await signInAsAdmin(context, baseURL);
  await page.goto(`${baseURL}/admin-13`);

  // The dashboard resolved the session client-side and left authState='loading'.
  await expect(page.getByRole("heading", { name: "Admin Dashboard" })).toBeVisible({
    timeout: 30_000,
  });

  // Each label is a real, visible tab button.
  for (const label of EXPECTED_TABS) {
    await expect(
      page.getByRole("button", { name: label, exact: true }),
    ).toBeVisible({ timeout: 30_000 });
  }

  // Count AND order in one assertion: a reorder, a dropped tab or an extra tab
  // all fail here.
  await expect(tabBar(page).getByRole("button")).toHaveText([...EXPECTED_TABS], {
    timeout: 30_000,
  });
});

test("[472-B2] clicking Cabinets swaps the rendered panel", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  await signInAsAdmin(context, baseURL);
  await page.goto(`${baseURL}/admin-13`);

  // Default tab is 'users' (DEFAULT_ADMIN_TAB) — the Users panel <h2> renders
  // "Users (N total)", so match on a prefix. Role-scoped so it cannot collide
  // with the "Users" tab BUTTON.
  await expect(page.getByRole("heading", { name: /^Users/ })).toBeVisible({
    timeout: 30_000,
  });

  await page.getByRole("button", { name: "Cabinets", exact: true }).click();

  // activeDefinition?.render(context) now yields <CabinetCatalogTab />.
  await expect(
    page.getByRole("heading", { name: "Cabinet Catalog" }),
  ).toBeVisible({ timeout: 30_000 });

  // …and the Users panel is gone, not merely covered.
  await expect(page.getByRole("heading", { name: /^Users/ })).toHaveCount(0);
});
