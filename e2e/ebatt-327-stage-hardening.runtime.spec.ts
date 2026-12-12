/**
 * EBATT-327 §8.A runtime acceptance — proves the stage-model hardening + stage-
 * status derivation (Sprints 1-3b) works on a REAL Workers runtime, not just under vitest
 * mocks (green vitest ≠ working edge — drawings-500, #304). Sprint 3b wired the
 * final two emit paths (expert request → stage 6 'touched', expert reply → stage
 * 6 'complete') into `applyStageProgress`; this spec is the deliverable §8.A
 * completion gate for the whole program. Browser-free `request` (APIRequestContext)
 * fixture — every assertion is a pure PATCH/GET/POST, no Chromium needed.
 *
 *  - Tier A (always-run when RUNTIME_CONFIG_ACTIVE, seed-free): the two emit-
 *    touched route modules (expert reply, projects) must load, execute and auth-
 *    gate on the edge — NEVER 500/503 (the drawings-500 class gate).
 *  - Tier B (seeded, skip-guarded per assertion on its E2E_SEEDED_* env): the
 *    five §8.A assertions — monotonic stage, status merge no-clobber, RFQ-submit
 *    stage 7, doc-upload owning stage, backfill-on-read. Each skips (never false-
 *    halts) when its seed env is absent.
 *
 * EBATT-545 (D5) superseded the persisted status merge (B2), the emit stamp (B4) and the back-fill (B5): statuses are derived on read.
 *
 * Run via `npm run test:e2e:runtime` (playwright.preview.config.ts), NOT in-
 * dispatch — the opennext preview build exceeds the agent dispatch timeout (#333)
 * and the local preview hangs (iwo-dbos-stack#43/#46). Self-skips under the
 * default `next dev` config; executed by the non-blocking e2e-runtime-acceptance.yml
 * CI job (Tier B) + the Deployer's post-deploy live-edge Tier A probe.
 */
import { test, expect } from "@playwright/test";
import { SESSION_CONFIG } from "../src/lib/auth/types";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_ONLY_SKIP =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run cannot populate __cloudflare-context__ and proves nothing.";

const SEEDED_SESSION = process.env.E2E_SEEDED_SESSION;
const SEEDED_PROJECT_ID = process.env.E2E_SEEDED_PROJECT_ID;
const SEEDED_LEGACY_PROJECT_ID = process.env.E2E_SEEDED_LEGACY_PROJECT_ID;
const SEEDED_DRAFT_QUOTE_ID = process.env.E2E_SEEDED_DRAFT_QUOTE_ID;
const SEEDED_QUOTE_PROJECT_ID = process.env.E2E_SEEDED_QUOTE_PROJECT_ID;
const SEEDED_UPLOAD_DOC_ID = process.env.E2E_SEEDED_UPLOAD_DOC_ID;

const cookie = (session: string): Record<string, string> => ({
  Cookie: `${SESSION_CONFIG.COOKIE_NAME}=${session}`,
});

// --- Tier A: seed-free, always-run when the runtime config is active. ---

test("[A1] POST /expert-queue/{id}/reply unauthenticated auth-gates, never 500/503", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.post(
    `${baseURL}/api/v1/expert-queue/e2e-nonexistent/reply`,
    { failOnStatusCode: false },
  );
  // The reply-route module now carries the stage-6 emit import; it must load and
  // auth-gate on the edge (401/403/redirect/400), NOT throw a live-Worker 500.
  expect(res.status()).not.toBe(500);
  expect(res.status()).not.toBe(503);
});

test("[A2] GET /api/v1/projects/{id} unauthenticated returns 401, never 500", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);

  const res = await request.get(`${baseURL}/api/v1/projects/e2e-nonexistent`, {
    failOnStatusCode: false,
  });
  // Proves the derive-on-read route module (EBATT-545 D5) loads on the edge.
  // Unauthenticated → 401, never a 500.
  expect(res.status()).toBe(401);
});

// --- Tier B: seeded, each assertion skip-guarded on its own E2E_SEEDED_* env. ---

test("[B1] monotonic stage — PATCH stage 5 then stage 3, GET stays 5", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(!SEEDED_SESSION || !SEEDED_PROJECT_ID, "needs E2E_SEEDED_SESSION + E2E_SEEDED_PROJECT_ID");
  const url = `${baseURL}/api/v1/projects/${SEEDED_PROJECT_ID}`;
  const headers = cookie(SEEDED_SESSION!);

  await request.patch(url, { headers, data: { stage: 5 } });
  await request.patch(url, { headers, data: { stage: 3 } });
  const res = await request.get(url, { headers });
  expect(res.status()).toBe(200);
  const project = (await res.json()).result.project;
  expect(project.stage).toBe(5); // MAX(stage, ?) — never regresses
});

