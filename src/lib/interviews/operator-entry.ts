/**
 * The operator live-entry write (EBATT-726 Sprint 1; PRD §7.9; decisions S-1, OD-40 (c); SPEC §4.1,
 * §5 Sprint 1). One `db.batch` writes a typed-up interview as respondent, consent, complete response
 * and one answer per question, or writes nothing: the cohort guard is inside the first write
 * (Decision 1) and every later statement selects the row it made, so a refused guard leaves no child
 * row. A zero-row respondent INSERT is explained by one read-only classifier, never by guessing.
 * Amendment A4's contact guards (Sprint 5, PROVISIONAL A12.7) refuse an entry whose email belongs to
 * a withdrawn invitation (`contact_withdrawn`) or an active respondent (`respondent_exists`); neither
 * outcome carries the address or the conflicting row. The consent row records the live-entry variant
 * `consent@2-live` (the body may cite the active version or the live one) and claims no in-product
 * mode (`modes_json '[]'`, Decision 3). Nothing here logs: answer text is the respondent's own words
 * (Decision 9).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { getCohort } from "./cohort-queries";
import type { InterviewBankGuideId } from "./content/bank-entry";
import {
  INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
} from "./content/consent-texts";
import { bankSet, type InterviewBankSet } from "./content/question-bank";
import type { InterviewLiveMeta } from "./response-types";
import type {
  InterviewAnswerDisposition, InterviewChannelRole, InterviewConsentMethod,
  InterviewNoticeGivenMethod, InterviewRespondentSource, InterviewResponseStatus, InterviewSector,
} from "./vocab";

/** Who the operator interviewed; identity fields are optional (Decision 5 governs their export). */
export interface OperatorEntryRespondent {
  channelRole: InterviewChannelRole;
  sectors: InterviewSector[];
  sectorOther?: string;
  personName?: string;
  organisationName?: string;
  email?: string;
  roleTitle?: string;
  country?: string;
}

export interface OperatorEntryAnswer {
  questionId: string;
  disposition: InterviewAnswerDisposition;
  answerText?: string;
}

/** How and when the operator gave the live consent notice (SPEC §4.2, C5). */
export interface OperatorNoticeGiven {
  method: InterviewNoticeGivenMethod;
  date: string; // YYYY-MM-DD
}

/** The parsed POST body; `operatorEntrySchema` produces exactly this shape and requires noticeGiven. */
export interface OperatorEntryInput {
  cohortId: string;
  guideId: InterviewBankGuideId;
  consentTextVersion: string;
  consentAttested: true;
  noticeGiven: OperatorNoticeGiven;
  respondent: OperatorEntryRespondent;
  interview: InterviewLiveMeta;
  answers: OperatorEntryAnswer[];
}

export type OperatorEntryProblemCode =
  | "duplicate_question" | "question_not_in_set" | "answer_text_required"
  | "answer_text_unexpected" | "core_question_missing";

export interface OperatorEntryProblem { code: OperatorEntryProblemCode; questionIds: string[] }

/** Every field is read back from the batch's RETURNING rows, never echoed from the input. */
export interface OperatorEntryResult {
  respondentId: string;
  responseId: string;
  cohortId: string;
  guideId: InterviewBankGuideId;
  bankVersion: string;
  source: InterviewRespondentSource;
  consentMethod: InterviewConsentMethod;
  status: InterviewResponseStatus;
  answerCount: number;
}

export type OperatorEntryOutcome =
  | { kind: "recorded"; result: OperatorEntryResult }
  | { kind: "invalid_answers"; problem: OperatorEntryProblem }
  | { kind: "consent_text_changed" }
  | { kind: "cohort_not_found" }
  | { kind: "cohort_not_invited" }
  | { kind: "cohort_closed" }
  | { kind: "contact_withdrawn" }
  | { kind: "respondent_exists" };

/** ?1 id, ?2 cohort id, ?3 email, ?4 person, ?5 organisation, ?6 role title, ?7 channel role,
 *  ?8 country, ?9 sectors JSON, ?10 sector other. Decision 1's cohort guard and A4's contact guards
 *  live in this write. */
const INSERT_RESPONDENT_SQL = `INSERT INTO interview_respondents
  (id, cohort_id, source, email, person_name, organisation_name, role_title, channel_role,
   country, sectors_json, sector_other)
SELECT ?1, c.id, 'operator_entry', ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
  FROM interview_cohorts c
 WHERE c.id = ?2 AND c.kind = 'invited' AND c.status = 'open'
   AND (?3 IS NULL OR NOT EXISTS (SELECT 1 FROM interview_invitations x
                                    WHERE x.email = ?3 AND x.status = 'withdrawn'))
   AND (?3 IS NULL OR NOT EXISTS (SELECT 1 FROM interview_respondents y
                                    WHERE y.email = ?3 AND y.status = 'active'))
RETURNING id, source, cohort_id AS cohortId`;

