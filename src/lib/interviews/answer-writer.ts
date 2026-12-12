/**
 * The form-answer writer (EBATT-713 Sprint 3, SPEC §4.6, PRD §7.5). One row per
 * (response, question); a later write replaces the earlier one in place and clears any AI summary.
 * Nothing here logs — an answer text is the respondent's own words (amendment A3).
 *
 * Amendment A4 lives in `UPSERT_ANSWER_SQL`: the response must be `in_progress`, its respondent
 * `active`, its invitation still `sent`, and the respondent must hold a live consent at the active
 * consent-text version. The guard is a set of joins rather than another bind because
 * `recordFormAnswer` has no invitation id to bind: it reaches the invitation through the response's
 * respondent. Consequence: a respondent with a NULL `invitation_id` cannot be written from this
 * path. Every caller in this spec resolved a `sent` invitation, so that is not reachable here; a
 * later non-invitation write path (IC_S14 `ai`, IC_S16 vendor registration) must relax the joins
 * deliberately rather than inherit them.
 *
 * Amendment A6 lives in the count: `UPSERT_ANSWER_SQL` ends `RETURNING id` and `recordFormAnswer`
 * counts the returned rows, never `meta.changes` (a D1 batch's per-statement change count is not
 * the contract this spec pins; `interview_answers` carries no trigger).
 *
 * Amendment A8 (provisional, pending the owner ruling): a question can sit in more than one pinned
 * set — `CC.01` is in every guide's set — so the input may name a `guideId`. Without one, a write of
 * such a question returns `guide_required` and writes nothing. This replaces SPEC §4.6's fan-out
 * into every response and §5 case 10. Sprint 5's PUT maps `guide_required` to 400.
 *
 * Ordering: the caller validates first (`formAnswerProblem`) and refuses before this writer runs —
 * §4.8's validate → state → write order. `recordFormAnswer` trusts its input and does not re-run
 * either the field rules or a consent-version check; the guard is in the SQL.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "./content/consent-texts";
import type { InterviewBankGuideId } from "./content/bank-entry";
import type { PinnedSet } from "./progress";
import type { InterviewAnswer } from "./response-types";
import type { InterviewAnswerDisposition, InterviewAnswerSource } from "./vocab";

export const ANSWER_TEXT_MAX_CHARS = 10_000;
export const STRUCTURED_MAX_CHARS = 4_000;

export interface FormAnswerInput {
  questionId: string;
  disposition: InterviewAnswerDisposition;
  answerText?: string;
  structured?: Record<string, unknown>;
  /** A8: the guide whose pinned set this write targets; needed when the id sits in two sets. */
  guideId?: InterviewBankGuideId;
}

export type FormAnswerOutcome =
  | { kind: "recorded"; responseIds: string[] }
  | { kind: "question_not_in_set" }
  /** A8: the id sits in more than one pinned set and no `guideId` was given. */
  | { kind: "guide_required" }
  /** Every guarded upsert changed 0 rows (completed response, or the consent lapsed meanwhile). */
  | { kind: "not_writable" };

/** An `interview_answers` row as these statements return it. */
interface AnswerRow {
  id: string;
  response_id: string;
  question_id: string;
  question_rev: number;
  disposition: string;
  answer_text: string | null;
  structured_json: string | null;
  source: string;
  source_message_seqs_json: string | null;
  ai_summary: string | null;
  ai_summary_model: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * The guarded upsert (A4 + A6 + A8). Binds: ?1 the new answer id, ?2 question id, ?3 question_rev,
 * ?4 disposition, ?5 answer_text (NULL unless `answered`), ?6 structured_json (NULL when absent),
 * ?7 response id, ?8 the active consent-text version. Every refusal writes 0 rows — the INSERT's
 * guard also prevents the `DO UPDATE` from firing, because no row reaches the conflict.
 */
export const UPSERT_ANSWER_SQL = `INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, structured_json, source)
SELECT ?1, r.id, ?2, ?3, ?4, ?5, ?6, 'form'
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
  JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE r.id = ?7 AND r.status = 'in_progress'
   AND p.status = 'active' AND i.status = 'sent'
   AND EXISTS (SELECT 1 FROM interview_consents c
                WHERE c.respondent_id = r.respondent_id
                  AND c.superseded_at IS NULL AND c.consent_text_version = ?8)
ON CONFLICT(response_id, question_id) DO UPDATE SET
  question_rev = excluded.question_rev, disposition = excluded.disposition,
  answer_text = excluded.answer_text, structured_json = excluded.structured_json,
  source = 'form', source_message_seqs_json = NULL, ai_summary = NULL, ai_summary_model = NULL,
  updated_at = datetime('now')
RETURNING id`;

/** `responseIds` become ?1…?n; the caller never passes an empty list (never emit `IN ()`). */
function listAnswersSql(count: number): string {
  const placeholders = Array.from({ length: count }, (_, index) => `?${index + 1}`).join(", ");
  return `SELECT id, response_id, question_id, question_rev, disposition, answer_text, structured_json,
       source, source_message_seqs_json, ai_summary, ai_summary_model, created_at, updated_at
  FROM interview_answers
 WHERE response_id IN (${placeholders})
 ORDER BY created_at, rowid`;
}

/** A `structured_json` that is not a plain object reads as "none", never a 500. */
function parseStructured(json: string | null): Record<string, unknown> | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** A `source_message_seqs_json` that is not an array of numbers reads as null (the `parseLiveMeta` stance). */
function parseSeqs(json: string | null): number[] | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) && value.every((item) => typeof item === "number")
      ? (value as number[])
      : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** Row → record, the `toResponse` shape (response-queries.ts:97-113): vocab columns cast. */
