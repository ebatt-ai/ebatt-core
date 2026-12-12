/**
 * EBATT-337 Sprint 3 (FINAL) §8.A runtime acceptance — proves the composed
 * Package Builder on `/projects/[id]` serves on a REAL Workers preview, not just
 * under vitest mocks (green vitest ≠ working edge — drawings-500, #304). Sprint 3
 * mounts the `PackageBuilderPanel` client island into the E6 slot of the
 * server-rendered `ProjectPageClient`, so this spec's job is to confirm the
 * composed route module loads and SSRs the panel on the live edge without a
 * Worker exception.
 *
 * Browser-free: uses the `request` (APIRequestContext) fixture — HTTP status +
 * SSR HTML body only — matching CLAUDE.md's same-origin-probe preference.
 * `ProjectPageClient` is a server component, so the panel SSRs into the response
 * HTML and a browser adds no fidelity for these DOM-attribute assertions.
 *
 * Two tiers (idiom: ebatt-320 Tier A/B + ebatt-332 env/cookie):
 *  - Tier A (always-run once the Workers-runtime config is active, seed-free):
 *    RA-5 — GET /projects/{id} with NO session SSR-cookie-gates (302/307 →
 *    /auth/login) and, critically, NEVER 500/503. This is the drawings-500-class
 *    guard and the exact probe the Deployer curls live post-deploy (§8 / §9).
 *  - Tier B (seeded, skip-guarded on E2E_OWNER_SESSION + E2E_PROJECT_ID): the
 *    human/CI deliverable that closes full §8.A — panel present (RA-1), all
 *    PACKAGE_CHECKLIST.length rows + seeded + absent states (RA-2), the ieee485
 *    generate-action href (RA-3), and the folded package region with no link to
 *    the withdrawn compile intent (RA-4). Self-skips (never false-halts) when no seed env is provided.
 *
 * It MUST NOT run against the default `next dev` config (it would 503 on the
 * missing __cloudflare-context__ and prove nothing); it self-skips unless the
 * Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided.
 * `playwright.preview.config.ts` globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 *
 * Prerequisites (human/CI — NOT in-dispatch; the opennext preview build is the
 * heavy step that must not run under the agent dispatch timeout, #333):
 *   npx playwright install chromium --with-deps
 *   # seed an owner of a project_contexts project holding >=1 filed doc_register
 *   # doc, then export the opaque session id + the project id:
 *   export E2E_OWNER_SESSION=…  E2E_PROJECT_ID=<project_contexts.id>
 *   npm run test:e2e:runtime                # uses playwright.preview.config.ts
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-332 runtime spec idiom. `package-checklist.ts` is
// `import type`-only for its deps, so importing it in a Playwright process is
// side-effect-free — and it supplies the row count so this spec carries no magic
// number (no-magic-numbers gate).
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { PACKAGE_CHECKLIST } from "../src/lib/project-workspace/package-checklist";
import { expectAuthLoginRedirect } from "./fixtures/auth-redirect";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const MISSING_OWNER =
  "Seeded tier — set E2E_OWNER_SESSION + E2E_PROJECT_ID (a project owned by " +
  "that session with >=1 filed doc_register document) to run.";

const OWNER_SESSION = process.env.E2E_OWNER_SESSION;
const PROJECT_ID = process.env.E2E_PROJECT_ID;

const cookieHeader = (session: string): string =>
  `${SESSION_CONFIG.COOKIE_NAME}=${session}`;

// ── Tier A — seed-free, deployer/CI-runnable in-dispatch against the public
//    preview. This is the in-pipeline runtime evidence. ──────────────────────

test("[RA-5] unauth GET /projects/{id} SSR-cookie-gates (302/307 → /auth/login), never 500", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const res = await request.get(
    `${baseURL}/projects/${PROJECT_ID ?? "e2e-nonexistent"}`,
    { maxRedirects: 0 },
  );
  // The composed route module (now including the PackageBuilderPanel island) must
  // load and gate — not throw. A redirect to the login page is the correct
  // unauthenticated outcome; a 500/503 is the failure this gate exists to catch
  // (drawings-500 class, §8.A item RA-5). Accepts a raw 30x OR the App-Router
  // streaming-redirect 200 (RSC digest / meta-refresh to /auth/login), and
  // asserts never-5xx (EBATT-349 §2.4).
  await expectAuthLoginRedirect(res);
});

// ── Tier B — seeded (skip-guarded), the human/CI deliverable that closes full
//    §8.A. Self-skips without E2E_OWNER_SESSION + E2E_PROJECT_ID. ─────────────

test("[RA-1] authed GET /projects/{id} → 200 with the package builder panel present", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.get(`${baseURL}/projects/${PROJECT_ID}`, {
    headers: { cookie: cookieHeader(OWNER_SESSION!) },
  });
  expect(
    res.status(),
    `authed /projects returned ${res.status()} (expected 200, not 500)`,
  ).toBe(200);
  const html = await res.text();
  expect(html).toContain('data-testid="package-builder-panel"');
});

test("[RA-2] the SSR panel renders every checklist row + a seeded and an absent state", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.get(`${baseURL}/projects/${PROJECT_ID}`, {
    headers: { cookie: cookieHeader(OWNER_SESSION!) },
  });
  expect(res.status()).toBe(200);
  const html = await res.text();

  // Exactly one row per catalog slot (the source of truth for the count).
  const rows = html.match(/data-testid="package-checklist-row"/g) ?? [];
  expect(
    rows.length,
    `expected ${PACKAGE_CHECKLIST.length} checklist rows, saw ${rows.length}`,
  ).toBe(PACKAGE_CHECKLIST.length);

  // The seeded doc lights up at least one row; at least one slot stays absent.
  expect(
    /data-state="(generated|uploaded)"/.test(html),
    "expected >=1 filled row (data-state generated|uploaded) from the seeded doc",
  ).toBeTruthy();
  expect(
    /data-state="(missing|vendor-pending)"/.test(html),
    "expected >=1 absent row (data-state missing|vendor-pending)",
  ).toBeTruthy();
});

test("[RA-3] the ieee485 row wires the sizing-calculator generate action", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.get(`${baseURL}/projects/${PROJECT_ID}`, {
    headers: { cookie: cookieHeader(OWNER_SESSION!) },
  });
  expect(res.status()).toBe(200);
  const html = await res.text();

  // href = /tools/ieee-485-battery-sizing?projectId=<enc(id)>. encodeURIComponent
  // is a no-op for a UUID id (assert the raw form), but also accept the encoded
  // form if the seeded id contains reserved chars.
  const raw = `/tools/ieee-485-battery-sizing?projectId=${PROJECT_ID}`;
  const enc = `/tools/ieee-485-battery-sizing?projectId=${encodeURIComponent(
    PROJECT_ID!,
  )}`;
  expect(
    html.includes(raw) || html.includes(enc),
    `expected the ieee485 generate-action href for project ${PROJECT_ID}`,
  ).toBeTruthy();
});

test("[RA-4] the folded package region renders and no link targets the withdrawn compile intent", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.get(`${baseURL}/projects/${PROJECT_ID}`, {
    headers: { cookie: cookieHeader(OWNER_SESSION!) },
  });
  expect(res.status()).toBe(200);
  const html = await res.text();

  expect(html).toContain('data-testid="package-fold"');
  // EBATT-551 (D4) withdrew the compile CTA. `&` may be escaped to `&amp;`, so the stable substring is asserted.
  expect(html).not.toContain("intent=design-package");
  expect(html).not.toContain('data-testid="package-compile-cta"');
});
