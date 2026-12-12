/**
 * The interview console's request library (EBATT-728 Sprint 1, PRD §7.9, §8 IC_S11).
 *
 * One pure request builder per IC_S1-IC_S3 operator call, plus the body helpers the screen uses, so
 * the §8.A probe sends exactly what the screen sends. Transport is the respondent library's
 * `sendInterviewRequest` (never throws). Every other import is a whole-statement `import type`, so
 * tsx loads this file without the `@/` alias; operator-api.test.ts pins that rule.
 *
 * Shared append points (A5): each spec adds a new whole-statement `import type` below its own import
 * anchor and its code below its own end-of-file anchor; no spec edits another's lines.
 *
 * A4(e): IC_S12 obtains tag types through generated/types.ts, never by importing
 * content/question-tags here.
 */
// imports: IC_S11

import type { InterviewCall, InterviewRequest } from "./interview-api";
import type { InterviewGateItemId } from "./content/gate-checklists";
import type { InterviewCohort } from "./types";
import type { InterviewChannelRole, InterviewCohortKind, InterviewCohortStatus, InterviewGuideId } from "./vocab";
import type { InterviewGateUnconfirmedReason } from "./gate-rules";
import type { InterviewInvitationStatus } from "./vocab";
import type { InterviewGateState } from "./gate-rules";
import type { InterviewGateConfirmation } from "./types";
import type { InterviewGateContentStatus, InterviewGateItem } from "./content/gate-checklists";
import type { InterviewConsentLegalStatus } from "./content/consent-texts";
import type { InterviewInvitation } from "./types";

// imports: IC_S12

// imports: IC_S13

export { sendInterviewRequest as sendOperatorRequest } from "./interview-api";

/** The console page (§4.2) and the IC_S1-IC_S3 route prefix. */
export const OPERATOR_CONSOLE_PATH = "/admin-interviews";
export const OPERATOR_INTERVIEWS_API = "/api/v1/admin/interviews";
/** Mirrors INVITATION_BATCH_MAX (invitation-queries.ts:17, a server module); a unit test pins equality. */
export const OPERATOR_INVITATION_BATCH_MAX = 50;
const JSON_HEADERS = { "content-type": "application/json" } as const;

/** One request exactly as the screen sends it; the probe prefixes BASE_URL and adds a cookie. */
export type OperatorRequest = InterviewRequest;
export type OperatorCall<T> = InterviewCall<T>;

/** POST .../cohorts (cohorts/route.ts:25-38). */
export interface CreateCohortBody {
  kind: InterviewCohortKind;
  guideId: InterviewGuideId;
  name: string;
  aiEnabled: boolean;
}

/** PATCH .../cohorts/[id]: at least one field (cohorts/[id]/route.ts:28-35). */
export interface CohortPatchBody {
  name?: string;
  aiEnabled?: boolean;
  status?: InterviewCohortStatus;
}

/** POST .../cohorts/[id]/gate (gate/route.ts:32-35). */
export interface GateConfirmBody {
  tickedItemIds: InterviewGateItemId[];
  checklistVersion: string;
  consentTextVersion: string;
}

/** One row of POST .../cohorts/[id]/invitations (invitations/route.ts:31-36). */
export interface InvitationInput {
  email: string;
  personName?: string;
  organisationName?: string;
  channelRole: InterviewChannelRole;
}

export interface CreateInvitationsBody {
  invitations: InvitationInput[];
}

/** GET .../cohorts (cohorts/route.ts:75). */
export interface CohortListResult {
  cohorts: InterviewCohort[];
}

function jsonRequest(method: string, path: string, body: unknown): OperatorRequest {
  return { path, init: { method, headers: JSON_HEADERS, body: JSON.stringify(body) } };
}

function getRequest(path: string): OperatorRequest {
  return { path, init: { method: "GET" } };
}

const COHORTS_PATH = `${OPERATOR_INTERVIEWS_API}/cohorts`;
const cohortPath = (id: string): string => `${COHORTS_PATH}/${encodeURIComponent(id)}`;
const invitationPath = (id: string): string => `${OPERATOR_INTERVIEWS_API}/invitations/${encodeURIComponent(id)}`;

export function listCohortsRequest(): OperatorRequest {
  return getRequest(COHORTS_PATH);
}

export function createCohortRequest(body: CreateCohortBody): OperatorRequest {
  return jsonRequest("POST", COHORTS_PATH, body);
}

export function cohortRequest(cohortId: string): OperatorRequest {
  return getRequest(cohortPath(cohortId));
}

