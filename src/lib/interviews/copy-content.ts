/**
 * The copy@1 email content (EBATT-851, programme consent-v2-2026-12 item C3, PRD C3).
 * Pure: no database, no Resend, no logging, and no tag module. Question text comes from the pinned
 * bank set through respondentBankView (respondent-view.ts), never from question-tags. The notice
 * sections are the version the respondent actually accepted (state.consent), never the active one.
 */
import type { InterviewConsentSection } from "./content/consent-texts";
import { INTERVIEW_CONSENT_TEXTS } from "./content/consent-texts";
import type { RespondentQuestion } from "./respondent-view";
import { respondentBankView } from "./respondent-view";
import type { RespondentState } from "./respondent-state";
import type { InterviewAnswerDisposition } from "./vocab";

export interface CopyAnswerInput {
  questionId: string;
  disposition: InterviewAnswerDisposition;
  answerText: string | null;
}
export interface CopyQuestionLine { question: string; answer: string }
export interface CopyGuideSection {
  guideId: string;
  bankVersion: string;
  lines: readonly CopyQuestionLine[];
}
export interface InterviewCopyContent {
  recipientName: string | null;
  organisationName: string | null;
  guides: readonly CopyGuideSection[];
  fileNames: readonly string[];
  noticeSections: readonly InterviewConsentSection[] | null;
  completedAt: string | null;
}

export const COPY_DECLINED_TEXT = "Prefer not to say";
export const COPY_NOT_APPLICABLE_TEXT = "Doesn't apply";
export const COPY_NO_ANSWER_TEXT = "No answer recorded";

/** The answer a completed question shows: the respondent's words, or the disposition label. */
export function copyAnswerText(answer: CopyAnswerInput | undefined): string {
  if (answer === undefined) return COPY_NO_ANSWER_TEXT;
  if (answer.disposition === "declined") return COPY_DECLINED_TEXT;
  if (answer.disposition === "not_applicable") return COPY_NOT_APPLICABLE_TEXT;
  const text = answer.answerText?.trim() ?? "";
  return text === "" ? COPY_NO_ANSWER_TEXT : text;
}

/** One guide's question/answer lines, in bank order, keyed by question id. */
export function copyGuideSection(
  guideId: string, bankVersion: string,
  questions: readonly Pick<RespondentQuestion, "id" | "text">[],
  answers: readonly CopyAnswerInput[],
): CopyGuideSection {
  const byId = new Map(answers.map((answer) => [answer.questionId, answer]));
  return {
    guideId, bankVersion,
    lines: questions.map((question) => ({
      question: question.text,
      answer: copyAnswerText(byId.get(question.id)),
    })),
  };
}

/** The respondent-complete content: every pinned guide, the stored file names, the accepted notice. */
export function copyContentFromState(
  state: RespondentState, fileNames: readonly string[],
): InterviewCopyContent {
  const guides = state.pinned.map((entry) => copyGuideSection(
    entry.set.guideId, entry.set.version, respondentBankView(entry.set).questions,
    state.answers.filter((answer) => answer.responseId === entry.responseId).map((answer) => ({
      questionId: answer.questionId, disposition: answer.disposition, answerText: answer.answerText,
    })),
  ));
  const acceptedVersion = state.consent?.consentTextVersion ?? null;
  return {
    recipientName: state.respondent?.personName ?? state.invitation.personName,
    organisationName: state.respondent?.organisationName ?? state.invitation.organisationName,
    guides, fileNames,
    noticeSections: acceptedVersion === null ? null
      : INTERVIEW_CONSENT_TEXTS[acceptedVersion]?.sections ?? null,
    completedAt: state.responses.reduce<string | null>((newest, response) =>
      response.completedAt !== null && (newest === null || response.completedAt > newest)
        ? response.completedAt : newest, null),
  };
}

/** The operator-entry content: one guide, no uploads, the live-entry notice. */
export function copyContentFromOperatorEntry(input: {
  guideId: string;
  bankVersion: string;
  questions: readonly Pick<RespondentQuestion, "id" | "text">[];
  answers: readonly CopyAnswerInput[];
  recipientName: string | null;
  organisationName: string | null;
  noticeSections: readonly InterviewConsentSection[];
  completedAt: string | null;
}): InterviewCopyContent {
  return {
    recipientName: input.recipientName,
    organisationName: input.organisationName,
    guides: [copyGuideSection(input.guideId, input.bankVersion, input.questions, input.answers)],
    fileNames: [],
    noticeSections: input.noticeSections,
    completedAt: input.completedAt,
  };
}
