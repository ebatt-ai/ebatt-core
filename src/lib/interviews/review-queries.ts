/**
 * Operator reads of interview responses (EBATT-721 Sprint 1, PRD §7.9). The list and the single
 * read share one SELECT, so the detail, review and verdict routes see a response as the list shows
 * it. Only an active respondent's rows are read: withdrawal deletes the rest (IC_S7), and the filter
 * keeps a row out while a withdrawal is in flight. Columns are aliased to the record's names.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  InterviewAnswerSource, InterviewChannelRole, InterviewCompletionBasis, InterviewGuideId,
  InterviewRespondentSource, InterviewResponseKind, InterviewResponseStatus,
} from "./vocab";

/** The newest rows the list returns; the console narrows by filter, not by offset (IC_S12). */
export const REVIEW_LIST_LIMIT = 200;

export interface ResponseListFilter {
  cohortId?: string;
  guideId?: InterviewGuideId;
  status?: InterviewResponseStatus;
}

/** One response as the operator list shows it: no answer text, no address. */
export interface ReviewResponseSummary {
  id: string;
  respondentId: string;
  cohortId: string;
  kind: InterviewResponseKind;
  guideId: InterviewGuideId;
  bankVersion: string;
  mode: InterviewAnswerSource;
  status: InterviewResponseStatus;
  completionBasis: InterviewCompletionBasis | null;
  startedAt: string;
  completedAt: string | null;
  respondentSource: InterviewRespondentSource;
  organisationName: string | null;
  channelRole: InterviewChannelRole | null;
  answerCount: number;
  callRecorded: boolean;
  verdictCount: number;
}

/** A6: the list page; `truncated` is true when more than REVIEW_LIST_LIMIT rows matched. */
export interface ReviewResponsePage {
  responses: ReviewResponseSummary[];
  truncated: boolean;
}

type SummaryRow = Omit<ReviewResponseSummary, "callRecorded"> & { callRecorded: number };

const SUMMARY_SELECT = `SELECT r.id, r.respondent_id AS respondentId, p.cohort_id AS cohortId, r.kind,
       r.guide_id AS guideId, r.bank_version AS bankVersion, r.mode, r.status,
       r.completion_basis AS completionBasis, r.started_at AS startedAt,
       r.completed_at AS completedAt, p.source AS respondentSource,
       COALESCE(p.organisation_name, i.organisation_name) AS organisationName,
       p.channel_role AS channelRole,
       (SELECT COUNT(*) FROM interview_answers a WHERE a.response_id = r.id) AS answerCount,
       EXISTS (SELECT 1 FROM interview_reviews w
                WHERE w.response_id = r.id AND w.call_held_at IS NOT NULL) AS callRecorded,
       (SELECT COUNT(*) FROM interview_verdicts v WHERE v.response_id = r.id) AS verdictCount
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
  LEFT JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE p.status = 'active'`;

const LIST_SQL = `${SUMMARY_SELECT}
   AND (?1 IS NULL OR p.cohort_id = ?1)
   AND (?2 IS NULL OR r.guide_id = ?2)
   AND (?3 IS NULL OR r.status = ?3)
 ORDER BY r.started_at DESC, r.rowid DESC
 LIMIT ?4`;

const ONE_SQL = `${SUMMARY_SELECT} AND r.id = ?1`;

/** SQLite returns COUNT and EXISTS as integers; Number() also covers a driver's bigint. */
function toSummary(row: SummaryRow): ReviewResponseSummary {
  return {
    ...row,
    answerCount: Number(row.answerCount),
    verdictCount: Number(row.verdictCount),
    callRecorded: Number(row.callRecorded) === 1,
  };
}

/** Newest first, at most REVIEW_LIST_LIMIT; every filter optional (A6: the page carries `truncated`). */
export async function listReviewResponses(
  db: D1Database, filter: ResponseListFilter,
): Promise<ReviewResponsePage> {
  const { results } = await db
    .prepare(LIST_SQL)
    .bind(filter.cohortId ?? null, filter.guideId ?? null, filter.status ?? null, REVIEW_LIST_LIMIT + 1)
    .all<SummaryRow>();
  const rows = (results ?? []).map(toSummary);
  return { responses: rows.slice(0, REVIEW_LIST_LIMIT), truncated: rows.length > REVIEW_LIST_LIMIT };
}

/** One response of an active respondent, or null. */
export async function getReviewResponse(
  db: D1Database, id: string,
): Promise<ReviewResponseSummary | null> {
  const row = await db.prepare(ONE_SQL).bind(id).first<SummaryRow>();
  return row ? toSummary(row) : null;
}
