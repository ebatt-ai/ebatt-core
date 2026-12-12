/**
 * EBATT-723 Sprint 4, SPEC §5 S4 cases 1-12 (plan §45.1): the guarded registration-survey write over
 * real SQLite with `PRAGMA foreign_keys = ON` and BOTH interview migrations applied, through the
 * shared `node:sqlite` D1 adapter. Every guard lives inside the respondent INSERT, so a refused guard
 * must leave all five write-side tables empty; the assertions read the engine's rows, never a mock.
 * Fixtures are synthetic (`ra723-` ids, `e2e.invalid` addresses, "RA synthetic …" text); no snapshot.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import { getCohort } from "@/lib/interviews/cohort-queries";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { revokeGate } from "@/lib/interviews/gate-queries";
import { findOpenSurveyCohort } from "@/lib/interviews/needs-survey";
import type { NeedsSurveyAnswer } from "@/lib/interviews/needs-survey-bodies";
import { answerColumns, submitSurvey } from "@/lib/interviews/needs-survey-writer";
import type { SurveyAccount } from "@/lib/interviews/respondent-access";

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let seq = 0;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-cohort-closed-at"));
  ({ db: d1, runs } = createSqliteD1(db));
  seq = 0;
});

afterEach(() => {
  db.close();
});

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

const USERS_COHORT = "ra723-cohort-users";
const VENDORS_COHORT = "ra723-cohort-vendors";

/** The five write-side tables a refused guard must leave untouched (invitations join them). */
const WRITE_TABLES = [
  "interview_respondents", "interview_consents", "interview_responses", "interview_answers",
  "interview_invitations",
] as const;

function tableCounts(): Record<string, number> {
  return Object.fromEntries(WRITE_TABLES.map((table) => {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0];
    return [table, Number(row.n)];
  }));
}

