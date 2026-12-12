/**
 * The gated claim and the send (EBATT-707 Sprint 2, PRD §7.6, §8 IC_S3).
 *
 * Three refusal layers: (1) the current-gate test lives inside the claim UPDATE, so a row is only
 * claimed when a current confirmation exists and the cohort is open and invited; (2) the
 * ClaimedInvitation brand, produced only by claimInvitation, is the only thing the email function
 * accepts, so no caller can be handed a listed invitation it did not claim; (3) the architecture
 * test keeps every other interview module away from the Resend sender.
 *
 * A2: the claim is ONE `UPDATE … RETURNING`; `.first()` executes the write and returns the claimed
 * row, with no read-back. A 0-change claim's classification is advisory text only — the UPDATE is
 * the guard. A3: the Resend idempotency key is the invitation id (never the attempt number), so a
 * retry inside Resend's window does not send twice; a finalise that throws after a returned send is
 * logged (`finaliseFailed`) and still reported as attempted, because the email already went.
 *
 * Known limits this module does not close (A9): a gate revoked mid-send does not stop that one
 * email; a revocation mid-send keeps the send and frees the address; beyond Resend's idempotency
 * window a stale reclaim can send the same invitation twice.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { currentGateConfirmationSql, listGateConfirmations } from "./gate-queries";
import {
  currentGateVersions, deriveGateState, type InterviewGateUnconfirmedReason,
} from "./gate-rules";
import { sendInterviewInvitationEmail } from "./invitation-email";
import { getInvitation } from "./invitation-queries";
import type { InterviewInvitation } from "./types";
import type { InterviewGuideId } from "./vocab";

/** Not exported: no module but this one can name the brand, so none can build the type without a cast. */
declare const claimedInvitationBrand: unique symbol;

/** An invitation this process has claimed under a current gate confirmation. Only claimInvitation returns one. */
export interface ClaimedInvitation {
  readonly [claimedInvitationBrand]: true;
  readonly id: string;
  readonly email: string;
  readonly personName: string | null;
  readonly sendAttempt: number;
  readonly gateConfirmationId: string;
}

/** A row in `sending` longer than this is presumed crashed and may be reclaimed. */
export const SEND_CLAIM_STALE_MINUTES = 10;

export const INTERVIEW_SEND_REFUSALS = [
  "invitation_not_found", "invitation_not_sendable", "invitation_already_sent",
  "send_in_progress", "cohort_closed", "gate_unconfirmed",
] as const;
export type InterviewSendRefusal = (typeof INTERVIEW_SEND_REFUSALS)[number];

export type ClaimOutcome =
  | { kind: "claimed"; claimed: ClaimedInvitation }
  | { kind: "refused"; code: InterviewSendRefusal; gateReason: InterviewGateUnconfirmedReason | null };

/**
 * G2-5 (owner ruling 2026-12-02): interview invitations are sent from contact@ebatt.ai.
 * The shared tenant from_email stays "eBatt.ai <reports@ebatt.ai>" for every other email.
 */
export const INTERVIEW_INVITATION_FROM = "eBatt Limited <contact@ebatt.ai>";

export interface SendContext {
  apiKey: string | undefined;
  /** EBATT-733: the capture server's loopback origin in the interview-e2e job; undefined in production. */
  apiBase?: string;
  fromEmail: string;
  sentBy: string;
}

export type SendOutcome =
  | { kind: "attempted"; emailSent: boolean; invitation: InterviewInvitation }
  | { kind: "refused"; code: InterviewSendRefusal; gateReason: InterviewGateUnconfirmedReason | null };

interface ClaimRow {
  id: string; email: string | null; person_name: string | null;
  send_attempts: number; gate_confirmation_id: string | null;
}

interface ClassificationRow {
  status: string; email: string | null; kind: string; cohort_status: string; fresh_sending: number;
}

const STALE_INTERVAL = `-${SEND_CLAIM_STALE_MINUTES} minutes`;

/** The shipped SQL twin of deriveGateState: never a second hand-written gate predicate. */
const GATE_SQL = currentGateConfirmationSql("?2", "?3", "?4");

const CLAIM_SQL = `UPDATE interview_invitations
   SET status = 'sending', claimed_at = datetime('now'), send_attempts = send_attempts + 1,
       gate_confirmation_id = (${GATE_SQL} ORDER BY confirmed_at DESC, rowid DESC LIMIT 1),
       updated_at = datetime('now')
 WHERE id = ?1 AND cohort_id = ?2 AND email IS NOT NULL
   AND (status IN ('draft', 'send_failed')
        OR (status = 'sending' AND claimed_at < datetime('now', ?5)))
   AND EXISTS (SELECT 1 FROM interview_cohorts c
                WHERE c.id = ?2 AND c.kind = 'invited' AND c.status = 'open')
   AND EXISTS (${GATE_SQL})
 RETURNING id, email, person_name, send_attempts, gate_confirmation_id`;

const TARGET_SQL = `SELECT i.cohort_id AS cohort_id, c.guide_id AS guide_id
   FROM interview_invitations i JOIN interview_cohorts c ON c.id = i.cohort_id WHERE i.id = ?1`;

