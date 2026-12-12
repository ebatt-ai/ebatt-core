/**
 * Interview-capture vocabularies (EBATT-701, PRD §7.2). Migrations 0100 and 0101 carry no CHECK
 * constraint (migrations/0081:4 house rule): these constants are the only allowed values. Every
 * name is prefixed INTERVIEW_ because InvitationStatus already exists (src/lib/orgs/types.ts:47).
 */

/** AIR_S8: the interviewer script version the console AI note names; pinned to INTERVIEWER_SCRIPT_VERSION. */
export const INTERVIEW_SCRIPT_VERSION = "script@1";
/** AIR_S8: the script version the owner approved for R-7 on 2026-12-04; INTERVIEW_SCRIPT_VERSION must equal it. */
export const INTERVIEW_APPROVED_SCRIPT_VERSION = "script@1";
/** AIR_S8: the newest committed harness report (max generatedAt); a unit test re-derives it. */
export const INTERVIEW_LATEST_HARNESS_REPORT =
  "docs/ops/ai-interviewer-evals/2026-12-03-2-shading-claude-sonnet-5.json";
export const INTERVIEW_AI_SCRIPT_NOTE =
  `The AI interviewer's wording is ${INTERVIEW_SCRIPT_VERSION}, approved 2026-12-04 (R-7). `
  + `Latest harness report: ${INTERVIEW_LATEST_HARNESS_REPORT}.`;

/** The seven archetype guides of 01 §5 and the registration survey NS. */
export const INTERVIEW_GUIDE_IDS = ["A1", "A2", "A3", "A4", "A5", "A6", "A7", "NS"] as const;
export type InterviewGuideId = (typeof INTERVIEW_GUIDE_IDS)[number];

export const INTERVIEW_COHORT_KINDS = ["invited", "registration_users", "registration_vendors"] as const;
export type InterviewCohortKind = (typeof INTERVIEW_COHORT_KINDS)[number];
/** At most one open cohort of each of these kinds (PRD §7.9); they use guide NS (PRD §7.11). */
export const INTERVIEW_REGISTRATION_COHORT_KINDS = ["registration_users", "registration_vendors"] as const;
export const INTERVIEW_REGISTRATION_GUIDE_ID = "NS" satisfies InterviewGuideId;

export const INTERVIEW_COHORT_STATUSES = ["open", "closed"] as const;
export type InterviewCohortStatus = (typeof INTERVIEW_COHORT_STATUSES)[number];

export const INTERVIEW_CHANNEL_ROLES = [
  "oem_publisher", "distributor", "integrator", "installer", "bess_oem", "specifier", "buyer",
] as const;
export type InterviewChannelRole = (typeof INTERVIEW_CHANNEL_ROLES)[number];

/** Owner decision S-5. */
export const INTERVIEW_SECTORS = [
  "telecom_standby", "utility_substation", "data_centre_ups", "industrial_mining",
  "solar_hybrid", "off_grid_rural", "grid_scale_storage",
] as const;
export type InterviewSector = (typeof INTERVIEW_SECTORS)[number];

export const INTERVIEW_INVITATION_STATUSES = ["draft", "sending", "sent", "send_failed", "revoked", "withdrawn"] as const;
export type InterviewInvitationStatus = (typeof INTERVIEW_INVITATION_STATUSES)[number];

export const INTERVIEW_RESPONDENT_SOURCES = ["invitation", "user_registration", "vendor_registration", "operator_entry"] as const;
export type InterviewRespondentSource = (typeof INTERVIEW_RESPONDENT_SOURCES)[number];
export const INTERVIEW_RESPONDENT_STATUSES = ["active", "withdrawn"] as const;
export type InterviewRespondentStatus = (typeof INTERVIEW_RESPONDENT_STATUSES)[number];

export const INTERVIEW_CONSENT_MODES = ["form", "ai", "upload"] as const;
export type InterviewConsentMode = (typeof INTERVIEW_CONSENT_MODES)[number];
export const INTERVIEW_CONSENT_METHODS = ["self", "operator_attested"] as const;
export type InterviewConsentMethod = (typeof INTERVIEW_CONSENT_METHODS)[number];

