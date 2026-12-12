/**
 * Respondent-side interview records (EBATT-701 Sprint 3, PRD §7.2, §7.8, §7.10). Records for
 * migrations 0100 (core store) and 0101 (transcript and artefacts); vocabularies are in ./vocab.ts.
 * InterviewLiveMeta is the parsed shape of interview_responses.live_meta_json, not a table row.
 * Column parity: record-column-parity.test.ts.
 */
import type {
  InterviewAnswerDisposition, InterviewAnswerSource, InterviewArtefactStatus, InterviewCallMedium,
  InterviewChannelRole, InterviewCompletionBasis, InterviewConsentMethod, InterviewConsentMode,
  InterviewGuideId, InterviewMessageRole, InterviewNoticeGivenMethod, InterviewPaymentForm,
  InterviewRespondentSource,
  InterviewRespondentStatus, InterviewResponseKind, InterviewResponseStatus, InterviewSector,
  InterviewVerdictValue,
} from "./vocab";

/** An interview_respondents row. After withdrawal (IC_S7) every identity field is NULL. */
export interface InterviewRespondent {
  id: string;
  invitationId: string | null;
  cohortId: string;
  source: InterviewRespondentSource;
  userId: string | null;
  manufacturerUserId: string | null;
  email: string | null;
  personName: string | null;
  organisationName: string | null;
  roleTitle: string | null;
  channelRole: InterviewChannelRole | null;
  country: string | null;
  sectors: InterviewSector[] | null;
  sectorOther: string | null;
  status: InterviewRespondentStatus;
  withdrawnAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An interview_consents row: append-only; a new consent-text version supersedes it. */
export interface InterviewConsent {
  id: string;
  respondentId: string;
  consentTextVersion: string;
  modes: InterviewConsentMode[];
  method: InterviewConsentMethod;
  recordedBy: string | null;
  acceptedAt: string;
  supersededAt: string | null;
  noticeGivenMethod: InterviewNoticeGivenMethod | null;
  noticeGivenAt: string | null;
}

/** interview_responses.live_meta_json, set only for an operator-entered interview (IC_S9). */
export interface InterviewLiveMeta {
  date: string;
  medium: InterviewCallMedium;
  presentNames: string[];
}

/** An interview_responses row: one per respondent and guide, pinned to a bank version. */
export interface InterviewResponse {
  id: string;
  respondentId: string;
  kind: InterviewResponseKind;
  guideId: InterviewGuideId;
  bankVersion: string;
  mode: InterviewAnswerSource;
  status: InterviewResponseStatus;
  completionBasis: InterviewCompletionBasis | null;
  enteredBy: string | null;
  liveMeta: InterviewLiveMeta | null;
  startedAt: string;
  completedAt: string | null;
  updatedAt: string;
  /** copy@1 send outcome (EBATT-851): "sent" only when Resend accepted; NULL before any attempt. */
  copyEmailStatus: "sent" | "failed" | null;
  copyEmailAddress: string | null;
  copyEmailAt: string | null;
}

/** An interview_answers row: answerText is the respondent's own words; aiSummary never is. */
export interface InterviewAnswer {
  id: string;
  responseId: string;
  questionId: string;
  questionRev: number;
  disposition: InterviewAnswerDisposition;
  answerText: string | null;
  structured: Record<string, unknown> | null;
  source: InterviewAnswerSource;
  sourceMessageSeqs: number[] | null;
  aiSummary: string | null;
  aiSummaryModel: string | null;
  createdAt: string;
  updatedAt: string;
}

/** An interview_reviews row: the confirming call and the 01 §5 record-sheet fields. */
export interface InterviewReview {
  id: string;
  responseId: string;
  callHeldAt: string | null;
  callHeldBy: string | null;
  callMedium: InterviewCallMedium | null;
  callNotes: string | null;
  closingPaymentForm: InterviewPaymentForm | null;
  closingNoNumber: string | null;
  surprisedText: string | null;
  modelChangeOccurred: boolean | null;
  modelChangeNote: string | null;
  recordedBy: string;
  createdAt: string;
  updatedAt: string;
}

/** An interview_verdicts row: one per response and goal hypothesis (OA-12: the owner's). */
export interface InterviewVerdict {
  id: string;
  responseId: string;
  hypothesisId: string;
  verdict: InterviewVerdictValue;
  evidenceText: string;
  evidenceAnswerId: string | null;
  evidenceArtefactId: string | null;
  recordedBy: string;
  recordedAt: string;
}

/** An interview_messages row (migration 0101): the server-held AI transcript. */
export interface InterviewMessage {
  id: string;
  responseId: string;
  seq: number;
  role: InterviewMessageRole;
  content: string;
  modelId: string | null;
  toolCalls: unknown[] | null;
  createdAt: string;
}

/** An interview_artefacts row (migration 0101): an uploaded file under interview-artefacts/. */
export interface InterviewArtefact {
  id: string;
  respondentId: string;
  responseId: string | null;
  questionId: string | null;
  r2Key: string;
  fileName: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  description: string | null;
  uploadedBy: string | null;
  status: InterviewArtefactStatus;
  createdAt: string;
}
