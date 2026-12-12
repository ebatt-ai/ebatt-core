/**
 * EBATT-338 Sprint 4 (FINAL) §8.A runtime acceptance — proves the credits-only
 * document-set checkout flow serves on a REAL Workers preview, not just under
 * vitest mocks (green vitest ≠ working edge — drawings-500, #304). Sprints 1–3
 * shipped the deduct primitive, the POST route + ZIP collation, and the S3
 * checkout button; this spec confirms the composed route loads and answers on
 * the live edge without a Worker exception.
 *
 * Browser-free: uses the `request` (APIRequestContext) fixture — HTTP status +
 * headers + body only — matching CLAUDE.md's same-origin-probe preference.
 *
 * Two tiers (idiom: ebatt-337 Tier A/B + env/cookie):
 *  - Tier A (always-run once the Workers-runtime config is active, seed-free):
 *    RA-1 — unauth POST /api/v1/packages/document-set → 401 (auth is checked
 *    BEFORE body-parse, so the payload is irrelevant), and CRITICALLY never
 *    500/503. This is the drawings-500-class guard and the exact probe the
 *    Deployer curls live post-deploy (§8 / §9): it proves the route module loads
 *    and the __cloudflare-context__ env resolves on the live edge.
 *    RA-2 — unauth GET /projects/{id} SSR-cookie-gates (302/307 → /auth/login),
 *    never 500/503 (the composed workspace route, including the S3 checkout
 *    island, still SSRs without a Worker exception).
 *  - Tier B (seeded, skip-guarded on E2E_OWNER_SESSION + E2E_PROJECT_ID): the
 *    human/CI deliverable that closes full §8.A — RA-3, the owner round-trip:
 *    a 201 whose token-gated `result.zipDownloadUrl` streams a non-empty
 *    `application/zip`, OR a well-formed 402 with `error.details.creditsNeeded`
 *    when the owner is underfunded. Self-skips (never false-halts) without seed.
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
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-337 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";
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

// Syntactically valid UUID — satisfies documentSetCheckoutSchema's
// z.string().uuid(); the value is irrelevant to RA-1's outcome since auth
// precedes body-parse.
const VALID_UUID = "00000000-0000-4000-8000-000000000000";

const cookieHeader = (session: string): string =>
  `${SESSION_CONFIG.COOKIE_NAME}=${session}`;

// ── Tier A — seed-free, deployer/CI-runnable against the public preview. This is
//    the in-pipeline runtime evidence. ────────────────────────────────────────

test("[RA-1] unauth POST /api/v1/packages/document-set → 401, never 5xx", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const res = await request.post(`${baseURL}/api/v1/packages/document-set`, {
    headers: { "content-type": "application/json" },
    data: { projectId: VALID_UUID },
  });
  // Auth is checked before body-parse, so an unauthenticated POST is 401
  // regardless of payload. A 500/503 here is the drawings-500-class failure this
  // gate exists to catch (route module failed to load / no __cloudflare-context__).
  expect(
    res.status(),
    `unauth POST document-set returned ${res.status()} (expected 401, never 5xx)`,
  ).toBe(401);
});

test("[RA-2] unauth GET /projects/{id} SSR-cookie-gates (302/307 → /auth/login), never 5xx", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.setTimeout(120_000);

  const res = await request.get(
    `${baseURL}/projects/${PROJECT_ID ?? "e2e-nonexistent"}`,
    { maxRedirects: 0 },
  );
  // The composed route module (now including the S3 checkout island) must load
  // and gate — not throw. A redirect to the login page is the correct
  // unauthenticated outcome; a 500/503 is the failure this gate exists to catch.
  // Accepts a raw 30x OR the App-Router streaming-redirect 200 (RSC digest /
  // meta-refresh to /auth/login), and asserts never-5xx (EBATT-349 §2.4).
  await expectAuthLoginRedirect(res);
});

// ── Tier B — seeded (skip-guarded), the human/CI deliverable that closes full
//    §8.A. Self-skips without E2E_OWNER_SESSION + E2E_PROJECT_ID. ──────────────

test("[RA-3] owner POST document-set → 201 downloadable ZIP, or 402 creditsNeeded", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.post(`${baseURL}/api/v1/packages/document-set`, {
    headers: {
      "content-type": "application/json",
      cookie: cookieHeader(OWNER_SESSION!),
    },
    data: { projectId: PROJECT_ID },
  });

  // Two accepted contract outcomes for a real owner; never a 5xx.
  expect(
    [201, 402],
    `owner POST document-set returned ${res.status()} (expected 201 or 402, never 5xx)`,
  ).toContain(res.status());
  const body = (await res.json()) as {
    result?: { zipDownloadUrl?: string };
    error?: { details?: { creditsNeeded?: number } };
  };

  if (res.status() === 201) {
    // Funded → the credits-gated collation returns a token-gated download URL...
    const url = body.result?.zipDownloadUrl ?? "";
    expect(
      url.length,
      "201 body.result.zipDownloadUrl must be a non-empty string",
    ).toBeGreaterThan(0);
    // ...whose GET streams a non-empty application/zip (no session; HMAC-gated).
    const dl = await request.get(`${baseURL}${url}`);
    expect(dl.status()).toBe(200);
    expect(dl.headers()["content-type"] ?? "").toContain("application/zip");
    expect((await dl.body()).length).toBeGreaterThan(0);
  } else {
    // Underfunded → the balance-short contract exposes creditsNeeded. Structured
    // path first, with a tolerant stringify fallback against envelope drift.
    expect(
      body.error?.details?.creditsNeeded !== undefined ||
        JSON.stringify(body).includes("creditsNeeded"),
      "402 body must carry error.details.creditsNeeded",
    ).toBeTruthy();
  }
});
