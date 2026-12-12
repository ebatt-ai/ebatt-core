/**
 * EBATT-781 §8.A screen test — on a real Workers preview, the quote page's Documents tab takes its
 * project from the quote (no ?workflow= needed), shows the document register, and Raise RFI on that
 * project returns 201. The browser-free half is scripts/verify-ebatt-781-comms-new-project.ts
 * (RA-781a–h). The Tester runs this file after the §8.A legs, on the same preview (amendment 11):
 *   E2E_PREVIEW_BASE_URL=http://localhost:8788 npx playwright test \
 *     --config playwright.preview.config.ts --workers=1 e2e/ebatt-781-quote-documents.runtime.spec.ts
 *
 *   B-781a: /quotes/<shared project-linked RFQ>, bare URL, Documents clicked: the register's "Title"
 *           column header is visible and "Documents are available" is absent; Raise RFI -> the
 *           POST /api/v1/rfis answers 201 and the modal closes; no /api/v1/project-workflow/ request.
 *
 * The match POST is aborted for the reason given in e2e/ebatt-772-quote-project.runtime.spec.ts
 * (a localhost session is refused there and network idle never arrives); nothing under
 * /api/v1/rfis or /api/v1/doc-register is stubbed.
 *
 * WRITES to the shared fixture project: one RFI, its thread and its initial message. On a local
 * base URL, afterAll deletes the RFIs titled SCREEN_RFI_TITLE on the fixture project, child-first.
 * The ids come from local D1, not the POST body: RaiseRfiModal never reads a 201 body, so Chromium
 * never completes it and Playwright's response.json() waits until the test times out.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG) or an external preview
 * URL is supplied (E2E_PREVIEW_BASE_URL). Uses the shared EBATT-340 identity (leg 0300's seed).
 */
import { test, expect, type Page } from "@playwright/test";
// Relative (not "@/") imports: Playwright does not honor the tsconfig path alias here.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-runtime-acceptance-e2e";
import { runSqlite } from "../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../scripts/lib/probe-sql";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const RUNTIME_SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
  "run does not exercise the live edge and proves nothing.";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PROJECT_WORKFLOW = "/api/v1/project-workflow/";
/** The draft RFQ's match preview: not under test, and refused for localhost sessions (above). */
const MATCH_ROUTE_GLOB = "**/api/v1/quotes/*/match";
const TITLE_PLACEHOLDER = "e.g. Clarification on battery capacity spec";
const QUESTION_PLACEHOLDER = "Describe what needs clarification...";
/** Unique to this test, so a lookup by it on the fixture project finds only this test's RFIs. */
const SCREEN_RFI_TITLE = "E2E RA-781 screen RFI";

let localBase = false;

/** Sets the fixture session cookie, aborts the match POST, and records every request URL. */
async function prepare(page: Page, baseURL: string | undefined): Promise<string[]> {
  if (!baseURL) throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  localBase = LOCAL_HOSTS.has(new URL(baseURL).hostname);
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

/** Ids of the RFIs this test raised on the fixture project (local D1). */
function screenRfiIds(): string[] {
  return runSqlite(
    `SELECT id AS v FROM rfis WHERE project_id = ${sqlLit(FIXTURE.projectId)} AND title = ${sqlLit(SCREEN_RFI_TITLE)};`,
  )
    .map((row) => row.v)
    .filter((v): v is string => typeof v === "string");
}

/** Deletes one RFI this test raised, with its links, responses, thread and messages. */
function deleteCreatedRfi(rfiId: string): void {
  const id = sqlLit(rfiId);
  const threadId = runSqlite(`SELECT thread_id AS v FROM rfis WHERE id = ${id};`)[0]?.v;
  runSqlite(`DELETE FROM rfi_responses WHERE rfi_id = ${id};
DELETE FROM rfi_links WHERE rfi_id = ${id};
DELETE FROM rfis WHERE id = ${id};`);
  if (typeof threadId === "string") {
    runSqlite(`DELETE FROM messages WHERE thread_id = ${sqlLit(threadId)};
DELETE FROM threads WHERE id = ${sqlLit(threadId)};`);
  }
}

test.beforeEach(() => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, RUNTIME_SKIP_REASON);
});

test.afterAll(() => {
  if (localBase) screenRfiIds().forEach(deleteCreatedRfi);
});

test("[B-781a] a bare quote URL shows the register and Raise RFI answers 201", async ({ page, baseURL }) => {
  const urls = await prepare(page, baseURL);
  await page.goto(`/quotes/${FIXTURE.quoteRequestId}`);

  await page.getByRole("button", { name: "Documents", exact: true }).click();
  await expect(page.getByRole("columnheader", { name: "Title" })).toBeVisible();
  await expect(page.getByText("Documents are available")).toHaveCount(0);

  await page.getByRole("button", { name: "Raise RFI", exact: true }).click();
  const form = page.locator("form").filter({ has: page.getByPlaceholder(TITLE_PLACEHOLDER) });
  await form.getByPlaceholder(TITLE_PLACEHOLDER).fill(SCREEN_RFI_TITLE);
  await form.getByPlaceholder(QUESTION_PLACEHOLDER).fill("E2E RA-781 screen question");

  const rfisBefore = localBase ? screenRfiIds().length : 0;
  const posted = page.waitForResponse(
    (r) => new URL(r.url()).pathname === "/api/v1/rfis" && r.request().method() === "POST",
  );
  await form.getByRole("button", { name: "Raise RFI", exact: true }).click();
  // Status only: the page never reads this body, so awaiting it would hang (see the header).
  expect((await posted).status()).toBe(201);
  await expect(page.getByRole("heading", { name: "Raise RFI" })).toBeHidden();
  expect(urls.filter((u) => u.includes(PROJECT_WORKFLOW))).toEqual([]);
  if (localBase) expect(screenRfiIds()).toHaveLength(rfisBefore + 1);
});
