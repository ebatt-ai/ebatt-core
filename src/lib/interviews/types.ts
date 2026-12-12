/**
 * Operator-side interview records (EBATT-701 Sprint 3, PRD §7.2, §7.5). Records for
 * migrations 0100 (core store) and 0101 (transcript and artefacts); the vocabularies they use are
 * in ./vocab.ts, which is the only owner of the allowed values. JSON columns are parsed to arrays
 * or objects and INTEGER flags to booleans by the reading query, so each record describes the
 * shape a caller sees, not the stored row. Column parity: record-column-parity.test.ts.
 */
import type {
  InterviewChannelRole, InterviewCohortKind, InterviewCohortStatus, InterviewGuideId,
  InterviewInvitationStatus,
} from "./vocab";

/** An interview_cohorts row (migrations 0100 and 0111). */
export interface InterviewCohort {
  id: string;
  kind: InterviewCohortKind;
  guideId: InterviewGuideId;
  name: string;
  aiEnabled: boolean;
  status: InterviewCohortStatus;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
  /** The retention anchor; NULL while open, set on the transition to closed (migration 0111). */
  closedAt: string | null;
}

/** An interview_gate_confirmations row: append-only; revocation sets the revoked_* columns. */
export interface InterviewGateConfirmation {
  id: string;
  cohortId: string;
  checklistVersion: string;
  consentTextVersion: string;
  itemIds: string[];
  confirmedBy: string;
  confirmedAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
  revokeReason: string | null;
}

/** An interview_invitations row. email is NULL only after the operator's erase-contact (IC_S7). */
export interface InterviewInvitation {
  id: string;
  cohortId: string;
  email: string | null;
  personName: string | null;
  organisationName: string | null;
  channelRole: InterviewChannelRole;
  status: InterviewInvitationStatus;
  gateConfirmationId: string | null;
  sendAttempts: number;
  claimedAt: string | null;
  sentAt: string | null;
  sentBy: string | null;
  firstOpenedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}