/** How an operator gave the live consent notice (EBATT-852 item C5). */
export const INTERVIEW_NOTICE_GIVEN_METHODS = ["read_aloud", "emailed"] as const;
export type InterviewNoticeGivenMethod = (typeof INTERVIEW_NOTICE_GIVEN_METHODS)[number];

/** Not named in PRD §7.2; see SPEC §2. needs_survey never counts toward OD-35 (OD-40 (d)). */
export const INTERVIEW_RESPONSE_KINDS = ["interview", "needs_survey"] as const;
export type InterviewResponseKind = (typeof INTERVIEW_RESPONSE_KINDS)[number];
export const INTERVIEW_RESPONSE_STATUSES = ["in_progress", "complete"] as const;
export type InterviewResponseStatus = (typeof INTERVIEW_RESPONSE_STATUSES)[number];
/** Not named in PRD §7.2; see SPEC §2. */
export const INTERVIEW_COMPLETION_BASES = ["respondent_submitted", "operator_entry"] as const;
export type InterviewCompletionBasis = (typeof INTERVIEW_COMPLETION_BASES)[number];

export const INTERVIEW_ANSWER_DISPOSITIONS = ["answered", "declined", "not_applicable"] as const;
export type InterviewAnswerDisposition = (typeof INTERVIEW_ANSWER_DISPOSITIONS)[number];
/** Also the vocabulary of interview_responses.mode (SPEC §2). */
export const INTERVIEW_ANSWER_SOURCES = ["form", "ai", "operator_entry"] as const;
export type InterviewAnswerSource = (typeof INTERVIEW_ANSWER_SOURCES)[number];

export const INTERVIEW_VERDICT_VALUES = ["supports", "contradicts", "no_evidence"] as const;
export type InterviewVerdictValue = (typeof INTERVIEW_VERDICT_VALUES)[number];
export const INTERVIEW_PAYMENT_FORMS = ["yearly_fee", "per_lead", "percent_of_orders", "none", "other"] as const;
export type InterviewPaymentForm = (typeof INTERVIEW_PAYMENT_FORMS)[number];
export const INTERVIEW_CALL_MEDIA = ["phone", "video", "in_person", "other"] as const;
export type InterviewCallMedium = (typeof INTERVIEW_CALL_MEDIA)[number];

/** Not named in PRD §7.2; see SPEC §2. */
export const INTERVIEW_MESSAGE_ROLES = ["respondent", "interviewer"] as const;
export type InterviewMessageRole = (typeof INTERVIEW_MESSAGE_ROLES)[number];

/** Interviewer rows name the move the script made; respondent rows name what the reader decided. */
export const INTERVIEW_INTERVIEWER_MESSAGE_KINDS = ["ask", "re_ask", "skip_offer", "close"] as const;
export const INTERVIEW_RESPONDENT_MESSAGE_KINDS = [
  "answer", "refusal", "not_applicable", "other", "unread", "choice",
] as const;
export const INTERVIEW_MESSAGE_KINDS = [
  ...INTERVIEW_INTERVIEWER_MESSAGE_KINDS,
  ...INTERVIEW_RESPONDENT_MESSAGE_KINDS,
] as const;
export type InterviewInterviewerMessageKind = (typeof INTERVIEW_INTERVIEWER_MESSAGE_KINDS)[number];
export type InterviewRespondentMessageKind = (typeof INTERVIEW_RESPONDENT_MESSAGE_KINDS)[number];
export type InterviewMessageKind = (typeof INTERVIEW_MESSAGE_KINDS)[number];
export const INTERVIEW_ARTEFACT_STATUSES = ["stored", "delete_pending", "deleted"] as const;
export type InterviewArtefactStatus = (typeof INTERVIEW_ARTEFACT_STATUSES)[number];

/** True for registration_users and registration_vendors. */
export function isRegistrationCohortKind(kind: InterviewCohortKind): boolean {
  return (INTERVIEW_REGISTRATION_COHORT_KINDS as readonly string[]).includes(kind);
}
