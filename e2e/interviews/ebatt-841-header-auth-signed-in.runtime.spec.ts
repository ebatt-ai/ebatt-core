/**
 * EBATT-841 §8.A (#2704) — the site header shows the signed-in state straight after a
 * client-navigated sign-in or email verification.
 *
 * The root layout renders <Header /> once, and both completion screens finish with `router.push`
 * (a client navigation), so the header keeps the anonymous answer its one-shot effect received on
 * /auth/login or /auth/verify. Before the fix the header still shows "Sign in" until a hard reload;
 * after the fix `useAdminAuth` re-probes /api/auth/check when the pathname changes.
 *
 * Gating: the `interview-e2e` job runs every e2e/interviews/**\/*.runtime.spec.ts on the PR's local
 * Workers preview (playwright.interviews.config.ts: retries 0, workers 1). This file self-skips
 * unless that config ran it (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL).
 *
 * Localhost cookie accommodation (plan Phase 3, Key finding 2): the real sign-in routes set the
 * session cookie with Domain=ebatt.ai (tenant cookieDomain, src/lib/auth/session.ts:228-234), and a
 * Chromium browser on http://localhost:8788 rejects that cookie. The leg therefore reads the route's
 * own Set-Cookie, extracts the session id, and adds it to the Playwright context as a host-only
 * cookie for the preview URL before the delayed client navigation. The real route, session row and
 * /api/auth/check stay in the leg; only the cookie the local browser refuses is supplied. The
 * product's cookie/session logic is unchanged (SPEC §4.3, owner ruling 2026-12-01).
 *
 * `runSqlite` opens the repo-root `.wrangler/state` D1 that only a localhost preview shares, so a
 * non-localhost external preview is skipped. Every id is derived from this spec; cleanup deletes by
 * exact id, children first.
 *
 * The legs fail on the pre-fix hook: without the `[pathname]` effect the header never re-probes, so
 * the anonymous first answer keeps "Sign in" visible and the account-menu button never appears.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts \
 *     e2e/interviews/ebatt-841-header-auth-signed-in.runtime.spec.ts
 */
import {
  test,
  expect,
  type BrowserContext,
  type Page,
  type Response,
} from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { SESSION_CONFIG } from "../../src/lib/auth/types";
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON = "Workers-runtime config only (playwright.interviews.config.ts).";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

/** The console's 30 s cold-preview wait (setup-steps.ts:24 UI_WAIT_MS precedent). */
const UI_WAIT_MS = 30_000;
/** sessionStorage key the init script increments once per document; a client navigation keeps it. */
const DOC_COUNTER = "ebatt841_docs";
const CHECK_PATH = "/api/auth/check";
const SIGN_IN = "Sign in";
const SIGN_UP = "Sign up";

interface SeededAccount {
  userId: string;
  email: string;
  token: string;
  verified: boolean;
}

/** E1: a verified account, signed in by a magic link. E2: an unverified account, signed in by verify. */
const LOGIN_ACCOUNT: SeededAccount = {
  userId: "e2e-841-login",
  email: "e2e-841-login@e2e.invalid",
  token: "e2e-841-login-token",
  verified: true,
};
const VERIFY_ACCOUNT: SeededAccount = {
  userId: "e2e-841-verify",
  email: "e2e-841-verify@e2e.invalid",
  token: "e2e-841-verify-token",
  verified: false,
};
const USER_IDS = [LOGIN_ACCOUNT.userId, VERIFY_ACCOUNT.userId];

test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
test.describe.configure({ mode: "serial" });

/** Deletes every row the sign-in hooks and the real sign-in create for these users, children first. */
function cleanup(): void {
  const ids = USER_IDS.map(sqlLit).join(", ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM memberships WHERE user_id IN (${ids});
DELETE FROM organisations WHERE personal_user_id IN (${ids});
DELETE FROM user_sessions WHERE user_id IN (${ids});
DELETE FROM users WHERE id IN (${ids});`);
}

/** Inserts both accounts with the login/verify token the real routes read. */
function seed(): void {
  const values = [LOGIN_ACCOUNT, VERIFY_ACCOUNT]
    .map(
      (account) => `(${sqlLit(account.userId)}, ${sqlLit(account.email)},
        ${account.verified ? 1 : 0}, 'e2e.invalid', 'business', 'E2E', 'Header',
        'active', 'ebatt', 'user', ${sqlLit(account.token)}, datetime('now','+1 hour'))`,
    )
    .join(",\n  ");
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role, verification_token, verification_expires)
VALUES
  ${values};`);
}

