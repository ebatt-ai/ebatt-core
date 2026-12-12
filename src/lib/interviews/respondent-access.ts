/**
 * Respondent identity for the interview routes (EBATT-713 Sprint 1, PRD §7.5 step 2, owner decision
 * S-8; ADR-061 decision 4). The respondent is the signed-in session user whose email, trimmed and
 * lower-cased by the caller, exactly matches an `interview_invitations` row whose status is `sent`.
 * No token, and no respondent, response or invitation id is accepted from the URL or body.
 *
 * `draft`, `sending`, `send_failed`, `revoked` and `withdrawn` are no match: a withdrawn row keeps
 * its address as a do-not-recontact marker, a revoked one loses access (migration 0100's partial
 * unique index `idx_interview_invitations_live` allows at most one non-revoked row per address, so
 * `LIMIT 1` is a belt, not the selector). A withdrawn row is still no match for access, but the miss
 * path reports it (`findWithdrawnInvitation`, EBATT-742) so the page can say the respondent withdrew.
 *
 * The one write is the `interview_respondents` upsert. Amendment A4 keeps live state inside the
 * statement: the `INSERT … SELECT` reads the invitation row only while `status = 'sent'`, so a
 * revoked or withdrawn invitation writes nothing, and the `DO UPDATE` is limited to an `active`
 * respondent row, so a withdrawn respondent keeps its statement. Profile columns come from the
 * invitation (`email`, `person_name`, `channel_role`, `cohort_id`), never from the caller's body.
 * IC_S16 (EBATT-723) adds the survey's vendor branch: resolveSurveyAccount, below.
 */
