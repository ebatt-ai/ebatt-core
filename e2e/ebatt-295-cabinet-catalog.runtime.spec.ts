/**
 * EBATT-295 §8.A runtime acceptance (Sprint 6) — proves the seeded cabinet
 * catalog and the new import/export routes work on a REAL Workers runtime, not
 * just under vitest mocks (green vitest ≠ working edge — drawings-500, #304).
 *
 * Unlike EBATT-269's runtime spec, no session seeding or browser is needed:
 *  - assertion 1 hits the PUBLIC GET /api/v1/cabinets and checks the seed
 *    reached the runtime D1 (>= 40 rows, manufacturer-attributed);
 *  - assertions 2 & 3 confirm the export/import routes exist on the deployed
 *    Worker and GATE (401) rather than 500 on a missing cloudflare-context.
 *
 * Browser-free: uses the `request` (APIRequestContext) fixture — HTTP status +
 * JSON only — matching CLAUDE.md's same-origin-probe preference.
 *
 * Prerequisites (run via `npm run test:e2e:runtime`, NOT in-dispatch — the
 * opennext preview build is the 180 s heavy step that must not run under the
 * agent dispatch timeout, #333):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * This spec self-skips under the default `next dev` / `npx playwright test`
 * config (it would 503 on the missing __cloudflare-context__ and prove
 * nothing). The real in-pipeline runtime evidence is the Deployer's post-deploy
 * production curl of assertion 1 (spec §8.A / §9).
 */
import { test, expect } from "@playwright/test";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_ONLY_SKIP =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const VENDOR_RE = /Vertiv|Eltek|Rittal|ABB|Schneider|Hoffman/;

test("[S6-A1] GET /api/v1/cabinets returns the seeded, attributed catalog (>= 40)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.get(`${baseURL}/api/v1/cabinets`);
  expect(res.status()).toBe(200);

  const body = await res.json();
  expect(body.success).toBe(true);

  const cabinets: Array<{ name: string }> = body.result.cabinets;
  expect(cabinets.length).toBeGreaterThanOrEqual(40);
  // Manufacturer attribution is user-observable, not a stale 15-row catalog.
  expect(cabinets.some((c) => VENDOR_RE.test(c.name))).toBe(true);
});

test("[S6-A2] GET /api/v1/cabinets/export without a session gates (401), not 500", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.get(`${baseURL}/api/v1/cabinets/export`);
  expect(res.status()).toBe(401);

  const body = await res.json();
  expect(body.error.type).toBe("authentication_error");
});

test("[S6-A3] POST /api/v1/cabinets/import without a session gates (401)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.post(`${baseURL}/api/v1/cabinets/import`);
  expect(res.status()).toBe(401);
});