test.beforeAll(() => {
  cleanup();
  seed();
});
test.afterAll(() => {
  cleanup();
});

/** Runs once per document; a same-document client navigation does not increment it. */
async function installDocumentCounter(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    const next = Number(sessionStorage.getItem(key) ?? "0") + 1;
    sessionStorage.setItem(key, String(next));
  }, DOC_COUNTER);
}

/** The session id from the route's Set-Cookie header (the one Chromium drops on localhost). */
async function sessionIdFrom(response: Response): Promise<string> {
  // Response.headers() omits cookie-related headers; headerValue('set-cookie') includes them.
  const setCookie = (await response.headerValue("set-cookie")) ?? "";
  const match = setCookie.match(new RegExp(`${SESSION_CONFIG.COOKIE_NAME}=([^;]+)`));
  if (!match) throw new Error(`set-cookie did not carry ${SESSION_CONFIG.COOKIE_NAME}: ${setCookie}`);
  return match[1];
}

/**
 * Drives one sign-in leg: install the document counter, go to the completion screen, wait for the
 * page's own token POST, add the route-issued session as a host-only cookie, then let the delayed
 * client navigation land on /tools. Returns after the URL reached /tools; the caller asserts the
 * header. The initial /api/auth/check request is awaited BEFORE the cookie is added, so the first
 * header answer is anonymous and only the pathname change can produce the signed-in state.
 */
async function signInAndNavigate(
  page: Page,
  context: BrowserContext,
  baseURL: string,
  screenPath: string,
  completePath: string,
): Promise<void> {
  await installDocumentCounter(page);

  const firstCheck = page.waitForRequest(
    (request) => new URL(request.url()).pathname === CHECK_PATH,
    { timeout: UI_WAIT_MS },
  );
  const completion = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      new URL(response.url()).pathname === completePath,
    { timeout: UI_WAIT_MS },
  );

  await page.goto(screenPath);
  await firstCheck;

  const response = await completion;
  const sessionId = await sessionIdFrom(response);
  await context.addCookies([
    { name: SESSION_CONFIG.COOKIE_NAME, value: sessionId, url: baseURL },
  ]);

  await page.waitForURL("**/tools**", { timeout: UI_WAIT_MS });
}

/** The account-menu button is visible inside the banner and neither auth link is. */
async function expectSignedInHeader(page: Page, email: string): Promise<void> {
  const banner = page.getByRole("banner").first();
  await expect(
    banner.getByRole("button", { name: `Account menu for ${email}` }),
  ).toBeVisible({ timeout: UI_WAIT_MS });
  await expect(banner.getByRole("link", { name: SIGN_IN })).toHaveCount(0);
  await expect(banner.getByRole("link", { name: SIGN_UP })).toHaveCount(0);
}

test("[841-a] a magic-link sign-in shows the account menu on the first /tools view", async ({
  page, context, baseURL,
}) => {
  test.setTimeout(60_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");

  await signInAndNavigate(
    page,
    context,
    baseURL,
    `/auth/login?token=${encodeURIComponent(LOGIN_ACCOUNT.token)}`,
    "/api/auth/login/complete",
  );

  expect(new URL(page.url()).pathname).toBe("/tools");
  await expectSignedInHeader(page, LOGIN_ACCOUNT.email);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), DOC_COUNTER)).toBe("1");
});

test("[841-b] an email verification shows the account menu on the first /tools view", async ({
  page, context, baseURL,
}) => {
  test.setTimeout(60_000);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");

  await signInAndNavigate(
    page,
    context,
    baseURL,
    `/auth/verify?token=${encodeURIComponent(VERIFY_ACCOUNT.token)}`,
    "/api/auth/verify",
  );

  expect(new URL(page.url()).pathname).toBe("/tools");
  await expectSignedInHeader(page, VERIFY_ACCOUNT.email);
  expect(await page.evaluate((key) => sessionStorage.getItem(key), DOC_COUNTER)).toBe("1");
});