function seedCohort(id: string, kind: string, status = "open", guideId = "NS"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by)
    VALUES (${lit(id)}, ${lit(kind)}, ${lit(guideId)}, 'RA723 synthetic cohort',
            ${lit(status)}, 'ra723-operator');
  `);
}

function seedConfirmation(cohortId: string): void {
  seq += 1;
  db.exec(`
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES (${lit(`ra723-gate-${seq}`)}, ${lit(cohortId)}, 'NS-gate@1',
            ${lit(INTERVIEW_ACTIVE_CONSENT_VERSION)}, '[]', 'ra723-operator');
  `);
}

function seedInvitation(cohortId: string, email: string, status: string): void {
  seq += 1;
  db.exec(`
    INSERT INTO interview_invitations (id, cohort_id, email, channel_role, status, created_by)
    VALUES (${lit(`ra723-inv-${seq}`)}, ${lit(cohortId)}, ${lit(email)}, 'installer',
            ${lit(status)}, 'ra723-operator');
  `);
}

function seedRespondent(userId: string, status = "active"): void {
  db.exec(`
    INSERT INTO interview_respondents
      (id, invitation_id, cohort_id, source, user_id, email, status)
    VALUES (${lit(`ra723-rsp-${userId}`)}, NULL, ${lit(USERS_COHORT)}, 'user_registration',
            ${lit(userId)}, ${lit(`${userId}@e2e.invalid`)}, ${lit(status)});
  `);
}

/** The users cohort, confirmed and open. */
function seedConfirmedUsersCohort(): void {
  seedCohort(USERS_COHORT, "registration_users");
  seedConfirmation(USERS_COHORT);
}

const user = (userId = "ra723-u-1", email = "ra723-u1@e2e.invalid"): SurveyAccount =>
  ({ audience: "user", userId, email });
const vendor = (
  manufacturerUserId = "ra723-v-1", email = "ra723-v1@e2e.invalid",
): SurveyAccount => ({ audience: "vendor", manufacturerUserId, email });

const FIVE_ANSWERS: readonly NeedsSurveyAnswer[] = [
  { questionId: "NS.01", role: "installer" },
  { questionId: "NS.02", sectors: ["solar_hybrid"] },
  { questionId: "NS.03", text: "RA synthetic answer 3" },
  { questionId: "NS.04", text: "RA synthetic answer 4" },
  { questionId: "NS.05", text: "RA synthetic answer 5" },
];

/** The cohort object submitSurvey takes; read through the shipped query where a test needs it. */
async function cohortOf(id: string): Promise<NonNullable<Awaited<ReturnType<typeof getCohort>>>> {
  const cohort = await getCohort(d1, id);
  if (cohort === null) throw new Error(`fixture cohort ${id} not found`);
  return cohort;
}

function rows(sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all();
}

describe("EBATT-723 Sprint 4 — submitSurvey writes (SPEC §5 S4 cases 1-5)", () => {
  it("case 1: one respondent, consent, complete response and five answers; A4 profile NULL", async () => {
    seedConfirmedUsersCohort();
    const account = user("ra723-u-1", "ra723-u1@e2e.invalid");

    const outcome = await submitSurvey(d1, account, await cohortOf(USERS_COHORT), FIVE_ANSWERS);

    expect(outcome).toEqual({
      kind: "recorded",
      result: {
        setVersion: "NS@1",
        recordedQuestionIds: ["NS.01", "NS.02", "NS.03", "NS.04", "NS.05"],
      },
    });
    const respondent = rows(`SELECT * FROM interview_respondents`)[0];
    expect(respondent).toMatchObject({
      source: "user_registration", user_id: "ra723-u-1", manufacturer_user_id: null,
      invitation_id: null, email: "ra723-u1@e2e.invalid",
      channel_role: null, sectors_json: null, sector_other: null,
    });
    expect(rows(`SELECT * FROM interview_consents`)[0]).toMatchObject({
      consent_text_version: INTERVIEW_ACTIVE_CONSENT_VERSION, modes_json: '["form"]', method: "self",
    });
    const response = rows(`SELECT * FROM interview_responses`)[0];
    expect(response).toMatchObject({
      kind: "needs_survey", guide_id: "NS", bank_version: "NS@1", mode: "form",
      status: "complete", completion_basis: "respondent_submitted",
    });
    expect(response.completed_at).not.toBeNull();
    expect(rows(`SELECT * FROM interview_answers`)).toHaveLength(5);
  });

  it("case 2: NS.01 installer is structured_json only; the respondent's channel_role stays NULL", async () => {
    seedConfirmedUsersCohort();

    await submitSurvey(d1, user(), await cohortOf(USERS_COHORT), [FIVE_ANSWERS[0]]);

    expect(rows(`SELECT answer_text, structured_json FROM interview_answers WHERE question_id = 'NS.01'`)[0])
      .toEqual({ answer_text: null, structured_json: '{"role":"installer"}' });
    expect(rows(`SELECT channel_role FROM interview_respondents`)[0].channel_role).toBeNull();
  });

  it("case 3: NS.01 other and NS.02 keep typed words in answer_text and de-duplicated choices in JSON", async () => {
    seedConfirmedUsersCohort();

    await submitSurvey(d1, user(), await cohortOf(USERS_COHORT), [
      { questionId: "NS.01", role: "other", other: "RA synthetic role" },
      {
        questionId: "NS.02",
        sectors: ["solar_hybrid", "data_centre_ups", "solar_hybrid"],
        other: "RA synthetic sector",
      },
    ]);

    const ns01 = rows(`SELECT answer_text, structured_json FROM interview_answers WHERE question_id = 'NS.01'`)[0];
    expect(ns01).toEqual({ answer_text: "RA synthetic role", structured_json: '{"role":"other"}' });
    const ns02 = rows(`SELECT answer_text, structured_json FROM interview_answers WHERE question_id = 'NS.02'`)[0];
    expect(ns02).toEqual({
      answer_text: "RA synthetic sector",
      structured_json: '{"sectors":["solar_hybrid","data_centre_ups"]}',
    });
  });

  it("case 4: NS.03 keeps the text, rev 1, disposition answered and source form", async () => {
    seedConfirmedUsersCohort();

    await submitSurvey(d1, user(), await cohortOf(USERS_COHORT), [FIVE_ANSWERS[2]]);

    expect(rows(`SELECT question_rev, disposition, answer_text, source
      FROM interview_answers WHERE question_id = 'NS.03'`)[0]).toEqual({
      question_rev: 1, disposition: "answered", answer_text: "RA synthetic answer 3", source: "form",
    });
  });

  it("case 5: a vendor writes vendor_registration; the users cohort id is not writable for it", async () => {
    seedConfirmedUsersCohort();
    seedCohort(VENDORS_COHORT, "registration_vendors");
    seedConfirmation(VENDORS_COHORT);
    const account = vendor("ra723-v-1", "ra723-v1@e2e.invalid");

    const crossKind = await submitSurvey(d1, account, await cohortOf(USERS_COHORT), FIVE_ANSWERS);

    expect(crossKind).toEqual({ kind: "not_writable" });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0,
      interview_answers: 0, interview_invitations: 0,
    });

    const outcome = await submitSurvey(d1, account, await cohortOf(VENDORS_COHORT), FIVE_ANSWERS);

    expect(outcome.kind).toBe("recorded");
    expect(rows(`SELECT source, manufacturer_user_id, user_id FROM interview_respondents`)[0]).toEqual({
      source: "vendor_registration", manufacturer_user_id: "ra723-v-1", user_id: null,
    });
  });
});

describe("EBATT-723 Sprint 4 — submitSurvey guards (SPEC §5 S4 cases 6-9)", () => {
  it("case 6: a cohort whose confirmation was revoked after the read is not writable", async () => {
    seedConfirmedUsersCohort();
    const stale = await findOpenSurveyCohort(d1, user());
    if (stale === null) throw new Error("fixture cohort not offered");
    const before = tableCounts();
    await revokeGate(d1, { cohortId: USERS_COHORT, revokedBy: "ra723-operator", reason: "RA synthetic" });

    const outcome = await submitSurvey(d1, user(), stale, FIVE_ANSWERS);

    expect(outcome).toEqual({ kind: "not_writable" });
    expect(tableCounts()).toEqual(before);
  });

  it("case 7: a closed cohort is not writable", async () => {
    seedCohort(USERS_COHORT, "registration_users", "closed");
    seedConfirmation(USERS_COHORT);
    const before = tableCounts();

    const outcome = await submitSurvey(d1, user(), await cohortOf(USERS_COHORT), FIVE_ANSWERS);

    expect(outcome).toEqual({ kind: "not_writable" });
    expect(tableCounts()).toEqual(before);
  });

  it("case 8: an active respondent and a kept-id tombstone both refuse a second write", async () => {
    seedConfirmedUsersCohort();
    const cohort = await cohortOf(USERS_COHORT);
    seedRespondent("ra723-u-8");

    await expect(submitSurvey(d1, user("ra723-u-8"), cohort, FIVE_ANSWERS))
      .resolves.toEqual({ kind: "not_writable" });
    db.exec(`UPDATE interview_respondents SET status = 'withdrawn', email = NULL
      WHERE user_id = 'ra723-u-8'`);
    await expect(submitSurvey(d1, user("ra723-u-8"), cohort, FIVE_ANSWERS))
      .resolves.toEqual({ kind: "not_writable" });

    expect(tableCounts()).toEqual({
      interview_respondents: 1, interview_consents: 0, interview_responses: 0,
      interview_answers: 0, interview_invitations: 0,
    });
  });

  it("case 9: a sent or withdrawn invitation refuses the write; a revoked one does not", async () => {
    seedConfirmedUsersCohort();
    const cohort = await cohortOf(USERS_COHORT);
    seedInvitation(USERS_COHORT, "ra723-sent@e2e.invalid", "sent");
    seedInvitation(USERS_COHORT, "ra723-dnr@e2e.invalid", "withdrawn");
    seedInvitation(USERS_COHORT, "ra723-revoked@e2e.invalid", "revoked");

    for (const email of ["ra723-sent@e2e.invalid", "ra723-dnr@e2e.invalid"]) {
      await expect(submitSurvey(d1, user(`ra723-u-${email}`, email), cohort, FIVE_ANSWERS))
        .resolves.toEqual({ kind: "not_writable" });
    }
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0,
      interview_answers: 0, interview_invitations: 3,
    });

    const outcome = await submitSurvey(
      d1, user("ra723-u-revoked", "ra723-revoked@e2e.invalid"), cohort, FIVE_ANSWERS);

    expect(outcome.kind).toBe("recorded");
  });
});

describe("EBATT-723 Sprint 4 — submitSurvey batch shape (SPEC §5 S4 cases 10-12)", () => {
  it("case 10: only the answered questions get a row", async () => {
    seedConfirmedUsersCohort();

    await submitSurvey(d1, user(), await cohortOf(USERS_COHORT), [FIVE_ANSWERS[2], FIVE_ANSWERS[3]]);

    expect(rows(`SELECT question_id FROM interview_answers ORDER BY question_id`).map((row) => row.question_id))
      .toEqual(["NS.03", "NS.04"]);
  });

  it("case 11: the batch is respondent, consent, response, then one answer per body order", async () => {
    seedConfirmedUsersCohort();
    const cohort = await cohortOf(USERS_COHORT);
    runs.length = 0;

    await submitSurvey(d1, user(), cohort, FIVE_ANSWERS);

    expect(runs).toHaveLength(3 + FIVE_ANSWERS.length);
    const starts = runs.map((run) => run.sql.trimStart().slice(0, 40));
    expect(starts[0].startsWith("INSERT INTO interview_respondents")).toBe(true);
    expect(starts[1].startsWith("INSERT INTO interview_consents")).toBe(true);
    expect(starts[2].startsWith("INSERT INTO interview_responses")).toBe(true);
    expect(runs.slice(3).map((run) => run.args[1])).toEqual(["NS.01", "NS.02", "NS.03", "NS.04", "NS.05"]);
    for (const run of runs.slice(3)) {
      expect(run.sql.trimStart().startsWith("INSERT INTO interview_answers")).toBe(true);
    }
  });

  it("case 12: a refused guard still runs the batch and writes nothing", async () => {
    seedCohort(USERS_COHORT, "registration_users");
    const cohort = await cohortOf(USERS_COHORT);
    runs.length = 0;

    await submitSurvey(d1, user(), cohort, FIVE_ANSWERS);

    expect(runs).toHaveLength(3 + FIVE_ANSWERS.length);
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0,
      interview_answers: 0, interview_invitations: 0,
    });
  });
});

describe("EBATT-723 Sprint 4 — answerColumns", () => {
  it("keeps typed words out of structured_json and choices out of answer_text", () => {
    expect(answerColumns({ questionId: "NS.01", role: "installer" }))
      .toEqual({ text: null, structured: '{"role":"installer"}' });
    expect(answerColumns({ questionId: "NS.02", sectors: ["solar_hybrid", "solar_hybrid"] }))
      .toEqual({ text: null, structured: '{"sectors":["solar_hybrid"]}' });
    expect(answerColumns({ questionId: "NS.04", text: "RA synthetic answer 4" }))
      .toEqual({ text: "RA synthetic answer 4", structured: null });
  });
});
