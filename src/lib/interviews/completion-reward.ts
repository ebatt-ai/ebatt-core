/**
 * The interview completion reward (programme consent-v2-2026-12 C6, plan Decisions 9 and 10).
 * One promotional grant of INTERVIEW_COMPLETION_REWARD_CREDITS per interview respondent, keyed by
 * `interview-reward:<respondentId>` in credits.stripe_session_id and guarded by one
 * `INSERT … SELECT … WHERE NOT EXISTS` (the shipped manufacturer-grant shape). Best effort: the
 * grant never throws and never changes the completion's 200; the read returns null rather than
 * failing the completed page. No answer, name or address is read or logged.
 */
import type { D1Database } from "@/lib/cloudflare-types";

export const INTERVIEW_COMPLETION_REWARD_CREDITS = 3;

const REWARD_PRICE_ID = "interview_reward";
const REWARD_REFERENCE_PREFIX = "interview-reward:";

/** The idempotency reference for one respondent; the sentinel lives in stripe_session_id. */
export function interviewRewardReference(respondentId: string): string {
  return `${REWARD_REFERENCE_PREFIX}${respondentId}`;
}

export interface RewardGrantResult {
  granted: boolean;
  failed: boolean;
}

export interface RewardGrantInput {
  db: D1Database;
  userId: string;
  respondentId: string;
  requestId: string;
}

const GRANT_SQL = `INSERT INTO credits (
   user_id, credit_type, credits_granted, credits_remaining,
   expires, expiry_date, stripe_session_id, stripe_price_id
 )
 SELECT ?, 'promotional', ?, ?, FALSE, NULL, ?, ?
  WHERE NOT EXISTS (
    SELECT 1 FROM credits WHERE stripe_session_id = ?
  )`;

/** Grants once per respondent; a DB error returns failed and logs no interview data. */
export async function grantInterviewCompletionReward(
  input: RewardGrantInput,
): Promise<RewardGrantResult> {
  const reference = interviewRewardReference(input.respondentId);
  try {
    const result = await input.db.prepare(GRANT_SQL).bind(
      input.userId,
      INTERVIEW_COMPLETION_REWARD_CREDITS,
      INTERVIEW_COMPLETION_REWARD_CREDITS,
      reference,
      REWARD_PRICE_ID,
      reference,
    ).run();
    return { granted: (result.meta?.changes ?? 0) === 1, failed: false };
  } catch (error) {
    void error;
    console.error(JSON.stringify({
      event: "interview_completion_reward_failed",
      requestId: input.requestId,
    }));
    return { granted: false, failed: true };
  }
}

const READ_SQL = `SELECT credits_granted FROM credits
 WHERE stripe_session_id = ?1 LIMIT 1`;

/** The row's credits_granted, never credits_remaining; null when absent or on a read error. */
export async function readInterviewCompletionReward(
  db: D1Database,
  respondentId: string,
): Promise<number | null> {
  try {
    const row = await db.prepare(READ_SQL)
      .bind(interviewRewardReference(respondentId))
      .first<{ credits_granted: number }>();
    return row?.credits_granted ?? null;
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * EBATT-BUGFIX-2781 (C6): the completion reward, retried on a later completed visit.
 * Reads first; when the row is absent, grants once through grantInterviewCompletionReward
 * (the unchanged sentinel + WHERE NOT EXISTS) and reads again. Never writes a second INSERT and
 * never invents a second sentinel it does not already own.
 */
export async function ensureInterviewCompletionReward(
  input: RewardGrantInput,
): Promise<number | null> {
  const stored = await readInterviewCompletionReward(input.db, input.respondentId);
  if (stored !== null) return stored;
  await grantInterviewCompletionReward(input);
  return readInterviewCompletionReward(input.db, input.respondentId);
}
