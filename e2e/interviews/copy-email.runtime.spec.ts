/**
 * EBATT-851 Sprint 3 (§8.A, programme consent-v2-2026-12 C3) — the respondent's copy@2 email on a
 * real Workers preview (wording bumped to copy@2 by EBATT-877). One seeded invited respondent
 * answers screen 1, declines 2-12 and submits; the completed screen must name the address the
 * invitation went to, the capture server must hold exactly one copy@2 message with the pinned
 * subject and every pinned question, the local D1 row must record `copy_email_status='sent'`, and
 * the same sentence must survive a reload (it comes from `GET /me`, never from client state).
 *
 * Gating: the `interview-e2e` job runs this file through `playwright.interviews.config.ts`, which
 * starts the capture server and the local preview. It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Sprint 4 adds the operator leg to this same file: a real admin POST with a supplied address must
 * send exactly one copy and the blank-address POST must send none.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/copy-email.runtime.spec.ts
 */
import { expect, test } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION,
} from "../../src/lib/interviews/content/consent-texts";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import { respondentBankView } from "../../src/lib/interviews/respondent-view";
import { INTERVIEW_PAGE_PATH } from "../../src/lib/interviews/interview-api";
import { captureMark, capturedTo, readCaptured } from "./support/capture";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import {
  answerScreen, declineToReview, respondentOfInvitation, startInterview, submitAnswers,
} from "./support/respond-steps";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const RUN_ID = "copy851a";
const GUIDE = "A4";
const ANSWER_TEXT = "copy851a answer 1";
/** copy-email.ts keeps its subject private; the module is frozen this sprint, so pin the literal. */
const COPY_SUBJECT = "Your eBatt Limited interview: a copy of your answers";
const OPERATOR_RUN_ID = "copy851b";
const OPERATOR_EMAIL = "operator-copy-851b@e2e.invalid";
const RESPONSES_PATH = "/api/v1/admin/interviews/responses";
const STEP = { timeout: 30_000 };
const TEST_TIMEOUT_MS = 180_000;

test("[851] a submit sends exactly one copy@2 and the completed screen says so", async ({
  page, baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");
  test.skip(EXTERNAL_PREVIEW, "Needs the LOCAL D1 (runSqlite); a non-localhost preview is unreachable.");
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const set = bankSet(GUIDE);
  if (set === null) throw new Error(`no current ${GUIDE} bank set`);

  const ids = interviewRunIds(RUN_ID);
  seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
  try {
    await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    await startInterview(page, false);
    await answerScreen(page, 1, ANSWER_TEXT);
    await page.getByRole("button", { name: "Next", exact: true }).click(STEP);
    await declineToReview(page, 2);

    const mark = captureMark();
    await submitAnswers(page);

    const line = `We have emailed a copy to ${ids.respondent.email}.`;
    await expect(page.getByText(line, { exact: true })).toBeVisible(STEP);

    const captured = capturedTo(ids.respondent.email, mark);
    expect(captured).toHaveLength(1);
    const respondent = respondentOfInvitation(ids.invitationId);
    expect(captured[0].idempotencyKey).toBe(`interview-copy/${respondent.respondentId}`);
    expect(captured[0].body?.subject).toBe(COPY_SUBJECT);
    const text = captured[0].body?.text ?? "";
    for (const question of respondentBankView(set).questions) {
      expect(text).toContain(question.text);
    }
    expect(text).not.toContain("A4@2");
    expect(text).not.toContain("(A4");
    expect(text).not.toContain("Part 1");

    const rows = runSqlite(`SELECT copy_email_status AS status, copy_email_address AS address
      FROM interview_responses WHERE id = ${sqlLit(respondent.responseId)}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
    expect(rows[0].address).toBe(ids.respondent.email);

    await page.goto(`${baseURL}${INTERVIEW_PAGE_PATH}`);
    await expect(page.getByText(line, { exact: true })).toBeVisible(STEP);
  } finally {
    cleanupInterviewRun(ids);
  }
});

/** The UTC date (YYYY-MM-DD) offsetDays from now; -1 is at or before local today in every time zone. */
function utcDate(offsetDays: number): string {
  return new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

test("[851] an operator live entry with an email sends exactly one copy and a blank one sends none", async ({
  page, baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");
  test.skip(EXTERNAL_PREVIEW, "Needs the LOCAL D1 (runSqlite); a non-localhost preview is unreachable.");
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");
  const set = bankSet(GUIDE);
  if (set === null) throw new Error(`no current ${GUIDE} bank set`);
  const ids = interviewRunIds(OPERATOR_RUN_ID);
  seedInterviewRun(ids, { gate: "confirmed", invitation: "none" });
  try {
    await page.context().addCookies([sessionCookie(ids.admin.sessionId, baseURL)]);
    const answers = set.questions.map((question) => ({ questionId: question.id, disposition: "declined" }));
    const body = {
      cohortId: ids.cohortId, guideId: GUIDE,
      consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION, consentAttested: true,
      noticeGiven: { method: "read_aloud", date: utcDate(-1) },
      respondent: {
        channelRole: "installer", sectors: ["solar_hybrid"],
        personName: "E2E Operator Interview", email: OPERATOR_EMAIL,
      },
      interview: { date: utcDate(-1), medium: "phone", presentNames: ["E2E Operator"] },
      answers,
    };

    const mark = captureMark();
    const response = await page.request.post(RESPONSES_PATH, { data: body });
    expect(response.status()).toBe(201);
    const created = (await response.json()) as {
      result: { respondentId: string; responseId: string };
    };
    const captured = capturedTo(OPERATOR_EMAIL, mark);
    expect(captured).toHaveLength(1);
    expect(captured[0].idempotencyKey).toBe(`interview-copy/${created.result.respondentId}`);
    expect(captured[0].body?.subject).toBe(COPY_SUBJECT);
    const rows = runSqlite(`SELECT copy_email_status AS status, copy_email_address AS address
      FROM interview_responses WHERE id = ${sqlLit(created.result.responseId)}`);
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("sent");
    expect(rows[0].address).toBe(OPERATOR_EMAIL);

    const blankMark = captureMark();
    const blank = await page.request.post(RESPONSES_PATH, {
      data: { ...body, respondent: { ...body.respondent, email: undefined } },
    });
    expect(blank.status()).toBe(201);
    expect(readCaptured().slice(blankMark)).toHaveLength(0);
  } finally {
    cleanupInterviewRun(ids);
  }
});
