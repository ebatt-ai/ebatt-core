/**
 * EBATT-332 §8.A runtime acceptance (Sprint 4 FINAL) — the cross-stage artifact
 * that proves, on a REAL Workers preview, that Package-System Unification works
 * on the live edge for an authenticated owner of a `project_contexts`-native
 * project, not just under vitest mocks:
 *
 *   RA-1 (primary regression): the exact call PackageDownloadButton.downloadFullProject
 *         makes — POST /api/v1/packages/closeout {projectId: <project_contexts.id>}
 *         as the owner → 2xx application/zip (NOT the pre-fix 403, NOT 500).
 *   RA-2 (single-doc): GET /api/v1/packages/download?docId=…&projectId=… as owner
 *         → 2xx with an attachment Content-Disposition (not 403).
 *   RA-3 (negative): the same closeout POST issued by a DIFFERENT authenticated
 *         user → 403 (ownership still enforced, now tenant-scoped).
 *   RA-4 (category vocabulary): GET /api/v1/packages/download?category=FLOOR&projectId=…
 *         as owner → NOT a 400 validation_error (FLOOR is a DOC_TYPES_V2 value;
 *         a legacy-only enum would have rejected it — 2xx if FLOOR docs exist,
 *         else the route's 404 "No documents found for category").
 *
 * This spec drives REAL API calls against a REAL Workers runtime (opennextjs
 * preview / wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL). It
 * MUST NOT run against the default `next dev` config; it self-skips unless the
 * Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.preview.config.ts) or an external preview URL is provided.
 *
 * It is ENV-SEEDED (not paired with a hermetic seed script — a documented
 * non-blocking follow-up, plan D-2): each authenticated assertion additionally
 * self-skips unless its required credentials are supplied, so a human/CI can run
 * the full §8.A by providing a seeded owner session + owned project (+ a real
 * doc id / a non-owner session), and the file never false-greens otherwise.
 *
 * Prerequisites (human/CI):
 *   npx playwright install chromium --with-deps
 *   # seed an owner of a project_contexts project holding >=1 doc_register doc,
 *   # plus a second (non-owner) session; export their opaque session ids:
 *   export E2E_OWNER_SESSION=…  E2E_PROJECT_ID=<project_contexts.id>
 *   export E2E_DOC_ID=<a real doc id>       # RA-2 only
 *   export E2E_NONOWNER_SESSION=…           # RA-3 only
 *   npm run test:e2e:runtime                # uses playwright.preview.config.ts
 *
 * playwright.preview.config.ts globs **\/*.runtime.spec.ts, so this file is
 * auto-discovered — no config edit.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: Playwright does not honor the tsconfig path alias
// here, matching the ebatt-321 runtime spec idiom.
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const OWNER_SESSION = process.env.E2E_OWNER_SESSION;
const NONOWNER_SESSION = process.env.E2E_NONOWNER_SESSION;
const PROJECT_ID = process.env.E2E_PROJECT_ID;
const DOC_ID = process.env.E2E_DOC_ID;

const cookieHeader = (session: string): string =>
  `${SESSION_CONFIG.COOKIE_NAME}=${session}`;

const MISSING_OWNER =
  "Needs a seeded owner session + owned project_contexts id " +
  "(E2E_OWNER_SESSION, E2E_PROJECT_ID).";

test("[RA-1] owner closeout → 2xx application/zip (not 403, not 500)", async ({
  request,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.post("/api/v1/packages/closeout", {
    headers: {
      cookie: cookieHeader(OWNER_SESSION!),
      "content-type": "application/json",
    },
    data: { projectId: PROJECT_ID },
  });
  expect(
    res.status(),
    `owner closeout returned ${res.status()} (expected 2xx, not 403/500)`,
  ).toBeGreaterThanOrEqual(200);
  expect(res.status()).toBeLessThan(300);
  expect(res.headers()["content-type"] ?? "").toContain("application/zip");
  expect((await res.body()).byteLength).toBeGreaterThan(0);
});

test("[RA-2] owner single-doc download → 2xx attachment (not 403)", async ({
  request,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(
    !OWNER_SESSION || !PROJECT_ID || !DOC_ID,
    `${MISSING_OWNER} RA-2 also needs a real doc id (E2E_DOC_ID).`,
  );
  test.setTimeout(120_000);

  const res = await request.get(
    `/api/v1/packages/download?docId=${DOC_ID}&projectId=${PROJECT_ID}`,
    { headers: { cookie: cookieHeader(OWNER_SESSION!) } },
  );
  expect(
    res.status(),
    `owner single-doc download returned ${res.status()} (expected 2xx, not 403)`,
  ).toBeGreaterThanOrEqual(200);
  expect(res.status()).toBeLessThan(300);
  expect(res.headers()["content-disposition"] ?? "").toContain("attachment");
});

test("[RA-3] non-owner closeout → 403 (ownership still enforced, tenant-scoped)", async ({
  request,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(
    !NONOWNER_SESSION || !PROJECT_ID,
    "Needs a second (non-owner) session + the owner's project id (E2E_NONOWNER_SESSION, E2E_PROJECT_ID).",
  );
  test.setTimeout(120_000);

  const res = await request.post("/api/v1/packages/closeout", {
    headers: {
      cookie: cookieHeader(NONOWNER_SESSION!),
      "content-type": "application/json",
    },
    data: { projectId: PROJECT_ID },
  });
  expect(
    res.status(),
    `non-owner closeout returned ${res.status()} (expected 403)`,
  ).toBe(403);
});

test("[RA-4] owner category=FLOOR download → not a 400 validation_error (DOC_TYPES_V2 accepted)", async ({
  request,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(!OWNER_SESSION || !PROJECT_ID, MISSING_OWNER);
  test.setTimeout(120_000);

  const res = await request.get(
    `/api/v1/packages/download?category=FLOOR&projectId=${PROJECT_ID}`,
    { headers: { cookie: cookieHeader(OWNER_SESSION!) } },
  );
  // FLOOR is a DOC_TYPES_V2 value. A legacy-only enum would 400
  // "Invalid category or projectId". Post-fix: 2xx (FLOOR docs exist) or the
  // route's explicit 404 "No documents found for category" — never a 400.
  expect(
    res.status(),
    `category=FLOOR returned ${res.status()} (must not be a 400 validation_error)`,
  ).not.toBe(400);
});
