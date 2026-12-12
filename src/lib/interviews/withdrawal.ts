import type { D1Database, D1PreparedStatement, R2Bucket } from "@/lib/cloudflare-types";
import {
  deleteArtefactObjects, interviewArtefactBucket,
  type ArtefactObjectRemoval, type ArtefactObjectRow,
} from "./artefact-storage";
import { getRespondentByInvitation } from "./respondent-state";
import type { InterviewRespondent } from "./response-types";
import type { InterviewRespondentStatus } from "./vocab";
import type { WithdrawalCounts, WithdrawalResult, PendingArtefactRetry } from "./withdrawal-bodies";

/** The storage step's row and result shapes moved to `artefact-storage.ts` (EBATT-727 Sprint 1). */
export type { ArtefactObjectRemoval, ArtefactObjectRow } from "./artefact-storage";

/** The respondent fields a withdrawal needs; the tombstone's account-id rule reads `source` in SQL. */
export type WithdrawTarget = Pick<InterviewRespondent, "id" | "invitationId" | "status">;

export type WithdrawOutcome =
  | { kind: "withdrawn"; result: WithdrawalResult }
  | { kind: "already_withdrawn" }
  | { kind: "invitation_not_sent" };

/** Batch positions, in FK order: children before parents (migration 0100:7-8). */
const STEP = {
  answers: 0, messages: 1, reviews: 2, verdicts: 3, artefactRows: 4, artefactsPending: 5,
  responses: 6, consents: 7, tombstone: 8, invitation: 9,
} as const;

/** The four children of a response, in STEP order; table names are constants, never input. */
const RESPONSE_CHILDREN = [
  "interview_answers", "interview_messages", "interview_reviews", "interview_verdicts",
] as const;

const deleteChildSql = (table: (typeof RESPONSE_CHILDREN)[number]): string =>
  `DELETE FROM ${table}
 WHERE response_id IN (SELECT id FROM interview_responses WHERE respondent_id = ?1)
 RETURNING id`;

const LIST_ARTEFACTS_SQL = `SELECT id, r2_key FROM interview_artefacts WHERE respondent_id = ?1 AND status <> 'deleted'`;
const LIST_PENDING_ARTEFACTS_SQL = `SELECT id, r2_key FROM interview_artefacts WHERE respondent_id = ?1 AND status = 'delete_pending'`;

/** ?2 is the JSON array of ids whose object the storage step removed. */
const DELETE_REMOVED_ARTEFACTS_SQL = `DELETE FROM interview_artefacts
 WHERE respondent_id = ?1 AND id IN (SELECT value FROM json_each(?2))
 RETURNING id`;

/**
 * The rest stay, detached from the response so it can be deleted, and say so (PRD §7.7); they also
 * keep no identity: no description, uploader or file name (A2).
 */
const MARK_PENDING_ARTEFACTS_SQL = `UPDATE interview_artefacts
   SET status = 'delete_pending', response_id = NULL,
       description = NULL, uploaded_by = NULL, file_name = id
 WHERE respondent_id = ?1 AND status <> 'deleted'
   AND id NOT IN (SELECT value FROM json_each(?2))
 RETURNING id`;

const DELETE_RESPONSES_SQL = `DELETE FROM interview_responses WHERE respondent_id = ?1 RETURNING id`;
const DELETE_CONSENTS_SQL = `DELETE FROM interview_consents WHERE respondent_id = ?1 RETURNING id`;

/** Registration respondents keep their account id so IC_S16 never re-offers the survey. */
const TOMBSTONE_SQL = `UPDATE interview_respondents
   SET status = 'withdrawn', withdrawn_at = datetime('now'), updated_at = datetime('now'),
       email = NULL, person_name = NULL, organisation_name = NULL, role_title = NULL,
       country = NULL, sectors_json = NULL, sector_other = NULL,
       user_id = CASE WHEN source IN ('user_registration', 'vendor_registration')
                      THEN user_id ELSE NULL END,
       manufacturer_user_id = CASE WHEN source IN ('user_registration', 'vendor_registration')
                                   THEN manufacturer_user_id ELSE NULL END
 WHERE id = ?1 AND status = 'active'
 RETURNING withdrawn_at`;

/** Keeps the address: a withdrawn row is the do-not-recontact marker (migration 0100:59). */
const WITHDRAW_INVITATION_SQL = `UPDATE interview_invitations
   SET status = 'withdrawn', updated_at = datetime('now')
 WHERE id = ?1 AND status = 'sent'
 RETURNING id`;

const TARGET_BY_ID_SQL = `SELECT id, invitation_id, status FROM interview_respondents WHERE id = ?1`;

/** Both terminal statuses: a revoked invitation's contact is erasable too. */
const ERASE_CONTACT_SQL = `UPDATE interview_invitations
   SET email = NULL, person_name = NULL, organisation_name = NULL, updated_at = datetime('now')
 WHERE id = ?1 AND status IN ('withdrawn', 'revoked')
 RETURNING id`;

const ZERO_COUNTS: WithdrawalCounts = {
  answers: 0, messages: 0, reviews: 0, verdicts: 0, artefactRows: 0, responses: 0, consents: 0,
};

/**
 * The storage step, run before the batch (PRD §7.7: objects first). EBATT-727: deletes each object
 * from PROJECT_DOCS; a row whose delete R2 did not accept, or any row when no bucket is bound, stays
 * `delete_pending`. `bucket` is the test seam.
 */
export function removeArtefactObjects(
  rows: readonly ArtefactObjectRow[],
  bucket: R2Bucket | null = interviewArtefactBucket(),
): Promise<ArtefactObjectRemoval> {
  return deleteArtefactObjects(bucket, rows);
}

