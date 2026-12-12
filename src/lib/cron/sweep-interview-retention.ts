/**
 * EBATT-846 Sprint 2 (SPEC §4.3): the bounded 36-calendar-month interview retention sweep.
 *
 * A cohort's interview data is kept until 36 calendar months after the cohort closes. For each
 * cohort whose `closed_at` is at or before `datetime(now, '-36 months')`, every active respondent
 * is withdrawn through the EBATT-720 path (`withdrawRespondent`: answers, messages, reviews,
 * verdicts, artefact rows, responses and consents deleted in one batch, respondent tombstoned)
 * and its invitation contact is erased. An already-withdrawn respondent is re-selected only while
 * its invitation still holds contact, so a partial run resumes without a second tombstone.
 *
 * The `LEFT JOIN` on the invitation is deliberate: a registration respondent has no invitation
 * and must still be selected. The result holds counts and the cutoff string only — no address,
 * name, answer or R2 key. The run is bounded (`INTERVIEW_RETENTION_BATCH` respondents) and
 * idempotent (a processed respondent is `withdrawn` with a NULL contact; a failed one stays
 * eligible). A per-respondent failure increments `failed` and never aborts the run.
 */
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import {
  eraseInvitationContact, withdrawRespondent, type WithdrawTarget,
} from "@/lib/interviews/withdrawal";

export const INTERVIEW_RETENTION_MONTHS = 36;
export const INTERVIEW_RETENTION_BATCH = 50;

export interface RetentionSweepResult {
  cutoff: string;
  scanned: number;
  withdrawn: number;
  contactsErased: number;
  failed: number;
}

interface ExpiredRespondentRow {
  id: string;
  status: string;
  invitationId: string | null;
}

const CUTOFF_SQL = `SELECT datetime(?1, ?2) AS cutoff`;
const LIST_EXPIRED_SQL = `SELECT r.id AS id, r.status AS status, r.invitation_id AS invitationId
  FROM interview_respondents r
  JOIN interview_cohorts c ON c.id = r.cohort_id
  LEFT JOIN interview_invitations i ON i.id = r.invitation_id
 WHERE c.status = 'closed'
   AND c.closed_at IS NOT NULL
   AND c.closed_at <= datetime(?1, ?2)
   AND (r.status = 'active'
        OR (i.email IS NOT NULL AND i.status IN ('withdrawn', 'revoked')))
 ORDER BY c.closed_at, r.id
 LIMIT ?3`;

export async function sweepInterviewRetention(
  db: D1Database, bucket: R2Bucket | null,
  options: { nowIso?: string; limit?: number } = {},
): Promise<RetentionSweepResult> {
  const nowIso = options.nowIso ?? new Date().toISOString();
  const limit = options.limit ?? INTERVIEW_RETENTION_BATCH;
  const modifier = `-${INTERVIEW_RETENTION_MONTHS} months`;
  const cutoffRow = await db.prepare(CUTOFF_SQL).bind(nowIso, modifier)
    .first<{ cutoff: string }>();
  const { results } = await db.prepare(LIST_EXPIRED_SQL).bind(nowIso, modifier, limit)
    .all<ExpiredRespondentRow>();
  const rows = results ?? [];
  let withdrawn = 0;
  let contactsErased = 0;
  let failed = 0;
  for (const row of rows) {
    try {
      if (row.status === "active") {
        const target: WithdrawTarget = {
          id: row.id, invitationId: row.invitationId, status: "active",
        };
        if ((await withdrawRespondent(db, target, bucket)).kind === "withdrawn") withdrawn += 1;
      }
      if (row.invitationId !== null && await eraseInvitationContact(db, row.invitationId)) {
        contactsErased += 1;
      }
    } catch (error) {
      failed += 1;
      void error;
    }
  }
  return {
    cutoff: cutoffRow?.cutoff ?? "", scanned: rows.length, withdrawn, contactsErased, failed,
  };
}
