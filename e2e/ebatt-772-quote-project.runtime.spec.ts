/**
 * EBATT-772 §8.A browser half — on a real Workers preview, the quote page takes its project from
 * the quote and mounts WorkflowProgressBar only for the workflow the server confirms created the
 * RFQ. RA-772d (browser-free) passes with or without the client change, so only this file proves
 * the client behaviour on the edge (operator amendment 5). The Tester runs it:
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 npx playwright test \
 *     --config playwright.preview.config.ts e2e/ebatt-772-quote-project.runtime.spec.ts
 *
 *   B-772a: /quotes/<shared RFQ>, bare URL: "Attach blank schedule" enabled, no
 *           /api/v1/project-workflow/ request after network idle.
 *   B-772b: /quotes/<shared RFQ>?workflow=<project_contexts id>: network idle within 15 s, no
 *           project-workflow request, attach enabled. Before the change the bar's 404 kept the
 *           page from reaching network idle.
 *   B-772c: /quotes?workflow=<project_contexts id>: "My Quotes" visible, no project-workflow request.
 *   B-772d: (local D1 only) /quotes/772e…0001?workflow=772e…0002: exactly one state request for that
 *           workflow, and the "Workflow progress" navigation landmark is visible.
 *
 * The shared fixture RFQ is a draft, so the page POSTs /api/v1/quotes/<id>/match. On a localhost
 * preview that POST answers 403 ("Session authentication is only available from ebatt.ai"), and
 * fetchMatches never reads a non-OK body, so Chromium keeps the request in flight and network idle
 * never arrives, with or without this spec's change. `prepare` therefore aborts that one POST (the
 * page treats a match failure as non-critical); no project-workflow request is stubbed.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an external preview
 * URL is supplied (E2E_PREVIEW_BASE_URL). Uses the shared EBATT-340 identity (leg 0300's seed).
 * Auto-discovered by the `**\/*.runtime.spec.ts` glob; it RUNS in the best-effort browser job and
 * does not gate there.
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-runtime-acceptance-e2e";
import { FIXTURE_772, seed, cleanup } from "../scripts/verify-ebatt-772-quote-project";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const LOCAL_SKIP_REASON =
  "B-772d seeds local D1 (scripts/verify-ebatt-772-quote-project.ts seed()); the base URL is not local.";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PROJECT_WORKFLOW = "/api/v1/project-workflow/";
const ATTACH = "Attach blank schedule";
const NETWORK_IDLE_MS = 15_000;
/** The draft RFQ's match preview: not under test, and refused for localhost sessions (above). */
const MATCH_ROUTE_GLOB = "**/api/v1/quotes/*/match";

let seeded = false;

/** Sets the fixture session cookie, aborts the match POST, and records every request URL. */
async function prepare(page: Page, baseURL: string | undefined): Promise<string[]> {
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  await page.context().addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: FIXTURE.sessionId, url: baseURL },
  ]);
  await page.route(MATCH_ROUTE_GLOB, (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  const urls: string[] = [];
  page.on("request", (request) => urls.push(request.url()));
  return urls;
}

const workflowRequests = (urls: string[]): string[] => urls.filter((u) => u.includes(PROJECT_WORKFLOW));

test.beforeEach(() => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
});

test.afterAll(() => {
  if (seeded) cleanup();
});

test("[B-772a] a bare quote URL enables attach and asks no project-workflow route", async ({ page, baseURL }) => {
  const urls = await prepare(page, baseURL);
  await page.goto(`/quotes/${FIXTURE.quoteRequestId}`);

  await expect(page.getByRole("button", { name: ATTACH })).toBeEnabled();
  await page.waitForLoadState("networkidle");
  expect(workflowRequests(urls)).toEqual([]);
});

test("[B-772b] ?workflow=<project id> reaches network idle with no progress-bar request", async ({ page, baseURL }) => {
  const urls = await prepare(page, baseURL);
  await page.goto(`/quotes/${FIXTURE.quoteRequestId}?workflow=${FIXTURE.projectId}`);

  await expect(page.getByRole("button", { name: ATTACH })).toBeEnabled();
  await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_MS });
  expect(workflowRequests(urls)).toEqual([]);
});

test("[B-772c] the dashboard with ?workflow= shows My Quotes and no progress bar", async ({ page, baseURL }) => {
  const urls = await prepare(page, baseURL);
  await page.goto(`/quotes?workflow=${FIXTURE.projectId}`);

  await expect(page.getByRole("heading", { name: "My Quotes" })).toBeVisible();
  await page.waitForLoadState("networkidle", { timeout: NETWORK_IDLE_MS });
  expect(workflowRequests(urls)).toEqual([]);
});

test("[B-772d] the workflow that created the RFQ still gets its progress bar", async ({ page, baseURL }) => {
  test.skip(!LOCAL_HOSTS.has(new URL(baseURL ?? "http://localhost").hostname), LOCAL_SKIP_REASON);
  seed();
  seeded = true;
  const urls = await prepare(page, baseURL);
  await page.goto(`/quotes/${FIXTURE_772.wfRfqId}?workflow=${FIXTURE_772.workflowId}`);

  await expect(page.getByRole("navigation", { name: "Workflow progress" })).toBeVisible();
  const stateUrl = `${PROJECT_WORKFLOW}${FIXTURE_772.workflowId}/state`;
  expect(urls.filter((u) => u.includes(stateUrl))).toHaveLength(1);
});