/** The withdrawal batch without the storage step; `removedIds` are the artefact rows to delete
 *  (account deletion passes all of them). */
export function withdrawalStatements(
  db: D1Database, target: WithdrawTarget, removedIds: readonly string[],
): D1PreparedStatement[] {
  const removed = JSON.stringify(removedIds);
  const statements = [
    ...RESPONSE_CHILDREN.map((table) => db.prepare(deleteChildSql(table)).bind(target.id)),
    db.prepare(DELETE_REMOVED_ARTEFACTS_SQL).bind(target.id, removed),
    db.prepare(MARK_PENDING_ARTEFACTS_SQL).bind(target.id, removed),
    db.prepare(DELETE_RESPONSES_SQL).bind(target.id),
    db.prepare(DELETE_CONSENTS_SQL).bind(target.id),
    db.prepare(TOMBSTONE_SQL).bind(target.id),
  ];
  if (target.invitationId !== null) {
    statements.push(db.prepare(WITHDRAW_INVITATION_SQL).bind(target.invitationId));
  }
  return statements;
}

/**
 * One batch; every count is a `RETURNING` row count, so it is what D1 did (Claim ↔ Effect).
 * `bucket` is the cron's `env.PROJECT_DOCS`; every existing caller keeps the opennext default.
 * A terminal `deleted` artefact row is an audit marker, so neither SQL constant above may
 * re-list or re-mark it (EBATT-846).
 */
export async function withdrawRespondent(
  db: D1Database, target: WithdrawTarget,
  bucket: R2Bucket | null = interviewArtefactBucket(),
): Promise<WithdrawOutcome> {
  const listed = await db.prepare(LIST_ARTEFACTS_SQL).bind(target.id)
    .all<{ id: string; r2_key: string }>();
  const removal = await removeArtefactObjects(
    (listed.results ?? []).map((row) => ({ id: row.id, r2Key: row.r2_key })), bucket);
  const out = await db.batch<Record<string, unknown>[]>(
    withdrawalStatements(db, target, removal.removedIds));
  const rows = (step: number): number => out[step]?.results?.length ?? 0;
  const stamp = out[STEP.tombstone]?.results?.[0]?.withdrawn_at;
  if (typeof stamp !== "string") return { kind: "already_withdrawn" };
  return {
    kind: "withdrawn",
    result: {
      withdrawnAt: stamp,
      deleted: {
        answers: rows(STEP.answers), messages: rows(STEP.messages), reviews: rows(STEP.reviews),
        verdicts: rows(STEP.verdicts), artefactRows: rows(STEP.artefactRows),
        responses: rows(STEP.responses), consents: rows(STEP.consents),
      },
      artefactsPendingDeletion: rows(STEP.artefactsPending),
      invitationWithdrawn: rows(STEP.invitation) === 1,
    },
  };
}

/**
 * The respondent route's entry. With a respondent row: `withdrawRespondent`. Before consent (no
 * row): the invitation alone moves to `withdrawn`, which is the respondent declining.
 */
export async function withdrawInvitation(
  db: D1Database, invitationId: string,
): Promise<WithdrawOutcome> {
  const respondent = await getRespondentByInvitation(db, invitationId);
  if (respondent !== null) return withdrawRespondent(db, respondent);
  const { results } = await db.prepare(WITHDRAW_INVITATION_SQL).bind(invitationId)
    .all<{ id: string }>();
  if ((results ?? []).length === 0) return { kind: "invitation_not_sent" };
  return {
    kind: "withdrawn",
    result: { withdrawnAt: null, deleted: ZERO_COUNTS, artefactsPendingDeletion: 0, invitationWithdrawn: true },
  };
}

/** The operator route's lookup by respondent id (an operator route may take an id from the URL). */
export async function findWithdrawTarget(
  db: D1Database, respondentId: string,
): Promise<WithdrawTarget | null> {
  const row = await db.prepare(TARGET_BY_ID_SQL).bind(respondentId)
    .first<{ id: string; invitation_id: string | null; status: string }>();
  if (row === null) return null;
  return {
    id: row.id, invitationId: row.invitation_id, status: row.status as InterviewRespondentStatus,
  };
}

/** True when D1 returned the row: the address, name and organisation are gone. */
export async function eraseInvitationContact(
  db: D1Database, invitationId: string,
): Promise<boolean> {
  const { results } = await db.prepare(ERASE_CONTACT_SQL).bind(invitationId).all<{ id: string }>();
  return (results ?? []).length === 1;
}

/**
 * A9 (PROVISIONAL, owner item A11(a)): retry the object delete for a withdrawn respondent's
 * `delete_pending` rows and remove the rows whose object R2 accepted. Pending objects are
 * otherwise left for manual cleanup. `removed` is the DELETE's `RETURNING` row count.
 */
export async function retryPendingArtefacts(
  db: D1Database, respondentId: string, bucket: R2Bucket | null = interviewArtefactBucket(),
): Promise<PendingArtefactRetry> {
  const { results } = await db.prepare(LIST_PENDING_ARTEFACTS_SQL).bind(respondentId)
    .all<{ id: string; r2_key: string }>();
  const rows = (results ?? []).map((row) => ({ id: row.id, r2Key: row.r2_key }));
  if (rows.length === 0) return { removed: 0, stillPending: 0 };
  const removal = await removeArtefactObjects(rows, bucket);
  if (removal.removedIds.length === 0) return { removed: 0, stillPending: rows.length };
  const out = await db.prepare(DELETE_REMOVED_ARTEFACTS_SQL)
    .bind(respondentId, JSON.stringify(removal.removedIds)).all<{ id: string }>();
  const removed = (out.results ?? []).length;
  return { removed, stillPending: rows.length - removed };
}
