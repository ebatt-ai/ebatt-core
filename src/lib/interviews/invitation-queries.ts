/**
 * interview_invitations reads and one-statement batch writes (EBATT-707 Sprint 1, PRD §7.2, §8
 * IC_S3). Migration 0100 owns the table and the partial unique index
 * `idx_interview_invitations_live` (email WHERE status <> 'revoked'): a withdrawn row keeps
 * blocking its address (do-not-recontact), a revoked one frees it. Reads order by
 * `created_at, rowid` (operator amendment A6) because one batch shares a `datetime('now')` second
 * and ids are random UUIDs. The read list `listInvitations` shipped with the GET handler in Sprint
 * 2 (amendment A7); the claim UPDATE and the branded claimed invitation are in invitation-send.ts.
 * `revokeInvitation` (Sprint 3) ships here too: a revocation frees the address because the partial
 * index excludes `revoked`.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewInvitation } from "./types";
import type { InterviewChannelRole, InterviewInvitationStatus } from "./vocab";

/** Rows per POST (PRD §8 IC_S3). */
export const INVITATION_BATCH_MAX = 50;

/** A validated row of the route's Zod body; email already trimmed and lower-cased. */
export interface NewInvitation {
  email: string;
  personName: string | null;
  organisationName: string | null;
  channelRole: InterviewChannelRole;
}

export type CreateInvitationsOutcome =
  | { kind: "created"; invitations: InterviewInvitation[] }
  | { kind: "live_invitation_exists"; emails: string[] };

export type RevokeInvitationOutcome =
  | { kind: "revoked"; invitation: InterviewInvitation }
  | { kind: "not_found" }
  | { kind: "not_revocable"; status: InterviewInvitationStatus };

interface InvitationRow {
  id: string; cohort_id: string; email: string | null; person_name: string | null;
  organisation_name: string | null; channel_role: string; status: string;
  gate_confirmation_id: string | null; send_attempts: number; claimed_at: string | null;
  sent_at: string | null; sent_by: string | null; first_opened_at: string | null;
  created_by: string; created_at: string; updated_at: string;
}

const INVITATION_COLUMNS = "id, cohort_id, email, person_name, organisation_name, channel_role, status, gate_confirmation_id, send_attempts, claimed_at, sent_at, sent_by, first_opened_at, created_by, created_at, updated_at";

/** Rows one list returns (SPEC §4.1). */
const LIST_LIMIT = 500;

/** Row → record, the toCohort shape (cohort-queries.ts:30-36): vocab columns cast, no parsing. */
function toInvitation(row: InvitationRow): InterviewInvitation {
  return {
    id: row.id, cohortId: row.cohort_id, email: row.email, personName: row.person_name,
    organisationName: row.organisation_name, channelRole: row.channel_role as InterviewChannelRole,
    status: row.status as InterviewInvitationStatus, gateConfirmationId: row.gate_confirmation_id,
    sendAttempts: row.send_attempts, claimedAt: row.claimed_at, sentAt: row.sent_at,
    sentBy: row.sent_by, firstOpenedAt: row.first_opened_at, createdBy: row.created_by,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

/** The cohort's invitations, oldest first: `created_at, rowid` (A6) — a batch shares one second. */
export async function listInvitations(db: D1Database, cohortId: string): Promise<InterviewInvitation[]> {
  const { results } = await db
    .prepare(`SELECT ${INVITATION_COLUMNS} FROM interview_invitations
               WHERE cohort_id = ? ORDER BY created_at, rowid LIMIT ?`)
    .bind(cohortId, LIST_LIMIT)
    .all<InvitationRow>();
  return (results ?? []).map(toInvitation);
}

/** One invitation, or null. */
export async function getInvitation(db: D1Database, id: string): Promise<InterviewInvitation | null> {
  const row = await db
    .prepare(`SELECT ${INVITATION_COLUMNS} FROM interview_invitations WHERE id = ?`)
    .bind(id)
    .first<InvitationRow>();
  return row ? toInvitation(row) : null;
}

/** The four statuses a revocation may move to `revoked` (spec §4.1); the UPDATE is the guard. */
const REVOCABLE_STATUSES = "('draft', 'sending', 'send_failed', 'sent')";

const REVOKE_SQL = `UPDATE interview_invitations SET status = 'revoked', updated_at = datetime('now')
 WHERE id = ?1 AND status IN ${REVOCABLE_STATUSES}`;

/** One guarded UPDATE plus a classify read; `withdrawn` and `revoked` are not revocable. */
export async function revokeInvitation(
  db: D1Database, id: string,
): Promise<RevokeInvitationOutcome> {
  const result = await db.prepare(REVOKE_SQL).bind(id).run();
  if (Number(result.meta?.changes ?? 0) === 1) {
    const invitation = await getInvitation(db, id);
    if (!invitation) throw new Error("interview invitation not readable after revoke");
    return { kind: "revoked", invitation };
  }
  const existing = await getInvitation(db, id);
  if (!existing) return { kind: "not_found" };
  return { kind: "not_revocable", status: existing.status };
}

/** Addresses among `emails` that hold an invitation whose status is not revoked, in any cohort. */
export async function findLiveInvitationEmails(
  db: D1Database, emails: readonly string[],
): Promise<string[]> {
  if (emails.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT DISTINCT email FROM interview_invitations
               WHERE email IN (SELECT value FROM json_each(?1))
                 AND status <> 'revoked'
               ORDER BY email`)
    .bind(JSON.stringify(emails))
    .all<{ email: string }>();
  return (results ?? []).map((row) => row.email);
}

/** One INSERT for the whole batch: all-or-nothing, and 3 bound parameters whatever the batch size. */
const INSERT_FROM_JSON = `INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, created_by)
  SELECT json_extract(value, '$.id'), ?1, json_extract(value, '$.email'),
         json_extract(value, '$.personName'), json_extract(value, '$.organisationName'),
         json_extract(value, '$.channelRole'), ?2
    FROM json_each(?3)`;

async function readByIds(db: D1Database, ids: readonly string[]): Promise<InterviewInvitation[]> {
  if (ids.length === 0) return [];
  const { results } = await db
    .prepare(`SELECT ${INVITATION_COLUMNS} FROM interview_invitations
               WHERE id IN (SELECT value FROM json_each(?1))
               ORDER BY created_at, rowid`)
    .bind(JSON.stringify(ids))
    .all<InvitationRow>();
  return (results ?? []).map(toInvitation);
}

/** Refuses the batch if any address is live; otherwise writes it. No error-text matching. */
export async function createInvitations(
  db: D1Database, cohortId: string, rows: readonly NewInvitation[], createdBy: string,
): Promise<CreateInvitationsOutcome> {
  const emails = rows.map((row) => row.email);
  const live = await findLiveInvitationEmails(db, emails);
  if (live.length > 0) return { kind: "live_invitation_exists", emails: live };
  const withIds = rows.map((row) => ({ ...row, id: `iinv_${crypto.randomUUID()}` }));
  try {
    await db.prepare(INSERT_FROM_JSON).bind(cohortId, createdBy, JSON.stringify(withIds)).run();
  } catch (error) {
    const raced = await findLiveInvitationEmails(db, emails);
    if (raced.length > 0) return { kind: "live_invitation_exists", emails: raced };
    throw error;
  }
  return { kind: "created", invitations: await readByIds(db, withIds.map((row) => row.id)) };
}