/** `fresh_sending` uses the claim's own interval, so the two staleness boundaries cannot drift. */
const CLASSIFY_SQL = `SELECT i.status AS status, i.email AS email, c.kind AS kind,
       c.status AS cohort_status,
       CASE WHEN i.status = 'sending' AND i.claimed_at IS NOT NULL
             AND i.claimed_at >= datetime('now', ?2) THEN 1 ELSE 0 END AS fresh_sending
  FROM interview_invitations i JOIN interview_cohorts c ON c.id = i.cohort_id
 WHERE i.id = ?1`;

const FINALISE_SQL = `UPDATE interview_invitations
   SET status = ?3,
       sent_at = CASE WHEN ?3 = 'sent' THEN datetime('now') ELSE sent_at END,
       sent_by = CASE WHEN ?3 = 'sent' THEN ?4 ELSE sent_by END,
       updated_at = datetime('now')
 WHERE id = ?1 AND status = 'sending' AND send_attempts = ?2`;

/** A2's defensive release: the claimed row cannot be sent, so it is not left `sending`. */
const RELEASE_SQL = `UPDATE interview_invitations SET status = 'send_failed', updated_at = datetime('now')
 WHERE id = ?1 AND status = 'sending' AND send_attempts = ?2`;

function refused(code: InterviewSendRefusal, gateReason: InterviewGateUnconfirmedReason | null = null): ClaimOutcome {
  return { kind: "refused", code, gateReason };
}

/** Advisory only: the claim UPDATE already decided. Order is fixed by the plan (A6-style explicit columns). */
async function classifyClaimRefusal(
  db: D1Database, invitationId: string, cohortId: string, guideId: string,
): Promise<{ code: InterviewSendRefusal; gateReason: InterviewGateUnconfirmedReason | null }> {
  const row = await db.prepare(CLASSIFY_SQL).bind(invitationId, STALE_INTERVAL).first<ClassificationRow>();
  if (!row) return { code: "invitation_not_found", gateReason: null };
  if (row.email === null || row.status === "revoked" || row.status === "withdrawn") {
    return { code: "invitation_not_sendable", gateReason: null };
  }
  if (row.status === "sent") return { code: "invitation_already_sent", gateReason: null };
  if (Number(row.fresh_sending) === 1) return { code: "send_in_progress", gateReason: null };
  if (row.kind !== "invited" || row.cohort_status !== "open") {
    return { code: "cohort_closed", gateReason: null };
  }
  const gate = deriveGateState(guideId as InterviewGuideId, await listGateConfirmations(db, cohortId));
  return { code: "gate_unconfirmed", gateReason: gate.reason };
}

/** Layer 1: one statement claims the row iff a current confirmation exists and the cohort is open. */
export async function claimInvitation(db: D1Database, invitationId: string): Promise<ClaimOutcome> {
  const target = await db.prepare(TARGET_SQL).bind(invitationId)
    .first<{ cohort_id: string; guide_id: string }>();
  if (!target) return refused("invitation_not_found");
  const versions = currentGateVersions(target.guide_id as InterviewGuideId);
  const row = await db.prepare(CLAIM_SQL)
    .bind(invitationId, target.cohort_id, versions.checklistVersion, versions.consentTextVersion, STALE_INTERVAL)
    .first<ClaimRow>();
  if (row === null) {
    const classification = await classifyClaimRefusal(db, invitationId, target.cohort_id, target.guide_id);
    return { kind: "refused", ...classification };
  }
  if (row.email === null) {
    // A2's defensive branch: `WHERE email IS NOT NULL` makes this unreachable through SQL. Nothing
    // is sent; the claim is released so the row is retryable rather than stuck in `sending`.
    await db.prepare(RELEASE_SQL).bind(row.id, row.send_attempts).run();
    return refused("invitation_not_sendable");
  }
  // Layer 2: the only place the brand is produced.
  const claimed = { id: row.id, email: row.email, personName: row.person_name,
    sendAttempt: row.send_attempts, gateConfirmationId: row.gate_confirmation_id };
  return { kind: "claimed", claimed: claimed as unknown as ClaimedInvitation };
}
/** Claim → send → finalise on the claimed attempt. Exactly one structured log line per attempt. */
export async function sendInvitation(db: D1Database, invitationId: string, ctx: SendContext): Promise<SendOutcome> {
  const claim = await claimInvitation(db, invitationId);
  if (claim.kind === "refused") return claim;
  const { claimed } = claim;
  const emailSent = await sendInterviewInvitationEmail(claimed, ctx);
  let finaliseFailed = false;
  try {
    await db.prepare(FINALISE_SQL)
      .bind(claimed.id, claimed.sendAttempt, emailSent ? "sent" : "send_failed", ctx.sentBy).run();
  } catch {
    // A3: the send already happened, so a failed finalise must not become a 500. The row stays
    // `sending` (reclaimable after SEND_CLAIM_STALE_MINUTES) and the log line carries the flag.
    finaliseFailed = true;
  }
  console.info(JSON.stringify({
    event: "interview_invitation_send", invitationId: claimed.id,
    sendAttempt: claimed.sendAttempt, emailSent, ...(finaliseFailed ? { finaliseFailed: true } : {}),
  }));
  const invitation = await getInvitation(db, claimed.id);
  if (!invitation) throw new Error("interview invitation not readable after send");
  return { kind: "attempted", emailSent, invitation };
}