import type { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import type { NeedsSurveyAudience } from "./needs-survey-bodies";
import type { InterviewRouteEnv } from "./route-context";
import type { InterviewInvitation } from "./types";
import type { InterviewSector } from "./vocab";

/** The account a registration-survey call acts for. `email` is trimmed and lower-cased. */
export type SurveyAccount =
  | { audience: "user"; userId: string; email: string }
  | { audience: "vendor"; manufacturerUserId: string; email: string };

export type SurveyAccountOutcome =
  | { kind: "account"; account: SurveyAccount }
  | { kind: "refused"; status: number; code: "signed_out" | "session_required"; message: string };

/**
 * One identity pool per call (EBATT-723 SPEC §2 decision 2). "vendor" reads only the manufacturer
 * cookie (authenticateManufacturerRequest, imported; src/lib/manufacturer-auth/ is frozen); "user"
 * reads only the ebatt session and refuses an API key, as respondent-route.ts:65-72 does.
 */
export async function resolveSurveyAccount(
  request: NextRequest, env: InterviewRouteEnv, audience: NeedsSurveyAudience,
): Promise<SurveyAccountOutcome> {
  if (audience === "vendor") {
    const vendor = await authenticateManufacturerRequest(request, env);
    if (!vendor.success) {
      return { kind: "refused", status: 401, code: "signed_out", message: "Sign in to the manufacturer portal" };
    }
    const { manufacturerUserId, email } = vendor.context;
    return { kind: "account", account: { audience, manufacturerUserId, email: email.trim().toLowerCase() } };
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return { kind: "refused", status: auth.status, code: "signed_out", message: auth.error };
  if (auth.context.authMethod !== "session") {
    return { kind: "refused", status: 401, code: "session_required", message: "The survey accepts a signed-in session only" };
  }
  return { kind: "account", account: { audience, userId: auth.context.userId, email: auth.context.email.trim().toLowerCase() } };
}

/** The invitation fields a respondent route needs; never the gate or send columns (amendment A9). */
export type RespondentInvitation =
  Pick<
    InterviewInvitation,
    "id" | "cohortId" | "personName" | "organisationName" | "channelRole" | "firstOpenedAt"
  >
  & { email: string };

/** What a later visit may learn about the address's withdrawn invitation (EBATT-742, A-2, A-4). */
export interface WithdrawnInvitation {
  /** The tombstone's `withdrawn_at`; null when the withdrawal came before consent (no respondent row). */
  withdrawnAt: string | null;
  /** `interview_artefacts` rows still `delete_pending` for that respondent; 0 with no respondent row. */
  artefactsPendingDeletion: number;
}

/** The profile a respondent states at `POST /me`, plus the identity the route resolved. */
export interface RespondentStart {
  invitation: RespondentInvitation;
  userId: string;
  sectors: InterviewSector[];
  sectorOther: string | null;
  /** The body's value, else the invitation's. */
  organisationName: string | null;
  roleTitle: string | null;
  country: string | null;
}

/** An `interview_invitations` row as the lookup returns it. */
interface InvitationRow {
  id: string;
  cohort_id: string;
  email: string;
  person_name: string | null;
  organisation_name: string | null;
  channel_role: string;
  first_opened_at: string | null;
}

/** Served by `idx_interview_invitations_email (email, status)` (migration 0100:64). */
const FIND_SENT_SQL = `SELECT id, cohort_id, email, person_name, organisation_name, channel_role, first_opened_at
  FROM interview_invitations WHERE email = ?1 AND status = 'sent' LIMIT 1`;

/** A no-op once `first_opened_at` is stamped: the first matched read wins, never a later one. */
const MARK_OPENED_SQL = `UPDATE interview_invitations
   SET first_opened_at = datetime('now'), updated_at = datetime('now')
 WHERE id = ?1 AND first_opened_at IS NULL`;

/**
 * The guarded upsert (amendment A4). Binds: ?1 the new id, ?2 user id, ?3 organisation name,
 * ?4 role title, ?5 country, ?6 sectors JSON, ?7 sector other, ?8 invitation id.
 */
const UPSERT_RESPONDENT_SQL = `INSERT INTO interview_respondents
  (id, invitation_id, cohort_id, source, user_id, email, person_name, organisation_name,
   role_title, channel_role, country, sectors_json, sector_other)
SELECT ?1, i.id, i.cohort_id, 'invitation', ?2, i.email, i.person_name, ?3,
       ?4, i.channel_role, ?5, ?6, ?7
  FROM interview_invitations i
 WHERE i.id = ?8 AND i.status = 'sent'
ON CONFLICT(invitation_id) WHERE invitation_id IS NOT NULL DO UPDATE SET
  user_id = excluded.user_id, organisation_name = excluded.organisation_name,
  role_title = excluded.role_title, country = excluded.country,
  sectors_json = excluded.sectors_json, sector_other = excluded.sector_other,
  updated_at = datetime('now')
WHERE interview_respondents.status = 'active'`;

/** Row → invitation, the `toInvitation` shape (invitation-queries.ts:49-59): cast, never parsed. */
function toRespondentInvitation(row: InvitationRow): RespondentInvitation {
  return {
    id: row.id,
    cohortId: row.cohort_id,
    email: row.email,
    personName: row.person_name,
    organisationName: row.organisation_name,
    channelRole: row.channel_role as RespondentInvitation["channelRole"],
    firstOpenedAt: row.first_opened_at,
  };
}

/**
 * The `sent` invitation for this address, or null. `email` is the caller's, already trimmed and
 * lower-cased; the match is exact because invitations store the address lower-cased at write.
 */
export async function findSentInvitation(
  db: D1Database,
  email: string,
): Promise<RespondentInvitation | null> {
  const row = await db.prepare(FIND_SENT_SQL).bind(email).first<InvitationRow>();
  return row ? toRespondentInvitation(row) : null;
}

/**
 * EBATT-742 (A9(g), A-2, plan Decision point 2): the address's `withdrawn` invitation, its tombstone
 * stamp and its pending files. Same index as FIND_SENT_SQL. The LEFT JOIN keeps a withdrawal before
 * consent (no respondent row), whose correlated count is 0 because `r.id` is NULL. A revoked
 * invitation, or one whose contact the operator erased (`email = NULL`), matches nothing.
 */
const FIND_WITHDRAWN_SQL = `SELECT r.withdrawn_at AS withdrawn_at,
       (SELECT COUNT(*) FROM interview_artefacts a
         WHERE a.respondent_id = r.id AND a.status = 'delete_pending') AS pending
  FROM interview_invitations i
  LEFT JOIN interview_respondents r ON r.invitation_id = i.id
 WHERE i.email = ?1 AND i.status = 'withdrawn' LIMIT 1`;

/** The withdrawn invitation for this address, or null. `email` as for `findSentInvitation`. */
export async function findWithdrawnInvitation(
  db: D1Database,
  email: string,
): Promise<WithdrawnInvitation | null> {
  const row = await db.prepare(FIND_WITHDRAWN_SQL).bind(email)
    .first<{ withdrawn_at: string | null; pending: number }>();
  if (row === null) return null;
  return { withdrawnAt: row.withdrawn_at, artefactsPendingDeletion: row.pending };
}

/** Sets `first_opened_at` once; a no-op on every later call. */
export async function markInvitationOpened(db: D1Database, invitationId: string): Promise<void> {
  await db.prepare(MARK_OPENED_SQL).bind(invitationId).run();
}

/**
 * The respondent upsert as an unexecuted statement, so `startResponses` (Sprint 2) can put it in
 * one `db.batch` with the consent and response writes. One row for an active invitation, none for a
 * withdrawn respondent or a revoked/withdrawn invitation.
 */
export function upsertRespondentStatement(
  db: D1Database,
  start: RespondentStart,
): D1PreparedStatement {
  return db.prepare(UPSERT_RESPONDENT_SQL).bind(
    `irsp_${crypto.randomUUID()}`,
    start.userId,
    start.organisationName,
    start.roleTitle,
    start.country,
    JSON.stringify(start.sectors),
    start.sectorOther,
    start.invitation.id,
  );
}
