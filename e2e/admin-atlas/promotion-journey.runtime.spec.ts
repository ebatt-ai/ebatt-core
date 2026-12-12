/**
 * EBATT-318 Sprint 4 §8.A runtime acceptance — proves the Atlas→catalog
 * promotion reviewer UI serves on a REAL Workers runtime, not just under vitest
 * mocks (green vitest ≠ working edge — drawings-500, #304).
 *
 * SCOPE (fallback F-C): this browser-free spec covers the two always-run gates —
 *  - [S4-A1] GET /admin-atlas-7 with a seeded super_admin session → 200 HTML
 *    (the list page, now carrying the new "N/M promoted" badge column, still
 *    SSRs the shell — never a 500);
 *  - [S4-A2] unauth POST /api/v1/admin/atlas/promote-product → 401 (the promote
 *    button's target gates rather than 500'ing on a missing cloudflare-context).
 * The FULL seeded journey (seed → curate → rates → promote → detail promoted:true
 * → list promoted_product_count>=1) is carried by the load-bearing browser-free
 * probe scripts/verify-atlas-promotion.ts (EBATT-317 Sprint 5 + this sprint's
 * three additive asserts); replicating its HMAC /kb seed harness in a Playwright
 * spec is heavier than the gate needs, so it is intentionally delegated there.
 *
 * Browser-free: uses the `request` (APIRequestContext) fixture — HTTP status +
 * body only — matching CLAUDE.md's same-origin-probe preference.
 *
 * Prerequisites (run via `npm run test:e2e:runtime`, NOT in-dispatch — the
 * opennext preview build is the heavy step that must not run under the agent
 * dispatch timeout, #333):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * This spec self-skips under the default `next dev` / `npx playwright test`
 * config (it would 503 on the missing __cloudflare-context__ and prove nothing).
 * The real in-pipeline runtime evidence is the Deployer's post-deploy live-edge
 * curl of A1 + A2 (spec §8.A / §9) — exactly the two gates below.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import, same as e2e/ebatt-472-admin-tabs.runtime.spec.ts:
// avoid depending on Playwright honoring the tsconfig path alias.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { FIXTURE } from "../../scripts/seed-admin-role-update-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_ONLY_SKIP =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const PROMOTE_PATH = "/api/v1/admin/atlas/promote-product";

test("[S4-A1] GET /admin-atlas-7 serves the review list shell (200 HTML, not 500)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  // Gated server-side to super_admin (EBATT-566): send the super_admin session
  // scripts/seed-admin-role-update-e2e.ts seeds (re-run by
  // e2e-runtime-browser.yml before this suite). maxRedirects: 0 so a login
  // redirect fails the status assertion instead of being followed.
  const res = await request.get(`${baseURL}/admin-atlas-7`, {
    headers: {
      cookie: `${SESSION_CONFIG.COOKIE_NAME}=${FIXTURE.superAdminSessionId}`,
    },
    maxRedirects: 0,
  });
  expect(res.status()).toBe(200);

  // The <title> carries "Atlas Review". Proves the new badge column didn't
  // break SSR.
  const html = await res.text();
  expect(html).toContain("Atlas Review");
});

test("[S4-A2] unauth POST /api/v1/admin/atlas/promote-product gates (401), not 500", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.post(`${baseURL}${PROMOTE_PATH}`, {
    data: { atlasProductId: "unauth-probe", documents: [] },
  });
  expect(res.status()).toBe(401);

  const body = await res.json();
  expect(body.error.type).toBe("authentication_error");
});