/** Decision 3: no in-product mode is claimed, so modes_json is '[]'.
 *  ?1 id, ?2 version, ?3 operator, ?4 the operator's notice method, ?5 its date, ?6 respondent. */
const INSERT_CONSENT_SQL = `INSERT INTO interview_consents
  (id, respondent_id, consent_text_version, modes_json, method, recorded_by,
   notice_given_method, notice_given_at)
SELECT ?1, id, ?2, '[]', 'operator_attested', ?3, ?4, ?5
  FROM interview_respondents WHERE id = ?6
RETURNING method`;

/** ?1 id, ?2 guide, ?3 bank version, ?4 operator, ?5 live meta JSON, ?6 respondent. */
const INSERT_RESPONSE_SQL = `INSERT INTO interview_responses
  (id, respondent_id, kind, guide_id, bank_version, mode, status, completion_basis,
   entered_by, live_meta_json, completed_at)
SELECT ?1, id, 'interview', ?2, ?3, 'operator_entry', 'complete', 'operator_entry', ?4, ?5,
       datetime('now')
  FROM interview_respondents WHERE id = ?6
RETURNING id, status, guide_id AS guideId, bank_version AS bankVersion`;

/** ?1 id, ?2 question id, ?3 rev, ?4 disposition, ?5 answer text (NULL unless answered), ?6 response. */
const INSERT_ANSWER_SQL = `INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source)
SELECT ?1, id, ?2, ?3, ?4, ?5, 'operator_entry' FROM interview_responses WHERE id = ?6
RETURNING question_id`;

/** ?1 cohort id, ?2 the contact email (NULL when the entry carries none). */
const CLASSIFY_SQL = `SELECT
  (SELECT COUNT(*) FROM interview_cohorts WHERE id = ?1) AS cohortExists,
  (SELECT COUNT(*) FROM interview_cohorts WHERE id = ?1 AND kind = 'invited') AS cohortInvited,
  (SELECT COUNT(*) FROM interview_cohorts WHERE id = ?1 AND status = 'open') AS cohortOpen,
  (SELECT COUNT(*) FROM interview_invitations WHERE email = ?2 AND status = 'withdrawn') AS withdrawnContact,
  (SELECT COUNT(*) FROM interview_respondents WHERE email = ?2 AND status = 'active') AS activeContact`;

/** The one row CLASSIFY_SQL returns; each count is a COUNT(*), never a boolean. */
interface ClassifierRow {
  cohortExists: number; cohortInvited: number; cohortOpen: number;
  withdrawnContact: number; activeContact: number;
}

/** Pure: the first problem in the order duplicate → outside set → text rules → missing core. */
export function operatorEntryProblem(
  set: InterviewBankSet, answers: readonly OperatorEntryAnswer[],
): OperatorEntryProblem | null {
  const ids = answers.map((answer) => answer.questionId);
  const inSet = new Set(set.questions.map((question) => question.id));
  const checks: [OperatorEntryProblemCode, string[]][] = [
    ["duplicate_question", ids.filter((id, index) => ids.indexOf(id) !== index)],
    ["question_not_in_set", ids.filter((id) => !inSet.has(id))],
    ["answer_text_required", answers
      .filter((answer) => answer.disposition === "answered" && (answer.answerText ?? "").trim() === "")
      .map((answer) => answer.questionId)],
    // `!== undefined`, so an empty string is unexpected text too: only a blank answered text is
    // whitespace, and a declined or not-applicable answer carries no text at all.
    ["answer_text_unexpected", answers
      .filter((answer) => answer.disposition !== "answered" && answer.answerText !== undefined)
      .map((answer) => answer.questionId)],
    ["core_question_missing", set.questions
      .filter((question) => question.core && !ids.includes(question.id))
      .map((question) => question.id)],
  ];
  const hit = checks.find(([, questionIds]) => questionIds.length > 0);
  return hit === undefined ? null : { code: hit[0], questionIds: [...new Set(hit[1])] };
}

/** Rows one batch step returned; the helper needs-survey-writer.ts:63 uses. */
const rowsOf = (step: { results?: Record<string, unknown>[] } | undefined): Record<string, unknown>[] =>
  step?.results ?? [];

/** A string column of a RETURNING row; a missing one throws rather than becoming `undefined`. */
function field(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value !== "string") throw new Error(`operator entry result row has no ${key}`);
  return value;
}

/** The address A4's guards compare: lower-cased like every stored interview email, or null. */
const contactEmail = (input: OperatorEntryInput): string | null =>
  input.respondent.email?.trim().toLowerCase() ?? null;

/**
 * Why the respondent INSERT wrote nothing. Read-only, run only after a zero-row write, and pinned
 * to one order so a fixture has one answer: not found → not invited → closed → withdrawn contact →
 * active contact. An unexplained zero row throws: the route answers 500 rather than a false reason.
 */