test("[B2] status PATCHes are ignored — stageStatuses derived, not stored (EBATT-545 D5)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(!SEEDED_SESSION || !SEEDED_PROJECT_ID, "needs E2E_SEEDED_SESSION + E2E_SEEDED_PROJECT_ID");
  const url = `${baseURL}/api/v1/projects/${SEEDED_PROJECT_ID}`;
  const headers = cookie(SEEDED_SESSION!);

  const before = (await (await request.get(url, { headers })).json()).result.project;
  await request.patch(url, { headers, data: { stageStatuses: { "4": "complete" } } });
  await request.patch(url, { headers, data: { stageStatuses: { "5": "touched" } } });
  const after = (await (await request.get(url, { headers })).json()).result.project;
  // EBATT-545 D5: the server drops stageStatuses from a PATCH; the map is derived
  // from evidence.
  expect(after.stageStatuses).toEqual(before.stageStatuses);
});

test("[B3] RFQ submit emits stage 7 'complete'", async ({ request, baseURL }) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(
    !SEEDED_SESSION || !SEEDED_DRAFT_QUOTE_ID || !SEEDED_QUOTE_PROJECT_ID,
    "needs E2E_SEEDED_SESSION + E2E_SEEDED_DRAFT_QUOTE_ID + E2E_SEEDED_QUOTE_PROJECT_ID",
  );
  const headers = cookie(SEEDED_SESSION!);

  const submit = await request.post(
    `${baseURL}/api/v1/quotes/${SEEDED_DRAFT_QUOTE_ID}/submit`,
    { headers, failOnStatusCode: false },
  );
  expect(submit.status()).toBeGreaterThanOrEqual(200);
  expect(submit.status()).toBeLessThan(300);

  const res = await request.get(
    `${baseURL}/api/v1/projects/${SEEDED_QUOTE_PROJECT_ID}`,
    { headers },
  );
  const project = (await res.json()).result.project;
  expect(project.stageStatuses["7"]).toBe("complete");
  expect(project.stage).toBeGreaterThanOrEqual(7);
});

test("[B4] doc upload advances stage only — derived statuses unchanged (EBATT-545)", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(
    !SEEDED_SESSION || !SEEDED_UPLOAD_DOC_ID || !SEEDED_PROJECT_ID,
    "needs E2E_SEEDED_SESSION + E2E_SEEDED_UPLOAD_DOC_ID + E2E_SEEDED_PROJECT_ID",
  );
  const headers = cookie(SEEDED_SESSION!);
  const projectUrl = `${baseURL}/api/v1/projects/${SEEDED_PROJECT_ID}`;

  const before = (await (await request.get(projectUrl, { headers })).json()).result.project;
  // The upload route computes the sha server-side; it needs only `file` + `projectId`.
  const upload = await request.post(
    `${baseURL}/api/v1/doc-register/${SEEDED_UPLOAD_DOC_ID}/upload`,
    {
      headers,
      failOnStatusCode: false,
      multipart: {
        projectId: SEEDED_PROJECT_ID!,
        file: {
          name: "e2e-stage.pdf",
          mimeType: "application/pdf",
          buffer: Buffer.from("%PDF-1.4\n%EOF\n"),
        },
      },
    },
  );
  expect(upload.status()).not.toBe(500);

  const after = (await (await request.get(projectUrl, { headers })).json()).result.project;
  // Uploading a version to an existing document adds no evidence; the emit path
  // now advances only the stage (EBATT-545).
  expect(after.stage).toBeGreaterThanOrEqual(before.stage);
  expect(after.stageStatuses).toEqual(before.stageStatuses);
});

test("[B5] derive on read — legacy project with ieee485Result but empty status map", async ({
  request,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_ONLY_SKIP);
  test.skip(
    !SEEDED_SESSION || !SEEDED_LEGACY_PROJECT_ID,
    "needs E2E_SEEDED_SESSION + E2E_SEEDED_LEGACY_PROJECT_ID (stage_statuses_json='{}' but ieee485Result populated)",
  );

  const res = await request.get(
    `${baseURL}/api/v1/projects/${SEEDED_LEGACY_PROJECT_ID}`,
    { headers: cookie(SEEDED_SESSION!) },
  );
  expect(res.status()).toBe(200);
  const project = (await res.json()).result.project;
  // getProjectContext derives stage 4 (IEEE 485) 'complete' from the populated
  // ieee485Result even though nothing was persisted (derived from evidence on
  // read, EBATT-545 D5).
  expect(project.stageStatuses["4"]).toBe("complete");
});
