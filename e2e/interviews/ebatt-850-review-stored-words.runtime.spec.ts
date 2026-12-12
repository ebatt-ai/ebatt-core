/**
 * EBATT-850 §8.A — the review screen shows each row's question text and the exact stored words.
 *
 * Seeds one confirmed A4 cohort and one in-progress response with three answered rows, then marks
 * A4.02 `source = 'ai'` with `answer_text = 'I'd prefer not to say.'` through the local D1 (the
 * apostrophe is escaped by `sqlLit`, never a hand-built quote). It signs in as the respondent and
 * drives the real Workers preview: `/interview` opens at "4 of 12", "Review answers" opens the
 * review list, row 2 reads the A4.02 question text and the exact stored words, `GET /me` carries
 * the same question text and `answerText`, and the stored row still has `source = 'ai'` and the
 * same words — the screen displayed the row, it did not rewrite it.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because `runSqlite` opens the
 * repo-root `.wrangler/state` D1 that a localhost preview shares. Both guards are false in the
 * gating `interview-e2e` job, which fails on any skipped test.
 *
 * Every fixture id and address is this spec's own (`rw850`), outside the probe and other specs'
 * patterns, so it can share one local D1. Cleanup deletes by those ids only.
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { INTERVIEW_ME_PATH } from "../../src/lib/interviews/interview-api";
import type { RespondentMeView } from "../../src/lib/interviews/respondent-state";
import { respondentBankView } from "../../src/lib/interviews/respondent-view";
import { cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie } from "./support/fixtures";
import { seedRespondentResponse, withCleanup } from "./support/review";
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
const REVIEW_HEADING = "Review your answers";
const LIMITED_QUESTION = "A4.02";
const STORED_WORDS = "I'd prefer not to say.";
const ANSWERS_LABEL = "Answered";

const SET = bankSet("A4");
if (SET === null) throw new Error("no current A4 bank set");
const LIMITED_QUESTION_ENTRY = respondentBankView(SET).questions.find(
  (question) => question.id === LIMITED_QUESTION,
);
if (LIMITED_QUESTION_ENTRY === undefined) throw new Error(`the A4 bank has no ${LIMITED_QUESTION}`);
const LIMITED_QUESTION_TEXT = LIMITED_QUESTION_ENTRY.text;

test("[850-RA] the review screen shows an AI-stored answer's question and exact words", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

  const ids = interviewRunIds("rw850");
  await withCleanup(async () => {
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
    const mine = seedRespondentResponse(ids, ["form"]);
    runSqlite(`UPDATE interview_answers SET source = 'ai', answer_text = ${sqlLit(STORED_WORDS)}
  WHERE response_id = ${sqlLit(mine.responseId)} AND question_id = ${sqlLit(LIMITED_QUESTION)}`);

    await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    await page.goto(`${baseURL}/interview`);

    await expect(positionLabel(page, 4)).toBeVisible({ timeout: UI_WAIT_MS });
    await page.getByRole("button", { name: "Review answers", exact: true }).click({ timeout: UI_WAIT_MS });
    await expect(page.getByRole("heading", { name: REVIEW_HEADING })).toBeVisible({ timeout: UI_WAIT_MS });

    const secondRow = page.getByRole("listitem").filter({ has: positionLabel(page, 2) });
    await expect(secondRow.getByText(ANSWERS_LABEL, { exact: true }))
      .toBeVisible({ timeout: UI_WAIT_MS });
    await expect(secondRow.getByText(LIMITED_QUESTION_TEXT, { exact: true }))
      .toBeVisible({ timeout: UI_WAIT_MS });
    await expect(secondRow.getByText(STORED_WORDS, { exact: true }))
      .toBeVisible({ timeout: UI_WAIT_MS });

    const response = await page.request.get(INTERVIEW_ME_PATH);
    expect(response.status()).toBe(200);
    const body = (await response.json()) as { success: boolean; result: RespondentMeView };
    expect(body.success).toBe(true);
    const guide = body.result.guides.find((entry) => entry.guideId === "A4");
    expect(guide?.questions.find((question) => question.id === LIMITED_QUESTION)?.text)
      .toBe(LIMITED_QUESTION_TEXT);
    const answer = body.result.answers.find((entry) => entry.questionId === LIMITED_QUESTION);
    expect(answer?.disposition).toBe("answered");
    expect(answer?.answerText).toBe(STORED_WORDS);

    const stored = runSqlite(`SELECT source, answer_text FROM interview_answers
  WHERE response_id = ${sqlLit(mine.responseId)} AND question_id = ${sqlLit(LIMITED_QUESTION)}`);
    expect(stored).toHaveLength(1);
    expect(stored[0].source).toBe("ai");
    expect(stored[0].answer_text).toBe(STORED_WORDS);
  }, async () => {
    cleanupInterviewRun(ids);
  });
});
