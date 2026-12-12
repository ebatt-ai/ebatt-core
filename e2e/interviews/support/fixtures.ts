import { SESSION_CONFIG } from "../../../src/lib/auth/types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../../src/lib/interviews/content/consent-texts";
import { INTERVIEW_GATE_CHECKLISTS } from "../../../src/lib/interviews/content/gate-checklists";
import { runSqlite } from "../../../scripts/lib/local-d1-sqlite";
import { sqlLit } from "../../../scripts/lib/probe-sql";

/** Lower-case letters and digits, 3-24 chars: becomes part of every id and address. */
export const RUN_ID_PATTERN = /^[a-z0-9]{3,24}$/;

export interface SeededUser {
  userId: string;
  email: string; // `<role>-<runId>@e2e.invalid` (PRD E-1)
  sessionId: string;
}

export interface InterviewRunIds {
  runId: string;
  admin: SeededUser; // users.role 'admin' + org_ebatt membership: passes requirePlatformRole(…, "admin")
  superAdmin: SeededUser; // users.role 'super_admin' + org_ebatt membership: may confirm the gate
  respondent: SeededUser; // users.role 'user', no membership; email = the invitation address
  cohortId: string;
  cohortName: string;
  confirmationId: string;
  invitationId: string;
}

export interface SeedOptions {
  /** 'confirmed' inserts a current A4 gate confirmation by the super_admin. */
  gate: "confirmed" | "unconfirmed";
  /** 'sent' mirrors the shipped specs' seeded invitation (status, gate id, sent_at); 'none' seeds no invitation. */
  invitation: "draft" | "sent" | "none";
}

/** The A4 items the console spec's confirmation ticks; the gate predicate does not read this column. */
const GATE_ITEMS_JSON = '["G-1","G-2","G-3","G-4"]';
const SESSION_EXPIRES_AT = "2099-01-01T00:00:00.000Z";
const SESSION_LAST_ACCESSED = "2026-01-01 00:00:00";

function seededUser(runId: string, role: string, emailPrefix: string): SeededUser {
  return {
    userId: `e2e-${runId}-${role}`,
    email: `${emailPrefix}-${runId}@e2e.invalid`,
    sessionId: `e2e-${runId}-${role}-session`,
  };
}

/** Derives every id and address from `runId`; throws on a runId outside RUN_ID_PATTERN. */
export function interviewRunIds(runId: string): InterviewRunIds {
  if (!RUN_ID_PATTERN.test(runId)) {
    throw new Error(`interviewRunIds: "${runId}" does not match ${String(RUN_ID_PATTERN)}`);
  }
  return {
    runId,
    admin: seededUser(runId, "admin", "admin"),
    superAdmin: seededUser(runId, "super", "superadmin"),
    respondent: seededUser(runId, "resp", "respondent"),
    cohortId: `icoh_e2e_${runId}`,
    cohortName: `E2E cohort ${runId}`,
    confirmationId: `igc_e2e_${runId}`,
    invitationId: `iinv_e2e_${runId}`,
  };
}

function userValues(user: SeededUser, role: string, lastName: string): string {
  return `(${sqlLit(user.userId)}, ${sqlLit(user.email)}, 1, 'e2e.invalid', 'business', 'E2E',
    ${sqlLit(lastName)}, 'active', 'ebatt', ${sqlLit(role)})`;
}

function sessionValues(user: SeededUser): string {
  return `(${sqlLit(user.sessionId)}, ${sqlLit(user.userId)}, 'ebatt',
    ${sqlLit(SESSION_EXPIRES_AT)}, ${sqlLit(SESSION_LAST_ACCESSED)}, 1)`;
}

function membershipValues(user: SeededUser): string {
  return `(${sqlLit(user.userId)}, 'org_ebatt', 'owner', 'operator')`;
}

function confirmationInsert(ids: InterviewRunIds): string {
  return `INSERT INTO interview_gate_confirmations
  (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
VALUES (${sqlLit(ids.confirmationId)}, ${sqlLit(ids.cohortId)},
        ${sqlLit(INTERVIEW_GATE_CHECKLISTS.A4.version)},
        ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)},
        ${sqlLit(GATE_ITEMS_JSON)}, ${sqlLit(ids.superAdmin.userId)});`;
}

function invitationInsert(ids: InterviewRunIds, status: "draft" | "sent"): string {
  const gateId = status === "sent" ? sqlLit(ids.confirmationId) : "NULL";
  const sentAt = status === "sent" ? "datetime('now')" : "NULL";
  return `INSERT INTO interview_invitations
  (id, cohort_id, email, person_name, organisation_name, channel_role, status,
   gate_confirmation_id, sent_at, created_by)
VALUES (${sqlLit(ids.invitationId)}, ${sqlLit(ids.cohortId)}, ${sqlLit(ids.respondent.email)},
        'E2E Respondent', 'E2E Org', 'installer', ${sqlLit(status)},
        ${gateId}, ${sentAt}, ${sqlLit(ids.admin.userId)});`;
}

