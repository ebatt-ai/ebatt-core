/**
 * EBATT-740 (ic-e2e P07): fixtures for the registration needs-survey journey (J7). Ids are fixed
 * and this spec's own; every address is `ns740-*@e2e.invalid` (PRD E-1). Seed and cleanup delete by
 * id only, children first, never LIKE. The vendor rows mirror scripts/verify-interview-needs-survey.ts
 * (manufacturers -> manufacturer_users -> manufacturer_sessions).
 *
 * A separate module rather than an edit to P01's `fixtures.ts`: operator amendment 1 freezes that
 * file while P02-P06 build concurrently.
 */
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../../../src/lib/interviews/content/gate-checklists";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";

export type SurveyRow = Record<string, unknown>;

/** Fixed ids for this spec; every address is `ns740-*@e2e.invalid` (PRD E-1). */
export const SURVEY = {
  user: { id: "e2e-ns740-u1", email: "ns740-u1@e2e.invalid", sessionId: "e2e-ns740-u1-session" },
  lateUser: { id: "e2e-ns740-u2", email: "ns740-u2@e2e.invalid", sessionId: "e2e-ns740-u2-session" },
  vendor: { id: "e2e-ns740-v1", email: "ns740-v1@e2e.invalid", sessionId: "e2e-ns740-v1-session" },
  manufacturerId: 740001,
  userCohortId: "icoh_e2e_ns740u",
  vendorCohortId: "icoh_e2e_ns740v",
  userConfirmationId: "igc_e2e_ns740u",
  vendorConfirmationId: "igc_e2e_ns740v",
} as const;

const SESSION_EXPIRES_AT = "2099-01-01T00:00:00.000Z";
const SESSION_LAST_ACCESSED = "2026-01-01 00:00:00";
/** manufacturer_sessions.expires_at is epoch seconds (2100-01-01), as the RA-723 probe seeds it. */
const MFR_SESSION_EXPIRES_EPOCH = 4102444800;
const NS_GATE_ITEMS_JSON = '["G-1","G-2"]';
const MANUFACTURER_NAME = "E2E ns740 Synthetic Manufacturer";
const USER_COHORT_NAME = "E2E ns740 user cohort";
const VENDOR_COHORT_NAME = "E2E ns740 vendor cohort";
const COHORT_IDS = [SURVEY.userCohortId, SURVEY.vendorCohortId];
const CONFIRMATION_IDS = [SURVEY.userConfirmationId, SURVEY.vendorConfirmationId];
const USER_IDS = [SURVEY.user.id, SURVEY.lateUser.id];

const list = (values: readonly string[]): string => values.map(sqlLit).join(", ");

const OUR_RESPONDENTS = `SELECT id FROM interview_respondents
 WHERE source IN ('user_registration', 'vendor_registration')
   AND (user_id IN (${list(USER_IDS)}) OR manufacturer_user_id = ${sqlLit(SURVEY.vendor.id)})`;
const OUR_RESPONSES = `SELECT id FROM interview_responses WHERE respondent_id IN (${OUR_RESPONDENTS})`;

function count(sql: string): number {
  return Number(runSqlite(sql)[0]?.n ?? 0);
}

/** Open registration cohorts this spec did not seed: the open-cohort lookup must read ours. */
export function foreignOpenRegistrationCohorts(): number {
  return count(`SELECT COUNT(*) AS n FROM interview_cohorts
  WHERE kind IN ('registration_users', 'registration_vendors') AND status = 'open'
    AND id NOT IN (${list(COHORT_IDS)})`);
}

function userValues(id: string, email: string, lastName: string): string {
  return `(${sqlLit(id)}, ${sqlLit(email)}, 1, 'e2e.invalid', 'business', 'E2E',
    ${sqlLit(lastName)}, 'active', 'ebatt', 'user')`;
}

function sessionValues(sessionId: string, userId: string): string {
  return `(${sqlLit(sessionId)}, ${sqlLit(userId)}, 'ebatt',
    ${sqlLit(SESSION_EXPIRES_AT)}, ${sqlLit(SESSION_LAST_ACCESSED)}, 1)`;
}

/** users -> user_sessions for both signed-in users (the column list of the P01 fixtures). */
function accountStatements(): string[] {
  return [
    `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userValues(SURVEY.user.id, SURVEY.user.email, "ns740u1")},
  ${userValues(SURVEY.lateUser.id, SURVEY.lateUser.email, "ns740u2")};`,
    `INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionValues(SURVEY.user.sessionId, SURVEY.user.id)},
  ${sessionValues(SURVEY.lateUser.sessionId, SURVEY.lateUser.id)};`,
  ];
}

/** The manufacturer portal account (A8 vendor writes): the RA-723 probe's seed columns. */
function vendorStatements(): string[] {
  return [
    `INSERT INTO manufacturers (id, name)
VALUES (${SURVEY.manufacturerId}, ${sqlLit(MANUFACTURER_NAME)});`,
    `INSERT INTO manufacturer_users
  (id, manufacturer_id, email, role, email_verified, account_status)
VALUES (${sqlLit(SURVEY.vendor.id)}, ${SURVEY.manufacturerId}, ${sqlLit(SURVEY.vendor.email)},
        'admin', 1, 'active');`,
    `INSERT INTO manufacturer_sessions (id, manufacturer_user_id, expires_at, is_active)
VALUES (${sqlLit(SURVEY.vendor.sessionId)}, ${sqlLit(SURVEY.vendor.id)},
        ${MFR_SESSION_EXPIRES_EPOCH}, 1);`,
  ];
}

