/**
 * EBATT-849 Sprint 2 (SPEC §A1/A2, plan §13.2): the evaluation harness's in-memory D1 and seed chain.
 *
 * `createEvalDb` opens `node:sqlite` in memory, enables foreign keys and applies exactly the
 * migrations `src/__tests__/interviews/ai/turn.test.ts` applies. `EVAL_MIGRATIONS` is the one list;
 * `seed.test.ts` pins it to that test and to the `migrations/` filenames so a renumber or a new
 * dependency cannot silently diverge.
 *
 * `seedChain` writes one cohort → gate → invitation → respondent → response → consent chain through
 * the open handle, every text value quoted by `sqlLit`. The chain satisfies the `appendMessage`
 * guard Sprint 3 needs (invitation `sent`, respondent `active`, response `in_progress`) and gives
 * `loadRespondentState` a current consent, so the real reader can be used instead of a mock.
 */
import { openSqlite, type SqliteDb } from "../lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "../../src/__tests__/interviews/helpers/sqlite-d1";
import { sqlLit } from "../lib/probe-sql";
import type { D1Database } from "../../src/lib/cloudflare-types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "../../src/lib/interviews/content/consent-texts";
import type { RespondentInvitation } from "../../src/lib/interviews/respondent-access";
import type { EvalScript } from "./types";

/**
 * The migrations this harness applies: the same list `turn.test.ts` applies. A new dependency in
 * the turn path must be added here (and to that test), not read implicitly.
 */
export const EVAL_MIGRATIONS = [
  "interview-capture-core",
  "interview-capture-transcript-artefacts",
  "interview-copy-email-outcome",
  "interview-message-flow",
  "interview-consent-notice-given",
] as const;

/** An open in-memory database: the D1 adapter for code under test and the handle for seeding. */
export interface EvalDb {
  db: D1Database;
  handle: SqliteDb;
}

/** A fresh in-memory D1 with every `EVAL_MIGRATIONS` file applied and foreign keys on. */
export function createEvalDb(): EvalDb {
  const handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  for (const suffix of EVAL_MIGRATIONS) handle.exec(migrationSql(suffix));
  const { db } = createSqliteD1(handle);
  return { db, handle };
}

/** A seeded invitation and its one response, ready for `loadRespondentState`. */
export interface SeededChain {
  invitation: RespondentInvitation;
  responseId: string;
}

/**
 * One complete chain for `suffix`; ids are derived from it (`…-eval-<suffix>`) so two chains in one
 * database never collide. The invitation object mirrors its row: `loadRespondentState` reads the
 * respondent, consent and responses from the DB but uses this object for the invitation fields.
 */
export async function seedChain(
  env: EvalDb,
  suffix: string,
  script: EvalScript,
): Promise<SeededChain> {
  const cohortId = `icoh-eval-${suffix}`;
  const gateId = `igate-eval-${suffix}`;
  const invitationId = `iinv-eval-${suffix}`;
  const respondentId = `iresp-eval-${suffix}`;
  const responseId = `iresponse-eval-${suffix}`;
  const consentId = `iconsent-eval-${suffix}`;
  const email = `${suffix}@eval.invalid`;

  env.handle.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES (${sqlLit(cohortId)}, 'invited', ${sqlLit(script.guideId)},
            ${sqlLit(`eval ${suffix}`)}, 'u-eval');
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES (${sqlLit(gateId)}, ${sqlLit(cohortId)}, 'v1',
            ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, ${sqlLit('["a"]')}, 'u-eval');
    INSERT INTO interview_invitations
      (id, cohort_id, email, channel_role, status, gate_confirmation_id, created_by)
    VALUES (${sqlLit(invitationId)}, ${sqlLit(cohortId)}, ${sqlLit(email)}, 'installer', 'sent',
            ${sqlLit(gateId)}, 'u-eval');
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, email, channel_role, sectors_json, status)
    VALUES (${sqlLit(respondentId)}, ${sqlLit(invitationId)}, ${sqlLit(cohortId)}, 'invitation',
            ${sqlLit(email)}, 'installer', ${sqlLit('["telecom_standby"]')}, 'active');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES (${sqlLit(responseId)}, ${sqlLit(respondentId)}, ${sqlLit(script.guideId)},
            ${sqlLit(script.version)}, 'in_progress');
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method)
    VALUES (${sqlLit(consentId)}, ${sqlLit(respondentId)},
            ${sqlLit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, ${sqlLit('["form","ai"]')}, 'self');
  `);

  const invitation: RespondentInvitation = {
    id: invitationId,
    cohortId,
    email,
    personName: null,
    organisationName: null,
    channelRole: "installer",
    firstOpenedAt: null,
  };
  return { invitation, responseId };
}
