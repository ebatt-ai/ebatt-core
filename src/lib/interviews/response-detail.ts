/**
 * One response as the operator reads it (EBATT-721 Sprint 2, PRD §7.9): the summary, who answered
 * (with the contact the confirming call needs), their current consent with its notice details
 * (EBATT-852, null when none), the pinned set in operator view (tags and goals),
 * the answers, transcript and artefact rows if any, the review and the verdicts. The transcript is an
 * InterviewMessageFlow (migration 0113): each row carries the question it belongs to and the kind the
 * code or reader assigned it; both are null for a row written before 0113. A model summary
 * stays in aiSummary, apart from answerText (PRD §6 Claim ↔ Effect); r2Key never leaves the server.
 * REVIEW_COLUMNS, VERDICT_COLUMNS and toReview are shared with review-writer.ts and verdict-queries.ts.
 * Only stored artefacts are served (A5): a delete_pending row's object is being deleted (PRD §7.10).
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewMessageFlow } from "./ai/transcript-store";
import { listAnswers } from "./answer-writer";
import { getCurrentConsent } from "./consent-queries";
import { bankSet } from "./content/question-bank";
import { operatorBankView, type OperatorBankView } from "./content/question-tags";
import { getReviewResponse, type ReviewResponseSummary } from "./review-queries";
import type {
  InterviewAnswer, InterviewArtefact, InterviewConsent, InterviewRespondent,
  InterviewReview, InterviewVerdict,
} from "./response-types";
import type { InterviewSector } from "./vocab";

export type ReviewRespondentIdentity = Pick<InterviewRespondent,
  "id" | "cohortId" | "source" | "email" | "personName" | "organisationName" | "roleTitle"
  | "channelRole" | "country" | "sectors" | "sectorOther">;
export type ReviewArtefactSummary = Omit<InterviewArtefact, "r2Key">;

export interface ResponseDetail {
  response: ReviewResponseSummary;
  respondent: ReviewRespondentIdentity;
  consent: InterviewConsent | null;
  bank: OperatorBankView | null;
  answers: InterviewAnswer[];
  transcript: InterviewMessageFlow[];
  artefacts: ReviewArtefactSummary[];
  review: InterviewReview | null;
  verdicts: InterviewVerdict[];
}

export const REVIEW_COLUMNS = `id, response_id AS responseId, call_held_at AS callHeldAt,
  call_held_by AS callHeldBy, call_medium AS callMedium, call_notes AS callNotes,
  closing_payment_form AS closingPaymentForm, closing_no_number AS closingNoNumber,
  surprised_text AS surprisedText, model_change_occurred AS modelChangeOccurred,
  model_change_note AS modelChangeNote, recorded_by AS recordedBy, created_at AS createdAt,
  updated_at AS updatedAt`;

export const VERDICT_COLUMNS = `id, response_id AS responseId, hypothesis_id AS hypothesisId, verdict,
  evidence_text AS evidenceText, evidence_answer_id AS evidenceAnswerId,
  evidence_artefact_id AS evidenceArtefactId, recorded_by AS recordedBy, recorded_at AS recordedAt`;

/** model_change_occurred is 0 | 1 | NULL (migration 0100:149). */
export type ReviewRow = Omit<InterviewReview, "modelChangeOccurred"> & { modelChangeOccurred: number | null };

export function toReview(row: ReviewRow): InterviewReview {
  const flag = row.modelChangeOccurred;
  return { ...row, modelChangeOccurred: flag === null ? null : Number(flag) === 1 };
}

const RESPONDENT_SQL = `SELECT id, cohort_id AS cohortId, source, email, person_name AS personName,
       organisation_name AS organisationName, role_title AS roleTitle, channel_role AS channelRole,
       country, sectors_json AS sectorsJson, sector_other AS sectorOther
  FROM interview_respondents WHERE id = ?1 AND status = 'active'`;
const MESSAGES_SQL = `SELECT id, response_id AS responseId, seq, role, content, model_id AS modelId,
       tool_calls_json AS toolCallsJson, created_at AS createdAt,
       question_id AS questionId, kind
  FROM interview_messages WHERE response_id = ?1 ORDER BY seq`;
const ARTEFACTS_SQL = `SELECT id, respondent_id AS respondentId, response_id AS responseId,
       question_id AS questionId, file_name AS fileName, content_type AS contentType,
       size_bytes AS sizeBytes, sha256, description, uploaded_by AS uploadedBy, status,
       created_at AS createdAt
  FROM interview_artefacts WHERE respondent_id = ?1 AND status = 'stored' ORDER BY created_at, rowid`;
const REVIEW_SQL = `SELECT ${REVIEW_COLUMNS} FROM interview_reviews WHERE response_id = ?1`;
const VERDICTS_SQL = `SELECT ${VERDICT_COLUMNS} FROM interview_verdicts WHERE response_id = ?1 ORDER BY rowid`;

type IdentityRow = Omit<ReviewRespondentIdentity, "sectors"> & { sectorsJson: string | null };
type MessageRow = Omit<InterviewMessageFlow, "toolCalls"> & { toolCallsJson: string | null };

/** A JSON array column; anything else, or malformed JSON, reads as null rather than a 500. */
function jsonArray<T>(json: string | null): T[] | null {
  if (json === null) return null;
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? (value as T[]) : null;
  } catch (error) {
    void error;
    return null;
  }
}

/** The whole response, or null when it does not exist or its respondent is not active. */
export async function getResponseDetail(db: D1Database, id: string): Promise<ResponseDetail | null> {
  const response = await getReviewResponse(db, id);
  if (response === null) return null;
  const [identity, consent, answers, messages, artefacts, review, verdicts] = await Promise.all([
    db.prepare(RESPONDENT_SQL).bind(response.respondentId).first<IdentityRow>(),
    getCurrentConsent(db, response.respondentId),
    listAnswers(db, [id]),
    db.prepare(MESSAGES_SQL).bind(id).all<MessageRow>(),
    db.prepare(ARTEFACTS_SQL).bind(response.respondentId).all<ReviewArtefactSummary>(),
    db.prepare(REVIEW_SQL).bind(id).first<ReviewRow>(),
    db.prepare(VERDICTS_SQL).bind(id).all<InterviewVerdict>(),
  ]);
  if (identity === null) return null;
  const { sectorsJson, ...rest } = identity;
  const set = bankSet(response.guideId, response.bankVersion);
  return {
    response,
    respondent: { ...rest, sectors: jsonArray<InterviewSector>(sectorsJson) },
    consent,
    bank: set === null ? null : operatorBankView(set),
    answers,
    transcript: (messages.results ?? []).map(({ toolCallsJson, ...message }) => ({
      ...message, toolCalls: jsonArray<unknown>(toolCallsJson),
    })),
    artefacts: artefacts.results ?? [],
    review: review === null ? null : toReview(review),
    verdicts: verdicts.results ?? [],
  };
}