/** Two open NS registration cohorts; `created_at` is explicit (amendment 6) so they win the newest-open lookup. */
function cohortStatement(): string {
  return `INSERT INTO interview_cohorts
  (id, kind, guide_id, name, ai_enabled, status, created_by, created_at)
VALUES
  (${sqlLit(SURVEY.userCohortId)}, 'registration_users', 'NS', ${sqlLit(USER_COHORT_NAME)},
   0, 'open', ${sqlLit(SURVEY.user.id)}, datetime('now')),
  (${sqlLit(SURVEY.vendorCohortId)}, 'registration_vendors', 'NS', ${sqlLit(VENDOR_COHORT_NAME)},
   0, 'open', ${sqlLit(SURVEY.user.id)}, datetime('now'));`;
}

/** One current NS gate confirmation per cohort (the probe's `seedConfirmation` shape). */
function confirmationStatement(): string {
  return `INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES
  (${sqlLit(SURVEY.userConfirmationId)}, ${sqlLit(SURVEY.userCohortId)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.NS.version)},
   ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit(NS_GATE_ITEMS_JSON)}, ${sqlLit(SURVEY.user.id)}),
  (${sqlLit(SURVEY.vendorConfirmationId)}, ${sqlLit(SURVEY.vendorCohortId)},
   ${sqlLit(INTERVIEW_GATE_CHECKLISTS.NS.version)},
   ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
   ${sqlLit(NS_GATE_ITEMS_JSON)}, ${sqlLit(SURVEY.user.id)});`;
}

/** Cleans up first, then seeds both accounts, the vendor chain, both cohorts and their confirmations. */
export function seedSurveyRun(): void {
  cleanupSurveyRun();
  const statements = [
    ...accountStatements(),
    ...vendorStatements(),
    cohortStatement(),
    confirmationStatement(),
  ];
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;\n${statements.join("\n")}`);
}

/** Deletes by exact id (or source plus exact account id), children first, never LIKE. */
export function cleanupSurveyRun(): void {
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_answers WHERE response_id IN (${OUR_RESPONSES});
DELETE FROM interview_messages WHERE response_id IN (${OUR_RESPONSES});
DELETE FROM interview_responses WHERE respondent_id IN (${OUR_RESPONDENTS});
DELETE FROM interview_consents WHERE respondent_id IN (${OUR_RESPONDENTS});
DELETE FROM interview_respondents WHERE id IN (${OUR_RESPONDENTS});
DELETE FROM interview_gate_confirmations WHERE id IN (${list(CONFIRMATION_IDS)});
DELETE FROM interview_cohorts WHERE id IN (${list(COHORT_IDS)});
DELETE FROM manufacturer_sessions WHERE id = ${sqlLit(SURVEY.vendor.sessionId)};
DELETE FROM manufacturer_users WHERE id = ${sqlLit(SURVEY.vendor.id)};
DELETE FROM manufacturers WHERE id = ${SURVEY.manufacturerId};
DELETE FROM user_sessions WHERE id IN (${list([SURVEY.user.sessionId, SURVEY.lateUser.sessionId])});
DELETE FROM users WHERE id IN (${list(USER_IDS)});`);
}

/** The operator closes the user cohort (J7e); the offer becomes no_open_cohort. */
export function closeUserCohort(): void {
  runSqlite(`UPDATE interview_cohorts SET status = 'closed' WHERE id = ${sqlLit(SURVEY.userCohortId)}`);
}

/** The operator withdraws an invitation (the do-not-recontact marker); the offer becomes do_not_recontact. */
export function withdrawInvitation(invitationId: string): void {
  runSqlite(`UPDATE interview_invitations SET status = 'withdrawn', updated_at = datetime('now')
 WHERE id = ${sqlLit(invitationId)} AND status = 'sent'`);
}

export function surveyRespondent(column: "user_id" | "manufacturer_user_id", id: string): SurveyRow | null {
  return runSqlite(`SELECT id, source, status, user_id, manufacturer_user_id, invitation_id, email
  FROM interview_respondents
 WHERE source IN ('user_registration', 'vendor_registration') AND ${column} = ${sqlLit(id)}`)[0] ?? null;
}

export function surveyChildCounts(respondentId: string): { answers: number; responses: number; consents: number } {
  const responses = `SELECT id FROM interview_responses WHERE respondent_id = ${sqlLit(respondentId)}`;
  return {
    answers: count(`SELECT COUNT(*) AS n FROM interview_answers WHERE response_id IN (${responses})`),
    responses: count(`SELECT COUNT(*) AS n FROM interview_responses WHERE respondent_id = ${sqlLit(respondentId)}`),
    consents: count(`SELECT COUNT(*) AS n FROM interview_consents WHERE respondent_id = ${sqlLit(respondentId)}`),
  };
}

export function invitationFirstOpenedAt(invitationId: string): unknown {
  return runSqlite(`SELECT first_opened_at FROM interview_invitations WHERE id = ${sqlLit(invitationId)}`)[0]
    ?.first_opened_at;
}
