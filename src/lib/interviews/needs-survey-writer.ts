/**
 * The registration-survey write (EBATT-723 Sprint 4; PRD §7.11; SPEC §2 decisions 5-8, amendment A4).
 * One db.batch: respondent, consent, response (kind needs_survey, complete at once), one answer per
 * answered question. Every guard lives inside the respondent INSERT and every later statement reads
 * the row it made, so a refused guard writes nothing at all. Survey respondent rows carry NO profile:
 * channel_role, sectors_json and sector_other are NULL (A4) — role and sectors live only in
 * interview_answers.structured_json. Nothing here logs.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "./content/consent-texts";
import { needsSurveySet } from "./content/question-bank";
import { currentGateConfirmationSql } from "./gate-queries";
import { currentGateVersions } from "./gate-rules";
import { surveyAccountIds, surveyCohortKind, surveySource } from "./needs-survey";
import type { NeedsSurveyAnswer, NeedsSurveySubmitResult } from "./needs-survey-bodies";
import type { SurveyAccount } from "./respondent-access";
import type { InterviewCohort } from "./types";

export type SurveySubmitOutcome =
  | { kind: "recorded"; result: NeedsSurveySubmitResult }
  | { kind: "not_writable" };

/** Binds: ?1 id, ?2 cohort id, ?3 source, ?4 user_id, ?5 manufacturer_user_id, ?6 email,
 *  ?7 cohort kind, ?8 checklist version, ?9 consent version. A4: the three profile columns are NULL. */
const INSERT_RESPONDENT_SQL = `INSERT INTO interview_respondents
  (id, cohort_id, source, user_id, manufacturer_user_id, email, channel_role, sectors_json, sector_other)
SELECT ?1, c.id, ?3, ?4, ?5, ?6, NULL, NULL, NULL
  FROM interview_cohorts c
 WHERE c.id = ?2 AND c.kind = ?7 AND c.status = 'open'
   AND EXISTS (${currentGateConfirmationSql("c.id", "?8", "?9")})
   AND NOT EXISTS (SELECT 1 FROM interview_respondents x
                    WHERE x.source = ?3 AND (x.user_id = ?4 OR x.manufacturer_user_id = ?5))
   AND NOT EXISTS (SELECT 1 FROM interview_invitations i
                    WHERE i.email = ?6 AND i.status IN ('sent', 'withdrawn'))
RETURNING id`;

const INSERT_CONSENT_SQL = `INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
SELECT ?1, id, ?2, '["form"]', 'self' FROM interview_respondents WHERE id = ?3
RETURNING id`;

const INSERT_RESPONSE_SQL = `INSERT INTO interview_responses
  (id, respondent_id, kind, guide_id, bank_version, mode, status, completion_basis, completed_at)
SELECT ?1, id, 'needs_survey', 'NS', ?2, 'form', 'complete', 'respondent_submitted', datetime('now')
  FROM interview_respondents WHERE id = ?3
RETURNING id`;

const INSERT_ANSWER_SQL = `INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, structured_json, source)
SELECT ?1, id, ?2, ?3, 'answered', ?4, ?5, 'form' FROM interview_responses WHERE id = ?6
RETURNING question_id`;

/** answer_text holds only typed words; a choice lives in structured_json (SPEC §2 decision 6). */
export function answerColumns(answer: NeedsSurveyAnswer): { text: string | null; structured: string | null } {
  if (answer.questionId === "NS.01") {
    return { text: answer.other ?? null, structured: JSON.stringify({ role: answer.role }) };
  }
  if (answer.questionId === "NS.02") {
    return { text: answer.other ?? null, structured: JSON.stringify({ sectors: [...new Set(answer.sectors)] }) };
  }
  return { text: answer.text, structured: null };
}

const rowsOf = (step: { results?: Record<string, unknown>[] } | undefined): Record<string, unknown>[] =>
  step?.results ?? [];

export async function submitSurvey(
  db: D1Database, account: SurveyAccount, cohort: InterviewCohort, answers: readonly NeedsSurveyAnswer[],
): Promise<SurveySubmitOutcome> {
  const set = needsSurveySet();
  if (set === null) throw new Error("needs-survey set NS@1 is not defined");
  const revs = new Map(set.questions.map((question) => [question.id, question.rev]));
  const [userId, vendorId] = surveyAccountIds(account);
  const versions = currentGateVersions(cohort.guideId);
  const respondentId = `irsp_${crypto.randomUUID()}`;
  const responseId = `ires_${crypto.randomUUID()}`;
  // A fresh prepare().bind() per statement: a prepared statement's bind mutates its receiver.
  const out = await db.batch<Record<string, unknown>[]>([
    db.prepare(INSERT_RESPONDENT_SQL).bind(respondentId, cohort.id, surveySource(account), userId, vendorId,
      account.email, surveyCohortKind(account), versions.checklistVersion, versions.consentTextVersion),
    db.prepare(INSERT_CONSENT_SQL).bind(`icons_${crypto.randomUUID()}`, INTERVIEW_ACTIVE_CONSENT_VERSION, respondentId),
    db.prepare(INSERT_RESPONSE_SQL).bind(responseId, set.version, respondentId),
    ...answers.map((answer) => {
      const rev = revs.get(answer.questionId);
      if (rev === undefined) throw new Error(`unknown needs-survey question ${answer.questionId}`);
      const { text, structured } = answerColumns(answer);
      return db.prepare(INSERT_ANSWER_SQL).bind(`ians_${crypto.randomUUID()}`, answer.questionId, rev, text, structured, responseId);
    }),
  ]);
  const parents = [out[0], out[1], out[2]].map((step) => rowsOf(step).length);
  if (parents.some((count) => count !== 1)) return { kind: "not_writable" };
  const recorded = out.slice(3).flatMap((step) => rowsOf(step).map((row) => String(row.question_id)));
  return { kind: "recorded", result: { setVersion: set.version, recordedQuestionIds: recorded } };
}