function toAnswer(row: AnswerRow): InterviewAnswer {
  return {
    id: row.id,
    responseId: row.response_id,
    questionId: row.question_id,
    questionRev: row.question_rev,
    disposition: row.disposition as InterviewAnswerDisposition,
    answerText: row.answer_text,
    structured: parseStructured(row.structured_json),
    source: row.source as InterviewAnswerSource,
    sourceMessageSeqs: parseSeqs(row.source_message_seqs_json),
    aiSummary: row.ai_summary,
    aiSummaryModel: row.ai_summary_model,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * null, or the refusal code: `answer_text_required` | `answer_not_allowed` | `structured_too_large`
 * (SPEC §5 case 12's order). Pure; the caller runs this before `recordFormAnswer` (§4.8).
 */
export function formAnswerProblem(input: FormAnswerInput): string | null {
  if (input.disposition === "answered") {
    if ((input.answerText ?? "").trim() === "") return "answer_text_required";
  } else if (input.answerText !== undefined || input.structured !== undefined) {
    return "answer_not_allowed";
  }
  if (input.structured !== undefined && JSON.stringify(input.structured).length > STRUCTURED_MAX_CHARS) {
    return "structured_too_large";
  }
  return null;
}

/** Every answer row of these responses, oldest first (`created_at, rowid`); `[]` for no ids. */
export async function listAnswers(
  db: D1Database,
  responseIds: readonly string[],
): Promise<InterviewAnswer[]> {
  if (responseIds.length === 0) return [];
  const { results } = await db
    .prepare(listAnswersSql(responseIds.length))
    .bind(...responseIds)
    .all<AnswerRow>();
  return (results ?? []).map(toAnswer);
}

/**
 * One guarded upsert per pinned set holding the question (A8 selects the guide when two hold it),
 * all in one `db.batch`. `question_not_in_set` and `guide_required` are decided before any
 * statement is built, so neither executes SQL.
 */
export async function recordFormAnswer(
  db: D1Database,
  pinned: readonly PinnedSet[],
  input: FormAnswerInput,
): Promise<FormAnswerOutcome> {
  const containing = pinned.filter((entry) =>
    entry.set.questions.some((question) => question.id === input.questionId),
  );
  const scoped = input.guideId === undefined
    ? containing
    : containing.filter((entry) => entry.set.guideId === input.guideId);
  if (scoped.length === 0) return { kind: "question_not_in_set" };
  if (input.guideId === undefined && scoped.length > 1) return { kind: "guide_required" };

  const text = input.disposition === "answered" ? input.answerText?.trim() ?? null : null;
  const structured = input.structured === undefined ? null : JSON.stringify(input.structured);
  const targets = scoped.flatMap((entry) => {
    const question = entry.set.questions.find((candidate) => candidate.id === input.questionId);
    return question ? [{ responseId: entry.responseId, rev: question.rev }] : [];
  });

  // A fresh prepare().bind() per target: a prepared statement's bind mutates its receiver.
  const results = await db.batch<{ id: string }[]>(
    targets.map((target) =>
      db.prepare(UPSERT_ANSWER_SQL).bind(
        `ians_${crypto.randomUUID()}`,
        input.questionId,
        target.rev,
        input.disposition,
        text,
        structured,
        target.responseId,
        INTERVIEW_ACTIVE_CONSENT_VERSION,
      ),
    ),
  );
  const written = targets.filter(
    (_target, index) => (results[index]?.results ?? []).length === 1,
  );
  if (written.length === 0) return { kind: "not_writable" };
  return { kind: "recorded", responseIds: written.map((target) => target.responseId) };
}