async function classifyRefusal(
  db: D1Database, input: OperatorEntryInput,
): Promise<OperatorEntryOutcome> {
  const row = await db.prepare(CLASSIFY_SQL)
    .bind(input.cohortId, contactEmail(input)).first<ClassifierRow>();
  if (row === null) throw new Error("operator entry resolved no refusal reason");
  if (Number(row.cohortExists) === 0) return { kind: "cohort_not_found" };
  if (Number(row.cohortInvited) === 0) return { kind: "cohort_not_invited" };
  if (Number(row.cohortOpen) === 0) return { kind: "cohort_closed" };
  if (Number(row.withdrawnContact) > 0) return { kind: "contact_withdrawn" };
  if (Number(row.activeContact) > 0) return { kind: "respondent_exists" };
  throw new Error("operator entry wrote no row and the reason could not be classified");
}

/** One batch: respondent, consent, response, one answer per input answer, in that order. */
async function runEntryBatch(
  db: D1Database, input: OperatorEntryInput, set: InterviewBankSet, operatorUserId: string,
): Promise<OperatorEntryOutcome> {
  const revs = new Map(set.questions.map((question) => [question.id, question.rev]));
  const { respondent } = input;
  const respondentId = `irsp_${crypto.randomUUID()}`;
  const responseId = `ires_${crypto.randomUUID()}`;
  // A fresh prepare().bind() per statement: a prepared statement's bind mutates its receiver.
  const out = await db.batch<Record<string, unknown>[]>([
    db.prepare(INSERT_RESPONDENT_SQL).bind(respondentId, input.cohortId, contactEmail(input),
      respondent.personName ?? null, respondent.organisationName ?? null, respondent.roleTitle ?? null,
      respondent.channelRole, respondent.country ?? null,
      JSON.stringify([...new Set(respondent.sectors)]), respondent.sectorOther ?? null),
    db.prepare(INSERT_CONSENT_SQL).bind(`icons_${crypto.randomUUID()}`,
      INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, operatorUserId,
      input.noticeGiven.method, input.noticeGiven.date, respondentId),
    db.prepare(INSERT_RESPONSE_SQL).bind(responseId, input.guideId, set.version, operatorUserId,
      JSON.stringify(input.interview), respondentId),
    ...input.answers.map((answer) => db.prepare(INSERT_ANSWER_SQL).bind(
      `ians_${crypto.randomUUID()}`, answer.questionId, revs.get(answer.questionId),
      answer.disposition, answer.disposition === "answered" ? answer.answerText ?? null : null,
      responseId)),
  ]);
  const parents = [0, 1, 2].map((index) => rowsOf(out[index]));
  if (parents.some((rows) => rows.length !== 1)) return classifyRefusal(db, input);
  const [respondentRow, consentRow, responseRow] = parents.map((rows) => rows[0]);
  const recorded = out.slice(3).flatMap(rowsOf).map((row) => field(row, "question_id"));
  if (recorded.length !== input.answers.length) {
    throw new Error("operator entry wrote a partial response");
  }
  return {
    kind: "recorded",
    result: {
      respondentId: field(respondentRow, "id"),
      responseId: field(responseRow, "id"),
      cohortId: field(respondentRow, "cohortId"),
      guideId: field(responseRow, "guideId") as InterviewBankGuideId,
      bankVersion: field(responseRow, "bankVersion"),
      source: field(respondentRow, "source") as InterviewRespondentSource,
      consentMethod: field(consentRow, "method") as InterviewConsentMethod,
      status: field(responseRow, "status") as InterviewResponseStatus,
      answerCount: recorded.length,
    },
  };
}

/**
 * Validate the body, read the cohort, then one guarded batch. The order is load-bearing: a stale
 * consent version is refused before any read and the answer rules before the cohort read, so an
 * entry that is both malformed and aimed at a closed cohort reports the malformed body.
 */
export async function recordOperatorEntry(
  db: D1Database, input: OperatorEntryInput, operatorUserId: string,
): Promise<OperatorEntryOutcome> {
  if (input.consentTextVersion !== INTERVIEW_ACTIVE_CONSENT_VERSION
    && input.consentTextVersion !== INTERVIEW_LIVE_ENTRY_CONSENT_VERSION) {
    return { kind: "consent_text_changed" };
  }
  const set = bankSet(input.guideId);
  if (set === null) throw new Error(`no current bank set for ${input.guideId}`);
  const problem = operatorEntryProblem(set, input.answers);
  if (problem !== null) return { kind: "invalid_answers", problem };
  const cohort = await getCohort(db, input.cohortId);
  if (cohort === null) return { kind: "cohort_not_found" };
  if (cohort.kind !== "invited") return { kind: "cohort_not_invited" };
  if (cohort.status !== "open") return { kind: "cohort_closed" };
  return runEntryBatch(db, input, set, operatorUserId);
}