export function patchCohortRequest(cohortId: string, body: CohortPatchBody): OperatorRequest {
  return jsonRequest("PATCH", cohortPath(cohortId), body);
}

export function gateRequest(cohortId: string): OperatorRequest {
  return getRequest(`${cohortPath(cohortId)}/gate`);
}

export function confirmGateRequest(cohortId: string, body: GateConfirmBody): OperatorRequest {
  return jsonRequest("POST", `${cohortPath(cohortId)}/gate`, body);
}

export function revokeGateRequest(cohortId: string, reason: string): OperatorRequest {
  return jsonRequest("DELETE", `${cohortPath(cohortId)}/gate`, { reason });
}

export function invitationsRequest(cohortId: string): OperatorRequest {
  return getRequest(`${cohortPath(cohortId)}/invitations`);
}

export function createInvitationsRequest(cohortId: string, body: CreateInvitationsBody): OperatorRequest {
  return jsonRequest("POST", `${cohortPath(cohortId)}/invitations`, body);
}

/** No body: the route reads none (send/route.ts:53-71). */
export function sendInvitationRequest(invitationId: string): OperatorRequest {
  return { path: `${invitationPath(invitationId)}/send`, init: { method: "POST" } };
}

/** No body: the route reads none (invitations/[id]/route.ts:25-53). */
export function revokeInvitationRequest(invitationId: string): OperatorRequest {
  return { path: invitationPath(invitationId), init: { method: "DELETE" } };
}

/** The create form's body: a registration kind always sends guide NS and no AI (cohorts/route.ts:33-38). */
export function cohortCreateBody(input: CreateCohortBody): CreateCohortBody {
  const registration = input.kind !== "invited";
  return {
    kind: input.kind,
    guideId: registration ? "NS" : input.guideId,
    name: input.name.trim(),
    aiEnabled: registration ? false : input.aiEnabled,
  };
}

// --- IC_S11 builders ---

/** D2: shown to an operator admin, who reads launch gates but cannot write them; the probe reads it too. */
export const OPERATOR_GATE_ROLE_NOTE =
  "You can read launch gates; confirming or revoking one needs the super_admin role.";

/**
 * A2 (PROVISIONAL wording, A12): beside every AI checkbox while the AI interviewer is unreleased.
 * EBATT-727 Sprint 6: respondents are offered form and upload, so the note names only the AI mode.
 */
export const OPERATOR_AI_UNRELEASED_NOTE =
  "The AI interviewer is not released; respondents are not offered it, whatever this setting says.";

/** POST .../cohorts 201 (cohorts/route.ts:121-127). */
export interface CohortCreatedResult {
  cohort: InterviewCohort;
}

/** One sentence per derived reason (gate-rules.ts:15-18); exhaustive, so a new reason fails tsc. */
export const GATE_REASON_TEXT: Readonly<Record<InterviewGateUnconfirmedReason, string>> = {
  never_confirmed: "This cohort's launch gate has not been confirmed.",
  revoked: "The launch gate was revoked.",
  checklist_changed: "The checklist changed since the last confirmation; confirm it again.",
  consent_text_changed: "The consent text changed since the last confirmation; confirm it again.",
};

/** D5 (claim and effect): "sent" only for a stored sent; a stored send_failed reads "not sent". */
const INVITATION_STATUS_LABELS: Readonly<Record<InterviewInvitationStatus, string>> = {
  draft: "draft",
  sending: "sending",
  sent: "sent",
  send_failed: "not sent",
  revoked: "revoked",
  withdrawn: "withdrawn",
};

export function invitationStatusLabel(status: InterviewInvitationStatus): string {
  return INVITATION_STATUS_LABELS[status];
}

export type InvitationBatchOutcome =
  | { ok: true; body: CreateInvitationsBody }
  | { ok: false; message: string };

/** A8: `email, name, organisation`; a fourth field is refused rather than guessed at. */
const BATCH_FIELDS_MAX = 3;

/**
 * The add form's body (spec §4.6, A8): one non-blank line per invitation, `email, name,
 * organisation` (name and organisation optional), one channel role for the batch (PROVISIONAL, A12).
 * The email is trimmed and lower-cased, as invitations/route.ts:32 does. Refuses no rows, more than
 * 50, more than three fields, a blank email and a repeated address. "Line N" counts non-blank lines,
 * so it equals the server's row index plus one (invitationIssueLines).
 */
