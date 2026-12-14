/**
 * EBATT-988 shared fixture — the visitor-to-customer path browser cases.
 *
 * Non-test module: `playwright.preview.config.ts` matches only `*.runtime.spec.ts`, so this file is
 * imported by the EBATT-988 specs and never collected on its own. Relative imports only — Playwright
 * does not honour the tsconfig "@/" alias from a file's own import list (the
 * `e2e/ebatt-498-project-create-escapable.runtime.spec.ts` idiom).
 *
 * The D1 helpers read the same local `.wrangler/state` database the localhost preview serves
 * (`runSqlite`); the specs call `assertLocalPreview` so a run against a deployed preview fails loudly
 * instead of silently reading the wrong D1.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, type BrowserContext, type Page, type Response } from "@playwright/test";
import { ANON_COOKIE_NAME } from "../../src/lib/auth/anon-session";
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";

export const AI_PATH = "/ai-assistant";
export const SIGNUP_PATH = "/auth/signup";
export const APPROVE_TIMEOUT_MS = 60_000;

export const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

export const SKIP_REASON =
  "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
  "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL.";

/** The D1-reading cases need the local preview; the CI browser job is localhost:8788. */
export function assertLocalPreview(baseURL: string | undefined): asserts baseURL is string {
  if (!baseURL) throw new Error("baseURL is required (playwright.preview.config.ts)");
  const host = new URL(baseURL).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error(
      `EBATT-988 needs the local D1; ${baseURL} is not a localhost preview. ` +
        "The browser job runs http://localhost:8788.",
    );
  }
}

export interface ContainerCardOutput {
  containerType: string;
  containersRequired: number;
  palletsPerContainer: number;
  totalPallets: number;
  batteriesPerPallet: number;
  totalBatteriesLoaded: number;
  stackingLevels: number;
  batteryGrid: string;
  volumeUtilization: number;
  weightUtilization: number;
  documentsReady: string[];
  summary: string;
  shouldSuggestSave: boolean;
  targetDocType: "CONTAINER";
}

export const CONTAINER_CARD_OUTPUT: ContainerCardOutput = {
  containerType: "40ft HC",
  containersRequired: 2,
  palletsPerContainer: 20,
  totalPallets: 40,
  batteriesPerPallet: 8,
  totalBatteriesLoaded: 320,
  stackingLevels: 2,
  batteryGrid: "2 x 4",
  volumeUtilization: 61.5,
  weightUtilization: 54.2,
  documentsReady: ["Container loading plan"],
  summary: "EBATT-988 fixture: two 40 ft containers carry 320 batteries.",
  shouldSuggestSave: true,
  targetDocType: "CONTAINER",
};

/**
 * Intercept the chat transport with a hand-written UI message stream (the EBATT-494 idiom).
 * The `tool-output-available` success frame was confirmed against the installed `ai@6.0.333`
 * `UIMessageChunk` union (`output: unknown`), not copied from memory.
 */
export async function stubContainerCard(page: Page): Promise<void> {
  const stream = [
    `data: ${JSON.stringify({ type: "start", messageId: "m_ebatt988" })}\n\n`,
    `data: ${JSON.stringify({
      type: "tool-input-available",
      toolCallId: "call_988",
      toolName: "generateContainerLoadingPlan",
      input: {},
    })}\n\n`,
    `data: ${JSON.stringify({
      type: "tool-output-available",
      toolCallId: "call_988",
      output: CONTAINER_CARD_OUTPUT,
    })}\n\n`,
    `data: ${JSON.stringify({ type: "finish" })}\n\n`,
    "data: [DONE]\n\n",
  ].join("");
  await page.route("**/api/v1/ai/chat", (route) =>
    route.fulfill({
      status: 200,
      headers: {
        "content-type": "text/event-stream; charset=utf-8",
        "x-vercel-ai-ui-message-stream": "v1",
        "cache-control": "no-cache",
      },
      body: stream,
    }),
  );
}

export async function sendChatMessage(page: Page, text: string): Promise<void> {
  await expect(page.getByLabel("Message Battery Assistant")).toBeVisible({
    timeout: APPROVE_TIMEOUT_MS,
  });
  await page.getByLabel("Message Battery Assistant").fill(text);
  await page.getByRole("button", { name: "Send message" }).click();
}

export interface SignupFields {
  email: string;
  firstName?: string;
  lastName?: string;
}

/** Fill the form and tick both required boxes; the caller waits for/submits. */
export async function fillSignupForm(page: Page, fields: SignupFields): Promise<void> {
  await page.locator("#email").fill(fields.email);
  await page.locator("#first_name").fill(fields.firstName ?? "Visitor");
  await page.locator("#last_name").fill(fields.lastName ?? "Path");
  await page.locator("#consent").check();
  await page.locator("#terms_accepted").check();
}

export async function submitSignupAndWaitForSuccess(page: Page): Promise<void> {
  const submit = page.getByRole("button", { name: "Create Account" });
  await expect(submit).toBeEnabled({ timeout: APPROVE_TIMEOUT_MS });
  await submit.click();
  await expect(
    page.getByText("Account created successfully! Please check your email for verification instructions."),
  ).toBeVisible({ timeout: 30_000 });
}

export function verificationTokenFor(email: string): string {
  const rows = runSqlite(
    `SELECT verification_token AS token FROM users WHERE email = ${sqlLit(email.toLowerCase())}`,
  );
  const token = rows[0]?.token;
  if (typeof token !== "string" || token.length === 0) {
    throw new Error(`no verification_token for ${email}; did the signup POST succeed?`);
  }
  return token;
}

