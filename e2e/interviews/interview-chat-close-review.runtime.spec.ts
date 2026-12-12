/**
 * EBATT-876 §8.A — after the scripted interviewer's close reply the chat opens the review screen
 * and disables Send on a real Workers preview.
 *
 * Seeds one confirmed A4 cohort and one in-progress response with 11 answered core rows (the three
 * `seedRespondentResponse` writes plus A4.04–A4.11) and one stored interviewer `close` row, leaving
 * CC.01 as the one open question. The mount `{}` open replays that stored close through
 * `run-turn.ts`, so no model call is made and no Anthropic key is needed. The spec then drives the
 * real preview: `/interview` offers the mode choice, the chat shows "Go to the review screen" and a
 * disabled Send, the count reads "Questions answered or skipped: 11", the click produces a 2xx
 * `GET /me`, and "Review your answers" renders one "Not answered" row (CC.01, "12 of 12") beside 11
 * "Answered" rows. A final D1 read proves the screen showed the seeded state without rewriting it.
 *
 * Pre-change discriminators on `main`: the action reads "Continue with the form", Send is enabled
 * while one question remains, and the count uses the old "Questions with a recorded answer" label.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because `runSqlite` opens the
 * repo-root `.wrangler/state` D1 that a localhost preview shares. Both guards are false in the
 * gating `interview-e2e` job, which fails on any skipped test.
 *
 * Every fixture id and address is this spec's own (`chat876`), outside the other specs' patterns, so
 * it can share one local D1. Cleanup deletes by those ids only.
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { composeClose } from "../../src/lib/interviews/ai/interviewer-script";
import { INTERVIEW_ME_PATH, INTERVIEW_PAGE_PATH } from "../../src/lib/interviews/interview-api";
import { respondentBankView } from "../../src/lib/interviews/respondent-view";
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { SEEDED_QUESTION_IDS, seedRespondentResponse, withCleanup } from "./support/review";
import { positionLabel } from "./support/respond-steps";
import { UI_WAIT_MS } from "./support/setup-steps";

const RUNTIME_CONFIG_ACTIVE = !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW = PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const SKIP_REASON =
  "Workers-runtime config only — run via playwright.interviews.config.ts or set E2E_PREVIEW_BASE_URL.";
const EXTERNAL_SKIP_REASON =
  "Needs the LOCAL D1 (runSqlite); a non-localhost external preview's database is unreachable.";

const RUN_ID = "chat876";
const OPEN_QUESTION = "CC.01";
const ANSWERED_COUNT = 11;
const CLOSED_COUNT_LINE = "Questions answered or skipped: 11";
const REVIEW_HEADING = "Review your answers";
const NOT_ANSWERED = "Not answered";
const ANSWERED_LABEL = "Answered";

/**
 * `sqlLit` refuses C0 control characters by design, but `composeClose(1)` is two lines joined by a
 * blank line, so it cannot be emitted as one literal. Build the same text in SQL from `char(10)`
 * pieces: the stored content is byte-identical and the SQL source carries no control character.
 */
function sqlText(value: string): string {
  return value.split("\n").map(sqlLit).join(" || char(10) || ");
}

const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const VIEW = respondentBankView(SET);
const CORE_TO_FILL = VIEW.questions.filter(
  (question) =>
    question.core &&
    question.id !== OPEN_QUESTION &&
    !(new Set<string>(SEEDED_QUESTION_IDS)).has(question.id),
);

test("[876-RA] the chat close opens the review screen with Send disabled and a truthful count",
  async ({ page, context, baseURL }) => {
    test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
    test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
    test.setTimeout(120_000);
    if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

    const ids = interviewRunIds(RUN_ID);
    await withCleanup(async () => {
      seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
      const mine = seedRespondentResponse(ids, ["form", "ai"]);
      runSqlite(`UPDATE interview_cohorts SET ai_enabled = 1 WHERE id = ${sqlLit(ids.cohortId)}`);

      const answerRows = CORE_TO_FILL.map((question, index) => `(${sqlLit(`ians_e2e_${ids.runId}_x${index + 1}`)},
        ${sqlLit(mine.responseId)}, ${sqlLit(question.id)}, ${question.rev}, 'answered',
        ${sqlLit(`e2e answer ${question.id}`)}, 'form')`);
      runSqlite(`PRAGMA defer_foreign_keys = TRUE;
INSERT INTO interview_answers (id, response_id, question_id, question_rev, disposition, answer_text, source)
VALUES ${answerRows.join(",\n  ")};
INSERT INTO interview_messages (id, response_id, seq, role, content, question_id, kind)
VALUES (${sqlLit(`imsg_e2e_${ids.runId}`)}, ${sqlLit(mine.responseId)}, 1, 'interviewer',
        ${sqlText(composeClose(1))}, NULL, 'close');`);

      await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
      await page.goto(`${baseURL}${INTERVIEW_PAGE_PATH}`);

      // 1. the mode choice, then the chat mounts on the AI choice
      await expect(page.getByRole("heading", { name: "How would you like to answer?" }))
        .toBeVisible({ timeout: UI_WAIT_MS });
      await page.getByRole("button", { name: "Answer with the AI interviewer" })
        .click({ timeout: UI_WAIT_MS });

      // 2. the close action, not the form action
      await expect(page.getByRole("button", { name: "Go to the review screen" }))
        .toBeVisible({ timeout: UI_WAIT_MS });
      await expect(page.getByRole("button", { name: "Continue with the form" })).toHaveCount(0);

      // 3. Send is disabled on the close reply
      await expect(page.getByRole("button", { name: "Send" })).toBeDisabled({ timeout: UI_WAIT_MS });

      // 4. the truthful count
      await expect(page.getByText(CLOSED_COUNT_LINE, { exact: true }))
        .toBeVisible({ timeout: UI_WAIT_MS });

      // 5. the review click re-reads GET /me and it answers 2xx
      const reloaded = page.waitForResponse(
        (response) =>
          response.request().method() === "GET" &&
          new URL(response.url()).pathname === INTERVIEW_ME_PATH,
      );
      await page.getByRole("button", { name: "Go to the review screen" })
        .click({ timeout: UI_WAIT_MS });
      expect((await reloaded).status()).toBe(200);

      // 6. the review screen: one open row (CC.01, "12 of 12"), 11 answered rows
      await expect(page.getByRole("heading", { name: REVIEW_HEADING }))
        .toBeVisible({ timeout: UI_WAIT_MS });
      await expect(positionLabel(page, 12)).toBeVisible({ timeout: UI_WAIT_MS });
      await expect(page.getByText(NOT_ANSWERED, { exact: true })).toHaveCount(1);
      await expect(page.getByText(ANSWERED_LABEL, { exact: true })).toHaveCount(ANSWERED_COUNT);

      // 7. the screen showed the seeded state: one close row and 11 answer rows, unchanged
      const closeRows = runSqlite(`SELECT kind FROM interview_messages
  WHERE response_id = ${sqlLit(mine.responseId)}`);
      expect(closeRows).toHaveLength(1);
      expect(closeRows[0].kind).toBe("close");
      const storedAnswerRows = runSqlite(`SELECT COUNT(*) AS n FROM interview_answers
  WHERE response_id = ${sqlLit(mine.responseId)}`);
      expect(Number(storedAnswerRows[0]?.n)).toBe(ANSWERED_COUNT);
    }, async () => {
      cleanupInterviewRun(ids);
    });
  });
