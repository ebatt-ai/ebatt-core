/**
 * EBATT-855 Sprint 2 (§8.A, programme consent-v2-2026-12 C6) — the interview completion reward on a
 * real Workers preview. One seeded invited respondent declines every question and submits; the
 * completed screen must show exactly "We have added 3 free report credits to your ebatt.ai
 * account.", the local D1 must hold exactly one promotional credit row keyed by
 * `interview-reward:<respondentId>`, the same line must survive a reload (it comes from `GET /me`,
 * never client state), a second completion must be 409 `response_complete` with no second row, and
 * a withdrawal must leave the row in place (no clawback).
 *
 * Gating: the `interview-e2e` job runs this file through `playwright.interviews.config.ts`, which
 * starts the capture server and the local preview. It self-skips unless that config ran it
 * (E2E_RUNTIME_CONFIG / E2E_PREVIEW_BASE_URL). `runSqlite` opens the repo-root `.wrangler/state`
 * D1 that only a localhost preview shares, so a non-localhost external preview is skipped.
 *
 * Prerequisites:
 *   npx playwright install chromium
 *   npx wrangler d1 migrations apply DB --local --config wrangler.jsonc
 *   npx playwright test --config playwright.interviews.config.ts e2e/interviews/completion-reward.runtime.spec.ts
 */
import { expect, test } from "@playwright/test";
// Relative imports: Playwright does not honour the tsconfig "@/" alias here.
import { runSqlite } from "../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../scripts/lib/probe-sql";
import { INTERVIEW_COMPLETE_PATH, INTERVIEW_PAGE_PATH } from "../../src/lib/interviews/interview-api";
import {
  cleanupInterviewRun, interviewRunIds, seedInterviewRun, sessionCookie,
} from "./support/fixtures";
import {
  declineToReview, respondentOfInvitation, startInterview, submitAnswers, withdrawFromRecorded,
} from "./support/respond-steps";

const RUNTIME_CONFIG_ACTIVE =
  !!process.env.E2E_RUNTIME_CONFIG || !!process.env.E2E_PREVIEW_BASE_URL;
/** A preview on this machine shares the repo-root `.wrangler/state` D1 that runSqlite opens. */
const PREVIEW_HOST = process.env.E2E_PREVIEW_BASE_URL
  ? new URL(process.env.E2E_PREVIEW_BASE_URL).hostname
  : "";
const EXTERNAL_PREVIEW =
  PREVIEW_HOST !== "" && PREVIEW_HOST !== "localhost" && PREVIEW_HOST !== "127.0.0.1";
const RUN_ID = "rwd855a";
const REWARD_LINE = "We have added 3 free report credits to your ebatt.ai account.";
const STEP = { timeout: 30_000 };
const TEST_TIMEOUT_MS = 180_000;

interface CreditsRow {
  userId: string;
  creditType: string;
  granted: number;
  remaining: number;
  expires: number;
  sessionId: string;
  priceId: string;
}

/** The respondent's credit rows, read from the local D1 by exact user id (never LIKE). */
function creditsRows(userId: string): CreditsRow[] {
  return runSqlite(`SELECT user_id AS userId, credit_type AS creditType,
       credits_granted AS granted, credits_remaining AS remaining,
       expires, stripe_session_id AS sessionId, stripe_price_id AS priceId
  FROM credits WHERE user_id = ${sqlLit(userId)}`) as unknown as CreditsRow[];
}

test("[855] a first submit grants one reward, the screen says so, it survives reload, a repeat 409s and withdrawal keeps it", async ({
  page, baseURL,
}) => {
  test.skip(!RUNTIME_CONFIG_ACTIVE, "Workers-runtime config only (playwright.interviews.config.ts).");
  test.skip(EXTERNAL_PREVIEW, "Needs the LOCAL D1 (runSqlite); a non-localhost preview is unreachable.");
  test.setTimeout(TEST_TIMEOUT_MS);
  if (!baseURL) throw new Error("baseURL is required (playwright.interviews.config.ts)");

  const ids = interviewRunIds(RUN_ID);
  seedInterviewRun(ids, { gate: "confirmed", invitation: "sent" });
  try {
    await page.context().addCookies([sessionCookie(ids.respondent.sessionId, baseURL)]);
    await startInterview(page, false);
    await declineToReview(page, 1);
    await submitAnswers(page);

    await expect(page.getByText(REWARD_LINE, { exact: true })).toBeVisible(STEP);

    const { respondentId } = respondentOfInvitation(ids.invitationId);
    const rows = creditsRows(ids.respondent.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].userId).toBe(ids.respondent.userId);
    expect(rows[0].creditType).toBe("promotional");
    expect(rows[0].granted).toBe(3);
    expect(rows[0].remaining).toBe(3);
    expect(Number(rows[0].expires)).toBe(0);
    expect(rows[0].sessionId).toBe(`interview-reward:${respondentId}`);
    expect(rows[0].priceId).toBe("interview_reward");

    // A reload reads GET /me, so the line is the server's number, not client state.
    await page.goto(`${baseURL}${INTERVIEW_PAGE_PATH}`);
    await expect(page.getByText(REWARD_LINE, { exact: true })).toBeVisible(STEP);

    // A repeat completion is refused before the grant; the row count stays one.
    const replay = await page.request.post(INTERVIEW_COMPLETE_PATH);
    expect(replay.status()).toBe(409);
    const replayBody = (await replay.json()) as {
      error: { details: { code: string } };
    };
    expect(replayBody.error.details.code).toBe("response_complete");
    expect(creditsRows(ids.respondent.userId)).toHaveLength(1);

    // Withdrawal deletes interview data only: the rewarded row is not clawed back.
    await withdrawFromRecorded(page);
    expect(creditsRows(ids.respondent.userId)).toHaveLength(1);
  } finally {
    // cleanupInterviewRun deletes the seeded users, not `credits`; the spec owns that row.
    runSqlite(`DELETE FROM credits WHERE user_id = ${sqlLit(ids.respondent.userId)}`);
    cleanupInterviewRun(ids);
  }
});