export function invitationBatchBody(text: string, channelRole: InterviewChannelRole): InvitationBatchOutcome {
  const lines = text.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (lines.length === 0) return { ok: false, message: "Add at least one line." };
  if (lines.length > OPERATOR_INVITATION_BATCH_MAX) {
    return { ok: false, message: `At most ${OPERATOR_INVITATION_BATCH_MAX} invitations at a time.` };
  }
  const invitations: InvitationInput[] = [];
  const seen = new Set<string>();
  for (const [index, line] of lines.entries()) {
    const fields = line.split(",").map((part) => part.trim());
    if (fields.length > BATCH_FIELDS_MAX) return { ok: false, message: `Line ${index + 1} has more than three fields.` };
    const [rawEmail = "", personName = "", organisationName = ""] = fields;
    const email = rawEmail.toLowerCase();
    if (email === "") return { ok: false, message: `Line ${index + 1} has no email address.` };
    if (seen.has(email)) return { ok: false, message: `${email} appears more than once.` };
    seen.add(email);
    invitations.push({
      email,
      channelRole,
      ...(personName === "" ? {} : { personName }),
      ...(organisationName === "" ? {} : { organisationName }),
    });
  }
  return { ok: true, body: { invitations } };
}

/** GET and PATCH .../cohorts/[id] 200: the stored cohort and its derived gate (cohorts/[id]/route.ts:70-74). */
export interface CohortDetailResult {
  cohort: InterviewCohort;
  gate: InterviewGateState;
}

/** The cohort fields the gate and invitation routes echo (gate/route.ts:80-82). */
export type CohortSummary = Pick<InterviewCohort, "id" | "kind" | "guideId" | "name" | "status">;

/** The guide's current checklist as the gate route returns it (gate/route.ts:83-85). */
export interface GateViewChecklist {
  guideId: InterviewGuideId;
  version: string;
  contentStatus: InterviewGateContentStatus;
  items: InterviewGateItem[];
}

/** The active consent notice's version and legal status (gate/route.ts:86). */
export interface GateViewConsentText {
  version: string;
  legalStatus: InterviewConsentLegalStatus;
}

/** GET, POST and DELETE .../cohorts/[id]/gate 200 (gate/route.ts:75-90); DELETE adds revokedCount. */
export interface GateView {
  cohort: CohortSummary;
  checklist: GateViewChecklist;
  consentText: GateViewConsentText;
  gate: InterviewGateState;
  confirmations: InterviewGateConfirmation[];
}
/**
 * The confirm body (spec §4.1): both versions copied from the view the operator was shown, ticks in
 * checklist order, and any id the checklist does not hold dropped, so the screen cannot cause
 * gate_items_unexpected. A version change since the read still gets the route's 409.
 */
export function gateConfirmBody(view: GateView, ticked: ReadonlySet<InterviewGateItemId>): GateConfirmBody {
  return {
    tickedItemIds: view.checklist.items.map((item) => item.id).filter((id) => ticked.has(id)),
    checklistVersion: view.checklist.version,
    consentTextVersion: view.consentText.version,
  };
}

/** GET .../cohorts/[id]/invitations 200: the cohort summary and its rows (invitations/route.ts:124-135). */
export interface InvitationListResult {
  cohort: CohortSummary;
  invitations: InterviewInvitation[];
}

/** DELETE .../invitations/[id] 200: the stored row (invitations/[id]/route.ts:46). */
export interface InvitationResult {
  invitation: InterviewInvitation;
}

/** POST .../invitations/[id]/send 200 (send/route.ts:69): emailSent is whether Resend accepted it. */
export interface InvitationSendResult extends InvitationResult {
  emailSent: boolean;
}

// --- IC_S12 builders ---

/** EBATT-730: the review console's builders and helpers (operator-review-api.ts), re-exported whole. */
export * from "./operator-review-api";

export type TranscriptExportFormat = "csv" | "json";

/** GET …/responses/{id}?format=csv|json; the id is path-encoded (route.ts, EBATT-868 A1). */
export function responseTranscriptRequest(
  responseId: string, format: TranscriptExportFormat,
): OperatorRequest {
  return getRequest(
    `${OPERATOR_INTERVIEWS_API}/responses/${encodeURIComponent(responseId)}?format=${format}`,
  );
}

/** EBATT-730 Sprint 6: the verdict, evidence board and export builders (operator-evidence-api.ts), re-exported whole. */
export * from "./operator-evidence-api";

// --- IC_S13 builders ---

/** EBATT-731: the live-entry builders and helpers (operator-entry-api.ts), re-exported whole (D1). */
export * from "./operator-entry-api";

/** EBATT-836: the add-invitations refusal phrases (operator-invitation-refusal-api.ts), re-exported whole. */
export * from "./operator-invitation-refusal-api";

