/**
 * EBATT-269 §8.A runtime acceptance (Sprint 4) — the ONE test that disproves
 * the carried R1 live-Worker 500 (drawings-500 class).
 *
 * Every prior EBATT-269 test mocks the hook and/or fetch and runs under
 * Node + jsdom. None exercises `POST /api/v1/expert-queue/[id]/reply` on the
 * Workers runtime, where the route reads its env from
 * `Symbol.for('__cloudflare-context__')` (absent under `next dev`). This spec
 * drives a REAL Chromium against a REAL Workers runtime (opennextjs preview /
 * wrangler dev, or an external preview via E2E_PREVIEW_BASE_URL): the browser
 * renders the EXPERT_ADVICE PDF (@react-pdf/renderer in-browser) and uploads it
 * multipart to workerd, which re-verifies the SHA-256, persists, and returns
 * 200. Capturing that 200 is the only real disproof of a live 500.
 *
 * Prerequisites (Phase 4 / tester — see
 * docs/test-plans/EBATT-269-runtime-acceptance.md):
 *   npx playwright install chromium --with-deps
 *   npx wrangler d1 migrations apply ebatt-users-v4 --local --config wrangler.jsonc
 *   npx tsx scripts/seed-expert-reply-e2e.ts
 *   npm run test:e2e:runtime   (uses playwright.preview.config.ts)
 *
 * This spec MUST NOT run against the default `next dev` config — it would
 * 503 on the missing cloudflare-context and prove nothing. It therefore
 * self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG,
 * set by playwright.preview.config.ts) or an external preview URL is provided.
 */
import { test, expect } from "@playwright/test";
// Relative (not "@/") import: no existing e2e spec relies on the tsconfig path
// alias, so we avoid depending on Playwright honoring it.
import { SESSION_CONFIG } from "../src/lib/auth/types";
import { FIXTURE } from "../scripts/seed-expert-reply-e2e";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;

const REPLY_PATH_RE = /\/api\/v1\/expert-queue\/[^/]+\/reply$/;
const REPLY_TEXT =
  "Apply a 0.93 temperature-derating factor at 35 °C per IEEE 485 Table 1 and " +
  "hold a 1.25 aging margin for the 8-year design life; net sizing factor ≈ 1.34.";

test("[S4-A] expert submits a reply against the live Worker runtime → 200, no 500", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(
    !RUNTIME_CONFIG_ACTIVE,
    "Workers-runtime config only — run via `npm run test:e2e:runtime` " +
      "(playwright.preview.config.ts) or set E2E_PREVIEW_BASE_URL. A `next dev` " +
      "run cannot populate __cloudflare-context__ and proves nothing.",
  );
  test.setTimeout(120_000);

  if (!baseURL) {
    throw new Error("baseURL is required (set by playwright.preview.config.ts)");
  }

  // Forge the expert session: set the opaque seeded session cookie. The route
  // and the page resolve it via getSession() against the seeded user_sessions
  // row — no signing, no cloud credentials.
  await context.addCookies([
    {
      name: SESSION_CONFIG.COOKIE_NAME,
      value: FIXTURE.sessionId,
      url: baseURL,
    },
  ]);

  // Capture the live reply POST status. A 500/503 here is the drawings-500
  // regression and MUST fail this test (Definition of Failure #1).
  let replyStatus: number | null = null;
  page.on("response", (resp) => {
    if (
      resp.request().method() === "POST" &&
      REPLY_PATH_RE.test(new URL(resp.url()).pathname)
    ) {
      replyStatus = resp.status();
    }
  });

  await page.goto(`/expert-queue/${FIXTURE.requestId}`);

  // The claimed request rendered under the real session (list-fetch + render).
  await expect(page.getByText(/IEEE 485/i).first()).toBeVisible({
    timeout: 30_000,
  });

  // Compose a >= 20-char reply and submit. The hook renders the PDF in the
  // browser and POSTs the multipart payload to workerd.
  await page.getByLabel("Your reply").fill(REPLY_TEXT);

  const replyResponsePromise = page.waitForResponse(
    (resp) =>
      resp.request().method() === "POST" &&
      REPLY_PATH_RE.test(new URL(resp.url()).pathname),
    { timeout: 90_000 },
  );

  await page.getByRole("button", { name: "Submit reply" }).click();

  const replyResponse = await replyResponsePromise;
  const capturedStatus = replyResponse.status();

  // HARD GATE — the live Worker persisted the uploaded PDF and returned 200.
  expect(
    capturedStatus,
    `live reply route returned ${capturedStatus} (expected 200). A 500/503 is ` +
      `the drawings-500 regression — capture the response body and the ` +
      `expert_queue_reply_error log and reject to builder.`,
  ).toBe(200);
  // The page-level listener observed the same 200.
  expect(replyStatus).toBe(200);

  // Success state confirms the end-to-end render → upload → persist path.
  await expect(
    page.getByRole("heading", { name: "Reply submitted" }),
  ).toBeVisible({ timeout: 15_000 });
});
