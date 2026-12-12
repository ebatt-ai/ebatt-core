/**
 * EBATT-859 Sprint 5: the reduced `turn.ts` keeps the chat target picker only. This file keeps the
 * S4-7 case verbatim and the SQLite scaffolding it needs, including the five-migration list that
 * `seed.test.ts` S1 pins. Real SQLite (`node:sqlite`) through the shared adapter; no model, no
 * network.
 *
 * Does NOT prove: the chat route or the scripted turn (covered by their own suites and the probe).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../helpers/sqlite-d1";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { pickChatTarget } from "@/lib/interviews/ai/turn";
import { loadRespondentState } from "@/lib/interviews/respondent-state";
import type { RespondentInvitation } from "@/lib/interviews/respondent-access";

const COHORT_ID = "icoh-722-s4";
const GATE_ID = "igate-722-s4";

let db: SqliteDb;
let d1: D1Database;
let seeded = 0;
let seededAnswer = 0;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-copy-email-outcome"));
  db.exec(migrationSql("interview-message-flow"));
  db.exec(migrationSql("interview-consent-notice-given"));
  ({ db: d1 } = createSqliteD1(db));
  seeded = 0;
  seededAnswer = 0;
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${COHORT_ID}', 'invited', 'A4', 'EBATT-722 Sprint 4 cohort', 'u-operator-722');
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES ('${GATE_ID}', '${COHORT_ID}', 'v1', 'v1', '["a"]', 'u-operator-722');
  `);
});

afterEach(() => {
  db.close();
});

/** SQL text literal: the seed helpers write through `db.exec`, so quotes are escaped here. */
function quote(value: string): string {
  return `'${value.split("'").join("''")}'`;
}

const nullable = (value: string | null | undefined, fallback: string | null = null): string =>
  value === null ? "NULL" : quote(value ?? fallback ?? "");

interface SeedOptions {
  invitationStatus?: string;
  respondentStatus?: string;
  responseStatus?: string;
  modes?: string;
  guideId?: string;
  version?: string;
  personName?: string | null;
  organisationName?: string | null;
  roleTitle?: string | null;
  country?: string | null;
  sectors?: readonly string[];
  sectorOther?: string | null;
}

interface Chain {
  invitationId: string;
  respondentId: string;
  responseId: string;
  invitation: RespondentInvitation;
}

/** One cohort invitation → respondent → response → consent chain, through `db.exec`. */
function seedChain(over: SeedOptions = {}): Chain {
  seeded += 1;
  const suffix = String(seeded);
  const invitationId = `iinv-722-s4-${suffix}`;
  const respondentId = `iresp-722-s4-${suffix}`;
  const responseId = `iresponse-722-s4-${suffix}`;
  const email = `ra722-s4-${suffix}@e2e.invalid`;
  const guideId = over.guideId ?? "A4";
  const version = over.version ?? "A4@2";
  const sectors = JSON.stringify(over.sectors ?? ["telecom_standby"]);
  const modes = over.modes ?? '["form","ai"]';
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status,
       gate_confirmation_id, created_by)
    VALUES ('${invitationId}', '${COHORT_ID}', '${email}', ${nullable(over.personName)},
            ${nullable(over.organisationName)}, 'installer', '${over.invitationStatus ?? "sent"}',
            '${GATE_ID}', 'u-operator-722');
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, role_title, country, sectors_json, sector_other, status)
    VALUES ('${respondentId}', '${invitationId}', '${COHORT_ID}', 'invited',
            ${nullable(over.roleTitle)}, ${nullable(over.country)}, ${quote(sectors)},
            ${nullable(over.sectorOther)}, '${over.respondentStatus ?? "active"}');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES ('${responseId}', '${respondentId}', '${guideId}', '${version}',
            '${over.responseStatus ?? "in_progress"}');
    INSERT INTO interview_consents (id, respondent_id, consent_text_version, modes_json, method)
    VALUES ('iconsent-722-s4-${suffix}', '${respondentId}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}',
            ${quote(modes)},
            'self');
  `);
  const invitation: RespondentInvitation = {
    id: invitationId,
    cohortId: COHORT_ID,
    email,
    personName: over.personName ?? null,
    organisationName: over.organisationName ?? null,
    channelRole: "installer",
    firstOpenedAt: null,
  };
  return { invitationId, respondentId, responseId, invitation };
}

/** A second (or later) response of the same respondent: unique `(respondent_id, guide_id)`. */
function seedResponse(
  respondentId: string, guideId: string, version: string, status = "in_progress",
): string {
  const responseId = `iresponse-722-s4-${respondentId}-${guideId}`;
  db.exec(`
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES ('${responseId}', '${respondentId}', '${guideId}', '${version}', '${status}');
  `);
  return responseId;
}

interface SeedAnswer {
  source?: string;
  answerText?: string | null;
  aiSummary?: string | null;
  disposition?: string;
}

/** An answer row inserted directly (the form path), for the target walk. */
function seedAnswer(responseId: string, questionId: string, over: SeedAnswer = {}): void {
  seededAnswer += 1;
  const answerText = over.answerText === null ? "NULL" : quote(over.answerText ?? "form words");
  db.exec(`
    INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, answer_text, source, ai_summary)
    VALUES ('ians-722-s4-${seededAnswer}', '${responseId}', '${questionId}', 1,
            '${over.disposition ?? "answered"}', ${answerText}, '${over.source ?? "form"}',
            ${over.aiSummary ? quote(over.aiSummary) : "NULL"});
  `);
}

describe("EBATT-722 Sprint 4 — one interviewer turn", () => {
  it("S4-7: pickChatTarget walks in_progress responses and their own answers", async () => {
    const partial = seedChain();
    seedAnswer(partial.responseId, "A4.03");
    const partialState = await loadRespondentState(d1, partial.invitation);
    expect(pickChatTarget(partialState)).toMatchObject({
      responseId: partial.responseId, answeredIds: ["A4.03"],
    });
    expect(pickChatTarget(partialState)!.remainingIds).toHaveLength(11);

    const twoGuides = seedChain({ guideId: "A1", version: "A1@1" });
    for (const question of bankSet("A1")!.questions.filter((entry) => entry.core)) {
      seedAnswer(twoGuides.responseId, question.id);
    }
    const laterResponse = seedResponse(twoGuides.respondentId, "A4", "A4@2");
    const twoState = await loadRespondentState(d1, twoGuides.invitation);
    expect(pickChatTarget(twoState)!.responseId).toBe(laterResponse);

    const complete = seedChain({ guideId: "A1", version: "A1@1", responseStatus: "complete" });
    seedResponse(complete.respondentId, "A4", "A4@2", "complete");
    expect(pickChatTarget(await loadRespondentState(d1, complete.invitation))).toBeNull();
  });
});
