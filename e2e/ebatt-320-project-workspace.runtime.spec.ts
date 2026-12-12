/**
 * EBATT-320 Sprint 5 §8.A runtime acceptance — proves the composed project
 * workspace (stage rail + next-step hint + summary card + six phase panels) on
 * `/projects/[id]` serves on a REAL Workers runtime, not just under vitest mocks
 * (green vitest ≠ working edge — drawings-500, #304). This is the FIRST
 * EBATT-320 sprint to change a live user-facing route.
 *
 * Browser-free: uses the `request` (APIRequestContext) fixture — HTTP status +
 * body only — matching CLAUDE.md's same-origin-probe preference. Because
 * `ProjectPageClient` is a server component (no `"use client"`), the rail SSRs
 * into the response HTML, so a browser adds no fidelity for these DOM-attribute
 * assertions.
 *
 * Two tiers:
 *  - Tier A (always-run, seed-free): GET /projects/{any-id} SSR-cookie-gates
 *    (302/307 → /auth/login) and, critically, NEVER 500/503 — this proves the
 *    composed route module loads on the edge runtime without a live-Worker
 *    exception (the drawings-500 class §8.A item 1 targets). §8.A item 1's
 *    literal "returns 200" is adapted to the SSR-redirect reality of this
 *    cookie-gated route; a 307-to-login is the correct success signal, NOT a
 *    failure.
 *  - Tier B (seeded, skip-guarded on E2E_SEEDED_PROJECT_ID + E2E_SEEDED_SESSION):
 *    GET /projects/{seeded} with a session cookie → 200 HTML asserting the six
 *    data-phase pills, the system-voltage field link, and the four retained
 *    card testids (§8.A items 2/3/5). Skips (never false-halts) when no seed env
 *    is provided.
 *
 * Prerequisites (run via `npm run test:e2e:runtime`, NOT in-dispatch — the
 * opennext preview build is the heavy step that must not run under the agent
 * dispatch timeout, #333; the local preview also hangs, iwo-dbos-stack#43/#46):
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * This spec self-skips under the default `next dev` / `npx playwright test`
 * config (it would 503 on the missing __cloudflare-context__ and prove nothing),
 * and is picked up ONLY by the non-blocking `e2e-runtime-acceptance.yml` CI job.
 * The real in-pipeline runtime evidence is the Deployer's post-deploy live-edge
 * curl of Tier A against the deployed Worker (spec §8.A / §9).
 */
import { test, expect } from "@playwright/test";
import { expectAuthLoginRedirect } from "./fixtures/auth-redirect";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_ONLY_SKIP =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const SEEDED_PROJECT_ID = process.env.E2E_SEEDED_PROJECT_ID;
const SEEDED_SESSION = process.env.E2E_SEEDED_SESSION;

test("[A1] GET /projects/{id} SSR-cookie-gates (302/307 → /auth/login), never 500", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.get(`${baseURL}/projects/e2e-nonexistent`, {
    maxRedirects: 0,
  });
  // The composed route module must load and gate — not throw. A redirect to the
  // login page is the correct unauthenticated outcome; a 500/503 is the failure
  // this gate exists to catch. Accepts a raw 30x OR the App-Router
  // streaming-redirect 200 (RSC digest / meta-refresh to /auth/login), and
  // asserts never-5xx (EBATT-349 §2.4).
  await expectAuthLoginRedirect(res);
});

test("[B1] seeded GET /projects/{id} SSRs the rail + summary + retained cards (200 HTML)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(
    !SEEDED_PROJECT_ID || !SEEDED_SESSION,
    "Seeded tier — set E2E_SEEDED_PROJECT_ID + E2E_SEEDED_SESSION to run.",
  );

  const res = await request.get(`${baseURL}/projects/${SEEDED_PROJECT_ID}`, {
    headers: { Cookie: `ebatt_session=${SEEDED_SESSION}` },
  });
  expect(res.status()).toBe(200);

  const html = await res.text();
  // Stage rail with all six phase pills (E1..E6).
  expect(html).toContain('data-testid="stage-rail"');
  for (const phase of ["E1", "E2", "E3", "E4", "E5", "E6"]) {
    expect(html).toContain(`data-phase="${phase}"`);
  }
  // Context summary card + the system-voltage field deep link (§8.A item 3).
  expect(html).toContain('data-testid="context-summary-card"');
  expect(html).toContain(
    `/tools/ieee-485-battery-sizing?projectId=${SEEDED_PROJECT_ID}`,
  );
  // The four retained cards still SSR below the workspace blocks (§8.A item 5).
  for (const testid of [
    "packages-index-card",
    "documents-card",
    "ask-expert-card",
    "quotes-card",
  ]) {
    expect(html).toContain(`data-testid="${testid}"`);
  }
});
