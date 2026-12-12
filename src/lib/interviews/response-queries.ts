/**
 * Response rows: the one-batch start, the ordered read and the completion write (EBATT-713 Sprint 2,
 * SPEC §4.4, PRD §7.5 steps 4-5). One `interview_responses` row per resolved guide, pinned to
 * `currentSetVersion(guide)` at the first start; a later renewal passes `guides []` and changes no
 * pinned set (SPEC §2).
 *
 * Amendment A4 lives in the response INSERT: it reads the respondent row only while the respondent
 * is `active` and its invitation is still `sent`, so a revocation or withdrawal between the lookup
 * and the batch adds no response (the consent INSERT is guarded the same way; the supersede that
 * precedes them is not — see `consent-queries.ts`).
 *
 * Amendment A5 lives there too: the `NOT EXISTS (… x.guide_id NOT IN (<this call's guides>))` clause
 * makes every response INSERT a no-op once the respondent holds a guide outside this call's list, so
 * the stored guides are always a subset of one call's guides: at most `maxGuidesPerRespondent`
 * (`config.ts:49`) when the caller caps `guides` (the route does; this module does not slice). With
 * `guides []` no response statement is built at all, so the empty `NOT IN ()` form is never emitted.
 * A second batch with the SAME guides re-inserts nothing through `ON CONFLICT … DO NOTHING`.
 *
 * `listResponses` orders `started_at, rowid` (amendment A1): `interview_responses` has no
 * `created_at` column, and one batch inserts every guide's row in the same `datetime('now')` second,
 * so `rowid` keeps the resolved guide order. `completeInProgressResponses` counts its `RETURNING id`
 * rows (amendment A6) rather than `meta.changes`: `POST /me/complete` must answer 409 when the
 * UPDATE changed 0 rows.
 *
 * EBATT-844 (#2716): `markResponseAiMode` is the same `RETURNING id` shape and marks the response a
 * stored interview-chat message was written against as `ai`; its `mode = 'form'` guard makes the
 * write idempotent and keeps an `operator_entry` row untouched.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewBankGuideId } from "./content/bank-entry";
import { currentSetVersion } from "./content/question-bank";
import { renewConsentStatements } from "./consent-queries";
import { upsertRespondentStatement, type RespondentStart } from "./respondent-access";
import type { InterviewLiveMeta, InterviewResponse } from "./response-types";
import type {
  InterviewAnswerSource,
  InterviewCompletionBasis,
  InterviewConsentMode,
  InterviewGuideId,
  InterviewResponseKind,
  InterviewResponseStatus,
} from "./vocab";

/** An `interview_responses` row as these statements return it. */
interface ResponseRow {
  id: string;
  respondent_id: string;
  kind: string;
  guide_id: string;
  bank_version: string;
  mode: string;
  status: string;
  completion_basis: string | null;
  entered_by: string | null;
  live_meta_json: string | null;
  started_at: string;
  completed_at: string | null;
  updated_at: string;
  copy_email_status: string | null;
  copy_email_address: string | null;
  copy_email_at: string | null;
}

/** A1: no `created_at` column exists; `rowid` keeps the resolved order inside one batch second. */
const LIST_RESPONSES_SQL = `SELECT id, respondent_id, kind, guide_id, bank_version, mode, status,
       completion_basis, entered_by, live_meta_json, started_at, completed_at, updated_at,
       copy_email_status, copy_email_address, copy_email_at
  FROM interview_responses WHERE respondent_id = ?1 ORDER BY started_at, rowid`;

/** A6: the returned ids are the count `POST /me/complete` needs; a second call returns 0. */
const COMPLETE_SQL = `UPDATE interview_responses
   SET status = 'complete', completion_basis = 'respondent_submitted',
       completed_at = datetime('now'), updated_at = datetime('now')
 WHERE respondent_id = ?1 AND status = 'in_progress'
 RETURNING id`;

/**
 * The guarded response INSERT (A4 + A5). Binds: ?1 the new id, ?2 guide id, ?3 pinned bank version,
 * ?4 invitation id, then ?5… this call's guides, in the `NOT IN` list.
 */
function insertResponseSql(guideCount: number): string {
  const guides = Array.from({ length: guideCount }, (_, index) => `?${5 + index}`).join(", ");
  return `INSERT INTO interview_responses (id, respondent_id, kind, guide_id, bank_version, mode)
SELECT ?1, r.id, 'interview', ?2, ?3, 'form'
  FROM interview_respondents r
  JOIN interview_invitations i ON i.id = r.invitation_id
 WHERE r.invitation_id = ?4 AND r.status = 'active' AND i.status = 'sent'
   AND NOT EXISTS (SELECT 1 FROM interview_responses x
                    WHERE x.respondent_id = r.id AND x.guide_id NOT IN (${guides}))
ON CONFLICT(respondent_id, guide_id) DO NOTHING`;
}

