/**
 * Registration-survey reads (EBATT-723 Sprint 2, PRD §7.11; read order as amended by EBATT-833 /
 * plan decision D-2): the account's invitation marker FIRST (it is a property of the address, not
 * of a cohort), then the open cohort, then the respondent (so `answered` is always known), then the
 * gate. A `sent` invitation is `invited` and a `withdrawn` one is `do_not_recontact` (amendment A2),
 * whether or not a registration cohort is open. Withdrawal reuses IC_S7's batch, whose tombstone
 * keeps a registration respondent's account id (withdrawal.ts:59-69). Nothing here logs.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { getCohort } from "./cohort-queries";
import { listGateConfirmations } from "./gate-queries";
import { deriveGateState } from "./gate-rules";
import type { NeedsSurveyOfferReason } from "./needs-survey-bodies";
import type { SurveyAccount } from "./respondent-access";
import type { InterviewCohort } from "./types";
import type { InterviewCohortKind, InterviewRespondentSource, InterviewRespondentStatus } from "./vocab";
import { withdrawRespondent, type WithdrawOutcome } from "./withdrawal";

export interface SurveyRespondentRef { id: string; status: InterviewRespondentStatus }

export interface SurveyOfferState {
  offer: boolean;
  reason: NeedsSurveyOfferReason | null;
  cohort: InterviewCohort | null;
  respondent: SurveyRespondentRef | null;
}

export type SurveyWithdrawOutcome = WithdrawOutcome | { kind: "not_found" };

const OPEN_COHORT_SQL = `SELECT id FROM interview_cohorts WHERE kind = ?1 AND status = 'open'
 ORDER BY created_at DESC, rowid DESC LIMIT 1`;
/** One non-revoked invitation per address (migration 0100); `sent` sorts first as a belt (A2). */
const INVITATION_SQL = `SELECT status FROM interview_invitations
 WHERE email = ?1 AND status IN ('sent', 'withdrawn')
 ORDER BY (status = 'sent') DESC LIMIT 1`;
/** At most one row can exist (the write refuses a second); active sorts first regardless. */
const SURVEY_RESPONDENT_SQL = `SELECT id, status FROM interview_respondents
 WHERE source = ?1 AND (user_id = ?2 OR manufacturer_user_id = ?3)
 ORDER BY status = 'active' DESC, created_at DESC LIMIT 1`;

export function surveyCohortKind(account: SurveyAccount): InterviewCohortKind {
  return account.audience === "vendor" ? "registration_vendors" : "registration_users";
}

export function surveySource(account: SurveyAccount): InterviewRespondentSource {
  return account.audience === "vendor" ? "vendor_registration" : "user_registration";
}

/** [user_id, manufacturer_user_id] for the binds; the other side is NULL and matches nothing. */
export function surveyAccountIds(account: SurveyAccount): [string | null, string | null] {
  return account.audience === "vendor" ? [null, account.manufacturerUserId] : [account.userId, null];
}

export async function findSurveyRespondent(db: D1Database, account: SurveyAccount): Promise<SurveyRespondentRef | null> {
  const [userId, vendorId] = surveyAccountIds(account);
  const row = await db.prepare(SURVEY_RESPONDENT_SQL).bind(surveySource(account), userId, vendorId)
    .first<{ id: string; status: string }>();
  return row ? { id: row.id, status: row.status as InterviewRespondentStatus } : null;
}

export async function findOpenSurveyCohort(db: D1Database, account: SurveyAccount): Promise<InterviewCohort | null> {
  const row = await db.prepare(OPEN_COHORT_SQL).bind(surveyCohortKind(account)).first<{ id: string }>();
  return row ? getCohort(db, row.id) : null;
}

/** `sent` (an invitation) or `withdrawn` (a do-not-recontact marker); any other status is null. */
async function invitationMarker(db: D1Database, email: string): Promise<"sent" | "withdrawn" | null> {
  const row = await db.prepare(INVITATION_SQL).bind(email).first<{ status: string }>();
  if (row === null) return null;
  return row.status === "sent" || row.status === "withdrawn" ? row.status : null;
}

/** SPEC §2 decision 3 with D-2's read order and A2's reason split; the first match wins. */
export async function surveyOfferState(db: D1Database, account: SurveyAccount): Promise<SurveyOfferState> {
  const marker = await invitationMarker(db, account.email);
  const cohort = await findOpenSurveyCohort(db, account);
  const respondent = await findSurveyRespondent(db, account);
  const closed = (reason: NeedsSurveyOfferReason): SurveyOfferState =>
    ({ offer: false, reason, cohort, respondent });
  if (marker === "sent") return closed("invited");
  if (marker === "withdrawn") return closed("do_not_recontact");
  if (cohort === null) return closed("no_open_cohort");
  if (respondent?.status === "active") return closed("already_answered");
  if (respondent?.status === "withdrawn") return closed("withdrawn");
  const gate = deriveGateState(cohort.guideId, await listGateConfirmations(db, cohort.id));
  if (!gate.confirmed) return closed("gate_unconfirmed");
  return { offer: true, reason: null, cohort, respondent };
}

/** IC_S7's batch on the account's ACTIVE survey respondent; a tombstone or no row is not_found. */
export async function withdrawSurvey(db: D1Database, account: SurveyAccount): Promise<SurveyWithdrawOutcome> {
  const respondent = await findSurveyRespondent(db, account);
  if (respondent === null || respondent.status !== "active") return { kind: "not_found" };
  return withdrawRespondent(db, { id: respondent.id, invitationId: null, status: respondent.status });
}