/** Cleans up first, then inserts users, sessions, memberships, one open invited A4 cohort and the options' rows. */
export function seedInterviewRun(ids: InterviewRunIds, options: SeedOptions): void {
  if (options.gate === "unconfirmed" && options.invitation === "sent") {
    throw new Error("seedInterviewRun: a 'sent' invitation needs gate: 'confirmed'");
  }
  cleanupInterviewRun(ids);
  const statements = [
    `INSERT INTO users
  (id, email, email_verified, email_domain, domain_type, first_name, last_name,
   account_status, tenant_id, role)
VALUES
  ${userValues(ids.admin, "admin", "Admin")},
  ${userValues(ids.superAdmin, "super_admin", "Super")},
  ${userValues(ids.respondent, "user", "Respondent")};`,
    `INSERT INTO user_sessions (id, user_id, tenant_id, expires_at, last_accessed, is_active)
VALUES
  ${sessionValues(ids.admin)},
  ${sessionValues(ids.superAdmin)},
  ${sessionValues(ids.respondent)};`,
    `INSERT OR REPLACE INTO memberships (user_id, org_id, role, source)
VALUES
  ${membershipValues(ids.admin)},
  ${membershipValues(ids.superAdmin)};`,
    `INSERT INTO interview_cohorts (id, kind, guide_id, name, ai_enabled, status, created_by)
VALUES (${sqlLit(ids.cohortId)}, 'invited', 'A4', ${sqlLit(ids.cohortName)}, 0, 'open',
        ${sqlLit(ids.admin.userId)});`,
  ];
  if (options.gate === "confirmed") statements.push(confirmationInsert(ids));
  if (options.invitation !== "none") statements.push(invitationInsert(ids, options.invitation));
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;\n${statements.join("\n")}`);
}

/** Inserts the current A4 gate confirmation (checklist and consent versions from the shipped content modules). */
export function confirmGate(ids: InterviewRunIds): void {
  runSqlite(confirmationInsert(ids));
}

/**
 * Deletes by id only, children first, never LIKE: verdicts, reviews, messages, answers, artefacts
 * (D1 rows only — R2 objects are the caller's, P04), responses, consents, respondents of this
 * cohort; then the invitation, gate confirmations, cohort, memberships, sessions and users.
 */
export function cleanupInterviewRun(ids: InterviewRunIds): void {
  const responses = `SELECT id FROM interview_responses WHERE respondent_id IN (${respondents(ids)})`;
  const users = [ids.admin.userId, ids.superAdmin.userId, ids.respondent.userId];
  const sessions = [ids.admin.sessionId, ids.superAdmin.sessionId, ids.respondent.sessionId];
  runSqlite(`PRAGMA defer_foreign_keys = TRUE;
DELETE FROM interview_verdicts WHERE response_id IN (${responses});
DELETE FROM interview_reviews WHERE response_id IN (${responses});
DELETE FROM interview_answers WHERE response_id IN (${responses});
DELETE FROM interview_messages WHERE response_id IN (${responses});
DELETE FROM interview_artefacts WHERE respondent_id IN (${respondents(ids)});
DELETE FROM interview_responses WHERE respondent_id IN (${respondents(ids)});
DELETE FROM interview_consents WHERE respondent_id IN (${respondents(ids)});
DELETE FROM interview_respondents WHERE cohort_id = ${sqlLit(ids.cohortId)};
DELETE FROM interview_invitations WHERE cohort_id = ${sqlLit(ids.cohortId)};
DELETE FROM interview_gate_confirmations WHERE cohort_id = ${sqlLit(ids.cohortId)};
DELETE FROM interview_cohorts WHERE id = ${sqlLit(ids.cohortId)};
DELETE FROM memberships WHERE user_id IN (${users.map(sqlLit).join(", ")});
DELETE FROM user_sessions WHERE id IN (${sessions.map(sqlLit).join(", ")});
DELETE FROM users WHERE id IN (${users.map(sqlLit).join(", ")});`);
}

function respondents(ids: InterviewRunIds): string {
  return `SELECT id FROM interview_respondents WHERE cohort_id = ${sqlLit(ids.cohortId)}`;
}

/** The cookie Playwright's context.addCookies needs for a seeded session (E-2). */
export function sessionCookie(sessionId: string, baseURL: string): { name: string; value: string; url: string } {
  return { name: SESSION_CONFIG.COOKIE_NAME, value: sessionId, url: baseURL };
}

/** `interview_invitations.status` for one id, or null when the row is absent. */
export function invitationStatus(invitationId: string): string | null {
  const rows = runSqlite(`SELECT status FROM interview_invitations WHERE id = ${sqlLit(invitationId)}`);
  const status = rows[0]?.status;
  return typeof status === "string" ? status : null;
}
