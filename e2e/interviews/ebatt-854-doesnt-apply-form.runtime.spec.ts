/**
 * EBATT-854 §8.A — the respondent form stores a "Doesn't apply" no-text disposition.
 *
 * Seeds one confirmed A4 cohort and one in-progress response with three answered rows, signs in as
 * the respondent and drives the real Workers preview: `/interview` opens at "4 of 12", clicking
 * "Doesn't apply" sends one `PUT /api/v1/interviews/me/answers` and the screen shows
 * `You chose "Doesn't apply"`; the local D1 row for A4.04 is `not_applicable` with
 * `answer_text = NULL` and `source = 'form'`; "Review answers" opens the review list and row 4
 * reads "Doesn't apply", never "Answered" — the shipped EBATT-843 label.
 *
 * Self-skips unless the Workers-runtime config ran it (E2E_RUNTIME_CONFIG, set by
 * playwright.interviews.config.ts) and the preview is local, because `runSqlite` opens the
 * repo-root `.wrangler/state` D1 that a localhost preview shares. Both guards are false in the
 * gating `interview-e2e` job, which fails on any skipped test.
 *
 * Every fixture id and address is this spec's own (`da854`), outside the probe and other specs'
 * patterns, so it can share one local D1. Cleanup deletes by those ids only.
 */
import { test, expect } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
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
const NOT_APPLICABLE_LABEL = "Doesn't apply";
const ANSWERED_LABEL = "Answered";
const DECLINED_LABEL = "Prefer not to say";
const NOT_APPLICABLE_NOTE = 'You chose "Doesn\'t apply"';
const QUESTION = "A4.04";

test("[854-RA] a form tap stores not_applicable and the review row reads Doesn't apply", async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, SKIP_REASON);
  test.skip(EXTERNAL_PREVIEW, EXTERNAL_SKIP_REASON);
  test.setTimeout(120_000);
  if (!baseURL) throw new Error("baseURL is required (set by playwright.interviews.config.ts)");

  const ids = interviewRunIds("da854");
  await withCleanup(async () => {
    seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
    const mine = seedRespondentResponse(ids, ["form"]);

    await context.addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    await page.goto(`${baseURL}/interview`);

    await expect(positionLabel(page, 4)).toBeVisible({ timeout: UI_WAIT_MS });
    await page.getByRole("button", { name: NOT_APPLICABLE_LABEL, exact: true }).click({ timeout: UI_WAIT_MS });
    await expect(page.getByText(NOT_APPLICABLE_NOTE, { exact: true })).toBeVisible({ timeout: UI_WAIT_MS });

    const stored = runSqlite(`SELECT disposition, answer_text AS answerText, source
  FROM interview_answers
 WHERE response_id = ${sqlLit(mine.responseId)} AND question_id = ${sqlLit(QUESTION)}`);
    expect(stored).toHaveLength(1);
    expect(stored[0].disposition).toBe("not_applicable");
    expect(stored[0].answerText).toBeNull();
    expect(stored[0].source).toBe("form");

    await page.getByRole("button", { name: "Review answers", exact: true }).click({ timeout: UI_WAIT_MS });
    await expect(page.getByRole("heading", { name: REVIEW_HEADING })).toBeVisible({ timeout: UI_WAIT_MS });

    const fourthRow = page.getByRole("listitem").filter({ has: positionLabel(page, 4) });
    await expect(fourthRow.getByText(NOT_APPLICABLE_LABEL, { exact: true }))
      .toBeVisible({ timeout: UI_WAIT_MS });
    await expect(fourthRow.getByText(ANSWERED_LABEL, { exact: true })).toHaveCount(0);
    await expect(fourthRow.getByText(NOT_APPLICABLE_NOTE, { exact: true })).toHaveCount(0);
    await expect(page.getByText(ANSWERED_LABEL, { exact: true })).toHaveCount(3);
    await expect(page.getByText(DECLINED_LABEL, { exact: true })).toHaveCount(0);
  }, async () => {
    cleanupInterviewRun(ids);
  });
});