/** Read the session id from the verify route's Set-Cookie (Chromium drops Domain=ebatt.ai on localhost). */
export async function sessionIdFrom(response: Response): Promise<string> {
  const setCookie = (await response.headerValue("set-cookie")) ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_CONFIG.COOKIE_NAME}=([^;]+)`));
  if (!match) throw new Error(`set-cookie did not carry ${SESSION_CONFIG.COOKIE_NAME}: ${setCookie}`);
  return match[1];
}

/** Adopt a session cookie host-only (reused by verifyAndAdoptSession and case 8). */
export async function adoptSessionCookie(
  context: BrowserContext,
  baseURL: string,
  sessionId: string,
): Promise<void> {
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: sessionId, url: baseURL },
  ]);
}

/**
 * Verify the token, adopt the session host-only, and wait for EXACTLY `expectedPath`.
 *
 * Amendment A2: the landing path is a parameter, never "either /tools or /ai-assistant". The
 * predicate matches `URL.pathname`, so the landing's query string (`?welcome=true`) does not defeat
 * the exact-path wait.
 */
export async function verifyAndAdoptSession(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  token: string,
  expectedPath: string,
): Promise<void> {
  const verify = page.waitForResponse(
    (r) => r.request().method() === "POST" && new URL(r.url()).pathname === "/api/auth/verify",
    { timeout: APPROVE_TIMEOUT_MS },
  );
  await page.goto(`/auth/verify?token=${encodeURIComponent(token)}`);
  const response = await verify;
  const sessionId = await sessionIdFrom(response);
  await adoptSessionCookie(context, baseURL, sessionId);
  await page.waitForURL((url) => url.pathname === expectedPath, { timeout: APPROVE_TIMEOUT_MS });
}

/** Delete every row the real signup created for `email`, children first. */
export function cleanupByEmail(email: string): void {
  const e = sqlLit(email.toLowerCase());
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_versions WHERE doc_id IN
  (SELECT id FROM doc_register WHERE user_id IN (SELECT id FROM users WHERE email = ${e}));
DELETE FROM revision_events WHERE project_id IN
  (SELECT id FROM project_contexts WHERE user_id IN (SELECT id FROM users WHERE email = ${e}));
DELETE FROM doc_register WHERE user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM credits WHERE user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM project_contexts WHERE user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM user_sessions WHERE user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM memberships WHERE user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM organisations WHERE personal_user_id IN (SELECT id FROM users WHERE email = ${e});
DELETE FROM users WHERE email = ${e};`);
}

/** §4.2 — the case-8 seeded user with a valid session and NO project. */
export const NO_PROJECT_USER = {
  id: "e2e-988-np-user",
  email: "e2e-988-np@e2e.test",
  sessionId: "e2e-988-np-session",
} as const;

/** Delete the seeded no-project user and every row a prior case-8 run created for it. */
export function cleanupNoProjectUser(): void {
  const u = sqlLit(NO_PROJECT_USER.id);
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM doc_versions WHERE doc_id IN (SELECT id FROM doc_register WHERE user_id = ${u});
DELETE FROM revision_events WHERE project_id IN (SELECT id FROM project_contexts WHERE user_id = ${u});
DELETE FROM doc_register WHERE user_id = ${u};
DELETE FROM project_contexts WHERE user_id = ${u};
DELETE FROM memberships WHERE user_id = ${u};
DELETE FROM organisations WHERE personal_user_id = ${u};
DELETE FROM user_sessions WHERE id = ${sqlLit(NO_PROJECT_USER.sessionId)};
DELETE FROM users WHERE id = ${u};`);
}

/**
 * Seed the case-8 user with an active, unexpired session and no project. The columns and the
 * `getSession` admission query are the EBATT-841 seed shape proven against the local preview;
 * `tenant_id`/`role` and the nullable terms columns exist on the migrated schema.
 */
export function seedNoProjectUser(): void {
  cleanupNoProjectUser();
  runSqlite(`INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES (${sqlLit(NO_PROJECT_USER.id)}, ${sqlLit(NO_PROJECT_USER.email)}, 1, 'e2e.test',
  'business', 'E2E', 'NoProject', 'active', 'ebatt', 'user');
INSERT INTO user_sessions
  (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES (${sqlLit(NO_PROJECT_USER.sessionId)}, ${sqlLit(NO_PROJECT_USER.id)}, 'ebatt',
  '2099-01-01T00:00:00.000Z', datetime('now'), 1);`);
}

/**
 * Amendment A4: the roundtrip spec must not submit a sign-up unless `.dev.vars` pins the webhook.
 * `wrangler.jsonc` holds the real N8N webhook; without the `.dev.vars` override a test lead leaves
 * the host. Read the file in the test process (Node) and throw before any sign-up POST.
 */
export function assertPreviewWebhookPinned(): void {
  const file = resolve(process.cwd(), ".dev.vars");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(
      `EBATT-988 needs ${file} with "N8N_WEBHOOK_URL=http://127.0.0.1:9/ebatt-e2e-disabled"; ` +
        "see the plan's local-run block. Without it a real sign-up fires the production webhook.",
    );
  }
  if (!/^N8N_WEBHOOK_URL=/m.test(text)) {
    throw new Error(
      `${file} has no N8N_WEBHOOK_URL line — a real sign-up would fire the production webhook ` +
        "from wrangler.jsonc. Add the loopback override before running this spec.",
    );
  }
}

/** The anonymous-session cookie the first signed-out chat request sets (EBATT-216). */
export { ANON_COOKIE_NAME };
