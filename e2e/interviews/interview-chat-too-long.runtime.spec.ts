/**
 * EBATT-840 §8.A — the AI chat box keeps an over-long message and refuses it on a real Workers
 * preview. Issue #2703; manual test AI-06.1.
 *
 * Before this change the textarea carried `maxLength={INTERVIEW_CHAT_MAX_CHARS}` (4,000), so the
 * browser cut a typed or pasted message with no visible signal and the route's own refusal was
 * unreachable. This spec drives the real editing path (a paste-shaped `keyboard.insertText`), not a
 * vitest mock, and asserts:
 *   1. the message box has no `maxlength` attribute;
 *   2. `insertText` of 4,001 characters leaves `inputValue()` at 4,001 characters;
 *   3. "That message is too long" is visible and Send is disabled;
 *   4. the live count reads "4001 / 4000 characters";
 *   5. filling exactly 4,000 characters removes the refusal and enables Send.
 *
 * Pre-change discriminators (each fails on `main@da6d10ac6`): leg 1 (the box carries
 * `maxlength="4000"`), leg 3 (no refusal line exists and Send is enabled with questions remaining),
 * leg 4 (no count line exists). Leg 2 is behavioural, not the discriminator: Playwright's `fill()`
 * sets the value directly and never reproduced the UA cut; whether Chromium truncates `insertText`
 * at a `maxlength` is not asserted. The deterministic proof is leg 1 plus legs 3-5.
 *
 * The spec never presses Send, so no model call is made and no Anthropic key is needed. It
 * self-skips outside the Workers-runtime config (`playwright.interviews.config.ts`,
 * E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL) and cannot run against a non-localhost external
 * preview because `runSqlite` opens the repo-root `.wrangler/state` D1 that only a localhost
 * preview shares. Both skip conditions are false in the gating `interview-e2e` job
 * (E2E_PREVIEW_BASE_URL=http://localhost:8788), whose "Assert the suite ran" step fails on a skip.
 *
 * Fixtures: run id `chat840` via `interviewRunIds`; `seedInterviewRun(ids, { gate: "confirmed",
 * invitation: "sent" })` seeds an invited A4 respondent on a cohort with `ai_enabled = 0`, so one
 * single-statement `UPDATE` switches this run's cohort on before the first `GET /me`.
 * `cleanupInterviewRun(ids)` runs in `finally` and deletes by this spec's exact ids only (`chat840`
 * is outside every other run id), so the suite can share one local D1.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   printf 'RESEND_API_KEY=test-dummy\nRESEND_API_BASE=http://127.0.0.1:4010\n' >> .dev.vars
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/interview-chat-too-long.runtime.spec.ts --reporter=list
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";

const RUN_ID = "chat840";
const INTERVIEW_PATH = "/interview";
const LIMIT = 4_000;
const TOO_LONG = "x".repeat(LIMIT + 1);
const AT_LIMIT = "y".repeat(LIMIT);
const COUNT_ID = "#interview-chat-count";
/** Scope the refusal to the component's own node: the App Router announcer also has role=alert. */
const TOO_LONG_ID = "#interview-chat-too-long";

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

test("[840] an over-long message is kept, counted and refused on a real Workers preview",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    try {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      runSqlite(`UPDATE interview_cohorts SET ai_enabled = 1 WHERE id = ${sqlLit(ids.cohortId)}`);
      await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);

      await page.goto(`${baseURL}${INTERVIEW_PATH}`);
      await page.getByLabel("Answer with the AI interviewer").check({ timeout: 30_000 });
      await page.getByRole("button", { name: "Continue" }).click({ timeout: 30_000 });
      await page.getByLabel("Solar and hybrid").check({ timeout: 30_000 });
      await page.getByRole("button", { name: "Agree and start the interview" })
        .click({ timeout: 30_000 });
      await expect(page.getByRole("heading", { name: "How would you like to answer?" }))
        .toBeVisible({ timeout: 30_000 });
      await page.getByRole("button", { name: "Answer with the AI interviewer" })
        .click({ timeout: 30_000 });

      const box = page.getByLabel("Your message");
      await expect(box).toBeVisible({ timeout: 30_000 });

      // 1. the UA can no longer cut the text
      await expect(box).not.toHaveAttribute("maxlength");
      // 2. the editing path a paste takes keeps every character
      await box.click();
      await page.keyboard.insertText(TOO_LONG);
      expect(await box.inputValue()).toHaveLength(LIMIT + 1);
      // 3. the refusal and the disabled Send
      await expect(page.locator(TOO_LONG_ID)).toHaveText("That message is too long");
      await expect(page.locator(TOO_LONG_ID)).toHaveAttribute("role", "alert");
      await expect(page.getByRole("button", { name: "Send" })).toBeDisabled();
      // 4. the live count
      await expect(page.locator(COUNT_ID)).toHaveText("4001 / 4000 characters");
      // 5. within the limit the refusal clears and Send is usable
      await box.fill(AT_LIMIT);
      await expect(page.locator(TOO_LONG_ID)).toHaveCount(0);
      await expect(page.locator(COUNT_ID)).toHaveText("4000 / 4000 characters");
      await expect(page.getByRole("button", { name: "Send" })).toBeEnabled();
    } finally {
      cleanupInterviewRun(ids);
    }
  });