/** `live_meta_json` is written only by operator entry (IC_S9); malformed reads as null. */
function parseLiveMeta(json: string | null): InterviewLiveMeta | null {
  if (json === null) return null;
  try {
    return JSON.parse(json) as InterviewLiveMeta;
  } catch (error) {
    void error;
    return null;
  }
}

/** Row → record, the `toInvitation` shape (invitation-queries.ts:49-59): vocab columns cast. */
function toResponse(row: ResponseRow): InterviewResponse {
  return {
    id: row.id,
    respondentId: row.respondent_id,
    kind: row.kind as InterviewResponseKind,
    guideId: row.guide_id as InterviewGuideId,
    bankVersion: row.bank_version,
    mode: row.mode as InterviewAnswerSource,
    status: row.status as InterviewResponseStatus,
    completionBasis: row.completion_basis as InterviewCompletionBasis | null,
    enteredBy: row.entered_by,
    liveMeta: parseLiveMeta(row.live_meta_json),
    startedAt: row.started_at,
    completedAt: row.completed_at,
    updatedAt: row.updated_at,
    copyEmailStatus: (row.copy_email_status as InterviewResponse["copyEmailStatus"] | null),
    copyEmailAddress: row.copy_email_address,
    copyEmailAt: row.copy_email_at,
  };
}

/** The respondent's responses, oldest first (`started_at, rowid`): the resolved guide order (A1). */
export async function listResponses(
  db: D1Database,
  respondentId: string,
): Promise<InterviewResponse[]> {
  const { results } = await db.prepare(LIST_RESPONSES_SQL).bind(respondentId).all<ResponseRow>();
  return (results ?? []).map(toResponse);
}

/**
 * One `db.batch`: respondent upsert, consent supersede + insert, then one response per guide pinned
 * to `currentSetVersion(guide)`. Pass `guides []` on a renewal: the pinned sets never move.
 */
export async function startResponses(
  db: D1Database,
  start: RespondentStart,
  modes: readonly InterviewConsentMode[],
  guides: readonly InterviewBankGuideId[],
): Promise<void> {
  // A fresh prepare().bind() per guide: the test adapter's bind mutates and returns its receiver.
  const responseStatements = guides.map((guideId) =>
    db.prepare(insertResponseSql(guides.length)).bind(
      `ires_${crypto.randomUUID()}`,
      guideId,
      currentSetVersion(guideId),
      start.invitation.id,
      ...guides,
    ));
  await db.batch([
    upsertRespondentStatement(db, start),
    ...renewConsentStatements(db, start.invitation.id, modes),
    ...responseStatements,
  ]);
}

/**
 * `in_progress` → `complete` with `completion_basis 'respondent_submitted'`; returns the rows
 * changed (A6: the `RETURNING id` rows, 0 on a second call or with nothing in progress).
 */
export async function completeInProgressResponses(
  db: D1Database,
  respondentId: string,
): Promise<number> {
  const { results } = await db.prepare(COMPLETE_SQL).bind(respondentId).all<{ id: string }>();
  return results?.length ?? 0;
}

/** ?1 "sent"|"failed", ?2 the recipient (or NULL), ?3 the respondent. Every completed response of
 *  the request gets the same outcome: one email covers every guide. */
const MARK_COPY_EMAIL_SQL = `UPDATE interview_responses
   SET copy_email_status = ?1, copy_email_address = ?2, copy_email_at = datetime('now')
 WHERE respondent_id = ?3 AND status = 'complete'
 RETURNING id`;

/** The copy@1 send outcome: "sent" only when Resend accepted, "failed" otherwise. */
export interface CopyEmailOutcome {
  status: "sent" | "failed";
  address: string | null;
}

/** Persists the copy@1 outcome on every completed response of the respondent; returns rows changed. */
export async function markCopyEmailOutcome(
  db: D1Database,
  respondentId: string,
  outcome: CopyEmailOutcome,
): Promise<number> {
  const { results } = await db.prepare(MARK_COPY_EMAIL_SQL)
    .bind(outcome.status, outcome.address, respondentId).all<{ id: string }>();
  return results?.length ?? 0;
}

/**
 * EBATT-844 (#2716): the first accepted interview-chat turn marks the response it was written
 * against as `ai`, so the operator console's Responses row reads "AI interviewer". The
 * `mode = 'form'` guard makes the write idempotent and keeps an `operator_entry` row untouched: a
 * second call matches no row, returns false and does not rewrite `updated_at`. Binds ?1 the
 * response id; a `RETURNING id` row is the honest "did it change" answer (the A6 shape).
 */
const MARK_RESPONSE_AI_SQL = `UPDATE interview_responses
   SET mode = 'ai', updated_at = datetime('now')
 WHERE id = ?1 AND mode = 'form'
 RETURNING id`;

/** True when this call changed a `form` row to `ai`; false when the guard matched nothing. */
export async function markResponseAiMode(db: D1Database, responseId: string): Promise<boolean> {
  const { results } = await db.prepare(MARK_RESPONSE_AI_SQL).bind(responseId).all<{ id: string }>();
  return (results ?? []).length === 1;
}
