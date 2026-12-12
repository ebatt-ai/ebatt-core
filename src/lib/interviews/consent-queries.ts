/**
 * Consent reads and renewal statements (EBATT-713 Sprint 2, SPEC §4.3, PRD §7.5, §7.2). The store is
 * append-only (`migrations/0100_interview-capture-core.sql:91-101`): accepting a notice inserts a
 * row, and a renewal first sets `superseded_at` on every unsuperseded row of the respondent. This
 * path records `method 'self'` with `recorded_by NULL`; `operator_attested` belongs to the operator
 * routes (IC_S9).
 *
 * Amendment A4 lives in the INSERT: it reads the respondent row only while the respondent is
 * `active` and its invitation is still `sent`, so a revocation or withdrawal between the lookup and
 * the batch writes no consent. The supersede `UPDATE` is deliberately UNGUARDED — that is what makes
 * A4's reload rule work: after a revocation the batch supersedes the old row, the guarded INSERT
 * writes nothing, the reload finds no live consent, and the route answers 404 `invitation_not_found`
 * instead of 201 with nothing stored (plan Sprint 2, "Drift and adaptation"). Do not add a
 * live-state guard to it.
 *
 * `getCurrentConsent` orders `accepted_at DESC, rowid DESC`: a renewal can share the first row's
 * `datetime('now')` second, so `rowid` is the tie-break (the `gate-queries.ts:69` pattern).
 */
import type { D1Database, D1PreparedStatement } from "@/lib/cloudflare-types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "./content/consent-texts";
import type { InterviewConsent } from "./response-types";
import {
  INTERVIEW_CONSENT_MODES,
  type InterviewConsentMethod,
  type InterviewConsentMode,
  type InterviewNoticeGivenMethod,
} from "./vocab";

/** Form and file upload (EBATT-727); IC_S14/IC_S15 add ai when the cohort enables it (Claim ↔ Effect, PRD §6). */
export const RESPONDENT_MODES_ON_OFFER: readonly InterviewConsentMode[] = ["form", "upload"];

/** An `interview_consents` row as these statements return it. */
interface ConsentRow {
  id: string;
  respondent_id: string;
  consent_text_version: string;
  modes_json: string;
  method: string;
  recorded_by: string | null;
  accepted_at: string;
  superseded_at: string | null;
  notice_given_method: string | null;
  notice_given_at: string | null;
}

/** Served by `idx_interview_consents_respondent (respondent_id, accepted_at)` (migration 0100:101). */
const CURRENT_CONSENT_SQL = `SELECT id, respondent_id, consent_text_version, modes_json, method,
       recorded_by, accepted_at, superseded_at, notice_given_method, notice_given_at
  FROM interview_consents
 WHERE respondent_id = ?1 AND superseded_at IS NULL
 ORDER BY accepted_at DESC, rowid DESC LIMIT 1`;

/** First of the renewal pair: ?1 invitation id. Unguarded on purpose — see the module header. */
const SUPERSEDE_SQL = `UPDATE interview_consents SET superseded_at = datetime('now')
 WHERE respondent_id = (SELECT id FROM interview_respondents WHERE invitation_id = ?1)
   AND superseded_at IS NULL`;

/**
 * Second of the renewal pair (amendment A4): binds ?1 the new id, ?2 the active consent-text
 * version, ?3 the modes JSON, ?4 the invitation id. Writes nothing once the respondent is withdrawn
 * or the invitation is no longer `sent`.
 */
const INSERT_CONSENT_SQL = `INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
SELECT ?1, r.id, ?2, ?3, 'self'
  FROM interview_respondents r
  JOIN interview_invitations i ON i.id = r.invitation_id
 WHERE r.invitation_id = ?4 AND r.status = 'active' AND i.status = 'sent'`;

/** Keeps only vocabulary members; a malformed value reads as "no modes", never a 500. */
function parseModes(json: string): InterviewConsentMode[] {
  try {
    const value: unknown = JSON.parse(json);
    const modes = INTERVIEW_CONSENT_MODES as readonly string[];
    return Array.isArray(value) ? value.filter((v): v is InterviewConsentMode => typeof v === "string" && modes.includes(v)) : [];
  } catch (error) {
    void error;
    return [];
  }
}

/** Row → record, the `toConfirmation` shape (gate-queries.ts:60-67): vocab columns cast. */
function toConsent(row: ConsentRow): InterviewConsent {
  return {
    id: row.id,
    respondentId: row.respondent_id,
    consentTextVersion: row.consent_text_version,
    modes: parseModes(row.modes_json),
    method: row.method as InterviewConsentMethod,
    recordedBy: row.recorded_by,
    acceptedAt: row.accepted_at,
    supersededAt: row.superseded_at,
    noticeGivenMethod: row.notice_given_method as InterviewNoticeGivenMethod | null,
    noticeGivenAt: row.notice_given_at,
  };
}

/** The newest unsuperseded row of the respondent, any version, or null when none is live. */
export async function getCurrentConsent(
  db: D1Database,
  respondentId: string,
): Promise<InterviewConsent | null> {
  const row = await db.prepare(CURRENT_CONSENT_SQL).bind(respondentId).first<ConsentRow>();
  return row ? toConsent(row) : null;
}

/** True when the row is unsuperseded and cites the active consent-text version. Pure, no `db`. */
export function isConsentCurrent(consent: InterviewConsent | null): boolean {
  return consent !== null
    && consent.supersededAt === null
    && consent.consentTextVersion === INTERVIEW_ACTIVE_CONSENT_VERSION;
}

/**
 * Supersede every live row of the invitation's respondent, then insert the new one (order matters,
 * and the caller puts both in the same `db.batch`). `modes` is stored as given; the route has
 * already refused anything outside `RESPONDENT_MODES_ON_OFFER`.
 */
export function renewConsentStatements(
  db: D1Database,
  invitationId: string,
  modes: readonly InterviewConsentMode[],
): D1PreparedStatement[] {
  return [
    db.prepare(SUPERSEDE_SQL).bind(invitationId),
    db.prepare(INSERT_CONSENT_SQL).bind(
      `icons_${crypto.randomUUID()}`,
      INTERVIEW_ACTIVE_CONSENT_VERSION,
      JSON.stringify(modes),
      invitationId,
    ),
  ];
}
