/**
 * EBATT-726 Sprint 1: the operator live-entry writer (SPEC §4.1, §5 Sprint 1 cases 1-12, plan §6).
 * Real SQLite through the shared `node:sqlite` D1 adapter, `PRAGMA foreign_keys = ON` and every
 * interview migration applied, so a refusal that left a child row would be a foreign-key error,
 * not a passing test.
 *
 * Amendment A4's contact guards (PROVISIONAL, A12.7) took plan fallback F3 to Sprint 5, which adds
 * cases A4-1 … A4-6 at the end of this file: a withdrawn invitation's address and an active
 * respondent's address are refused by the write's own guards, and the classifier names why.
 *
 * The module's contract is all-or-nothing: every refusal case asserts the four write-side tables are
 * exactly as they were before the call. Fixtures are synthetic (`ra726-` ids, `*@e2e.invalid`
 * addresses, "RA synthetic …" text); no snapshot is used (A9).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_ACTIVE_CONSENT_VERSION, INTERVIEW_LIVE_ENTRY_CONSENT_VERSION }
  from "@/lib/interviews/content/consent-texts";
// evidence-tally.ts reaches content/question-tags.ts, which imports "server-only".
vi.mock("server-only", () => ({}));
import { loadEvidenceBoard } from "@/lib/interviews/evidence-tally";
import {
  operatorEntryProblem, recordOperatorEntry,
  type OperatorEntryAnswer, type OperatorEntryInput,
} from "@/lib/interviews/operator-entry";
import { operatorEntrySchema } from "@/lib/interviews/operator-entry-schema";
import { withdrawRespondent } from "@/lib/interviews/withdrawal";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-cohort-closed-at"));
  db.exec(migrationSql("interview-consent-notice-given"));
  ({ db: d1, runs } = createSqliteD1(db));
});

afterEach(() => {
  db.close();
});

/** SQL literal for the synthetic fixture values only (never a request value). */
const lit = (value: string | number | null): string =>
  value === null ? "NULL" : typeof value === "number" ? String(value) : `'${value.replace(/'/g, "''")}'`;

const COHORT_A4 = "ra726-cohort-a4";
const COHORT_A3 = "ra726-cohort-a3";
const OPERATOR = "ra726-operator";
const RESPONDENT_EMAIL = "ra726-respondent@e2e.invalid";

/** The four write-side tables a refusal must leave untouched. */
const WRITE_TABLES = [
  "interview_respondents", "interview_consents", "interview_responses", "interview_answers",
] as const;

function tableCounts(): Record<string, number> {
  return Object.fromEntries(WRITE_TABLES.map((table) => {
    const row = db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).all()[0];
    return [table, Number(row.n)];
  }));
}

function rows(sql: string): Record<string, unknown>[] {
  return db.prepare(sql).all();
}

function seedCohort(id: string, kind = "invited", status = "open", guideId = "A4"): void {
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, status, created_by)
    VALUES (${lit(id)}, ${lit(kind)}, ${lit(guideId)}, 'RA726 synthetic cohort',
            ${lit(status)}, ${lit(OPERATOR)});
  `);
}

/** A4.01-A4.11 plus CC.01: the twelve core questions of A4@2, one of them declined. */
const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const A4_ANSWERS: OperatorEntryAnswer[] = A4_IDS.map((questionId, index) =>
  questionId === "A4.06"
    ? { questionId, disposition: "declined" }
    : { questionId, disposition: "answered", answerText: `RA synthetic answer ${index + 1}` });

const A3_ANSWERS: OperatorEntryAnswer[] = ["A3.01", "A3.02", "A3.03", "A3.04", "A3.05", "A3.06", "CC.01"]
  .map((questionId, index) => ({ questionId, disposition: "answered", answerText: `RA synthetic answer ${index + 1}` }));

/** A full body; each case overrides only the field it is about. */
function entry(overrides: Partial<OperatorEntryInput> = {}): OperatorEntryInput {
  return {
    cohortId: COHORT_A4,
    guideId: "A4",
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    consentAttested: true,
    noticeGiven: { method: "read_aloud", date: "2026-11-15" },
    respondent: {
      channelRole: "installer",
      sectors: ["solar_hybrid", "data_centre_ups", "solar_hybrid"],
      sectorOther: "RA synthetic sector",
      personName: "RA synthetic person",
      organisationName: "RA synthetic organisation",
      email: RESPONDENT_EMAIL,
      roleTitle: "RA synthetic role",
      country: "AU",
    },
    interview: { date: "2026-11-16", medium: "in_person", presentNames: ["RA synthetic person"] },
    answers: A4_ANSWERS,
    ...overrides,
  };
}

/** A recorded outcome, or a failed expectation naming what came back instead. */
function recordedOf(outcome: Awaited<ReturnType<typeof recordOperatorEntry>>): {
  respondentId: string; responseId: string; cohortId: string; guideId: string; bankVersion: string;
  source: string; consentMethod: string; status: string; answerCount: number;
} {
  if (outcome.kind !== "recorded") throw new Error(`expected recorded, got ${outcome.kind}`);
  return outcome.result;
}

describe("EBATT-726 Sprint 1 — recordOperatorEntry writes (SPEC §5 cases 1-3)", () => {
  it("case 1: writes one respondent, consent, complete response and twelve answers", async () => {
    seedCohort(COHORT_A4);

    const outcome = await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(outcome.kind).toBe("recorded");
    const respondent = rows(`SELECT * FROM interview_respondents`)[0];
    expect(respondent).toMatchObject({
      source: "operator_entry", invitation_id: null, user_id: null, cohort_id: COHORT_A4,
      email: RESPONDENT_EMAIL, person_name: "RA synthetic person",
      organisation_name: "RA synthetic organisation", role_title: "RA synthetic role",
      channel_role: "installer", country: "AU", status: "active",
      sectors_json: '["solar_hybrid","data_centre_ups"]', sector_other: "RA synthetic sector",
    });
    expect(rows(`SELECT * FROM interview_consents`)[0]).toMatchObject({
      consent_text_version: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION, modes_json: "[]",
      method: "operator_attested", recorded_by: OPERATOR, superseded_at: null,
      notice_given_method: "read_aloud", notice_given_at: "2026-11-15",
    });
    const response = rows(`SELECT * FROM interview_responses`)[0];
    expect(response).toMatchObject({
      kind: "interview", guide_id: "A4", bank_version: "A4@2", mode: "operator_entry",
      status: "complete", completion_basis: "operator_entry", entered_by: OPERATOR,
    });
    expect(response.completed_at).not.toBeNull();
    expect(JSON.parse(String(response.live_meta_json))).toEqual(entry().interview);
    const answers = rows(`SELECT * FROM interview_answers ORDER BY question_id`);
    expect(answers).toHaveLength(12);
    expect(answers.map((answer) => answer.source)).toEqual(new Array(12).fill("operator_entry"));
    expect(answers.map((answer) => answer.question_id)).toEqual([...A4_IDS].sort());
  });

  it("T11: a body citing the live-entry variant records and stores it", async () => {
    seedCohort(COHORT_A4);

    const outcome = await recordOperatorEntry(
      d1, entry({ consentTextVersion: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION }), OPERATOR);

    expect(outcome.kind).toBe("recorded");
    expect(rows(`SELECT * FROM interview_consents`)[0]).toMatchObject({
      consent_text_version: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
      method: "operator_attested", recorded_by: OPERATOR,
    });
  });

  it("case 2: the result is read back from the rows, not echoed from the body", async () => {
    seedCohort(COHORT_A4);

    const outcome = await recordOperatorEntry(d1, entry(), OPERATOR);
    const result = recordedOf(outcome);

    const respondent = rows(`SELECT id, source, cohort_id FROM interview_respondents`)[0];
    const consent = rows(`SELECT method FROM interview_consents`)[0];
    const response = rows(`SELECT id, status, guide_id, bank_version FROM interview_responses`)[0];
    expect(result.respondentId).toBe(respondent.id);
    expect(result.source).toBe(respondent.source);
    expect(result.cohortId).toBe(respondent.cohort_id);
    expect(result.consentMethod).toBe(consent.method);
    expect(result.responseId).toBe(response.id);
    expect(result.status).toBe(response.status);
    expect(result.guideId).toBe(response.guide_id);
    expect(result.bankVersion).toBe(response.bank_version);
    expect(result.answerCount).toBe(Number(rows(`SELECT COUNT(*) AS n FROM interview_answers`)[0].n));
  });

  it("case 3: a declined answer stores no text and keeps its disposition", async () => {
    seedCohort(COHORT_A4);

    await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(rows(`SELECT disposition, answer_text, question_rev FROM interview_answers
      WHERE question_id = 'A4.06'`)[0]).toEqual({
      disposition: "declined", answer_text: null, question_rev: 1,
    });
  });
});

describe("EBATT-852 Sprint 2 — the notice details on the consent row", () => {
  it("case N2: a schema-parsed body records the notice method and date", async () => {
    seedCohort(COHORT_A4);

    const outcome = await recordOperatorEntry(d1, operatorEntrySchema.parse(entry()), OPERATOR);

    expect(outcome.kind).toBe("recorded");
    expect(rows(`SELECT * FROM interview_consents`)[0]).toMatchObject({
      consent_text_version: INTERVIEW_LIVE_ENTRY_CONSENT_VERSION,
      method: "operator_attested",
      notice_given_method: "read_aloud", notice_given_at: "2026-11-15",
    });
  });
});

describe("EBATT-726 Sprint 1 — operatorEntryProblem refusals (SPEC §5 cases 4-6)", () => {
  it("case 4: a missing core question names it and writes nothing", async () => {
    seedCohort(COHORT_A4);
    const answers = A4_ANSWERS.filter((answer) => answer.questionId !== "A4.05");

    const outcome = await recordOperatorEntry(d1, entry({ answers }), OPERATOR);

    expect(outcome).toEqual({
      kind: "invalid_answers",
      problem: { code: "core_question_missing", questionIds: ["A4.05"] },
    });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case 5: a duplicate question, then a question outside the set, each writes nothing", async () => {
    seedCohort(COHORT_A4);

    const duplicate = await recordOperatorEntry(d1, entry({
      answers: [...A4_ANSWERS, { questionId: "A4.01", disposition: "answered", answerText: "RA synthetic duplicate" }],
    }), OPERATOR);
    expect(duplicate).toEqual({
      kind: "invalid_answers",
      problem: { code: "duplicate_question", questionIds: ["A4.01"] },
    });
    expect(tableCounts().interview_respondents).toBe(0);

    const outsideSet = await recordOperatorEntry(d1, entry({
      answers: A4_ANSWERS.map((answer) =>
        answer.questionId === "A4.01" ? { questionId: "A1.01", disposition: "answered", answerText: "RA synthetic" } : answer),
    }), OPERATOR);
    expect(outsideSet).toEqual({
      kind: "invalid_answers",
      problem: { code: "question_not_in_set", questionIds: ["A1.01"] },
    });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case 6: blank answered text and any text on a non-answered disposition are refused", async () => {
    seedCohort(COHORT_A4);
    const replace = (questionId: string, next: OperatorEntryAnswer): OperatorEntryAnswer[] =>
      A4_ANSWERS.map((answer) => (answer.questionId === questionId ? next : answer));

    const blank = await recordOperatorEntry(d1, entry({
      answers: replace("A4.01", { questionId: "A4.01", disposition: "answered", answerText: "   " }),
    }), OPERATOR);
    expect(blank).toEqual({
      kind: "invalid_answers",
      problem: { code: "answer_text_required", questionIds: ["A4.01"] },
    });

    const withText = await recordOperatorEntry(d1, entry({
      answers: replace("A4.06", { questionId: "A4.06", disposition: "declined", answerText: "RA synthetic text" }),
    }), OPERATOR);
    expect(withText).toEqual({
      kind: "invalid_answers",
      problem: { code: "answer_text_unexpected", questionIds: ["A4.06"] },
    });

    // An empty string is text too: the rule is `answerText !== undefined`, not truthiness.
    const emptyText = await recordOperatorEntry(d1, entry({
      answers: replace("A4.07", { questionId: "A4.07", disposition: "not_applicable", answerText: "" }),
    }), OPERATOR);
    expect(emptyText).toEqual({
      kind: "invalid_answers",
      problem: { code: "answer_text_unexpected", questionIds: ["A4.07"] },
    });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("keeps the order duplicate → outside set → text rules → missing core", () => {
    const set = bankSet("A4");
    if (set === null) throw new Error("fixture A4 set missing");
    const rest = A4_ANSWERS.filter((answer) => !["A4.01", "A4.02"].includes(answer.questionId));

    // A duplicate, an outside id, a blank answered text and two missing core questions at once.
    expect(operatorEntryProblem(set, [
      { questionId: "A4.01", disposition: "answered", answerText: "   " },
      { questionId: "A4.01", disposition: "answered", answerText: "   " },
      { questionId: "A9.99", disposition: "answered" },
      ...rest,
    ])).toEqual({ code: "duplicate_question", questionIds: ["A4.01"] });

    // No duplicate left: the outside id wins over the blank text and the missing core questions.
    expect(operatorEntryProblem(set, [
      { questionId: "A4.01", disposition: "answered", answerText: "   " },
      { questionId: "A9.99", disposition: "answered" },
      ...rest,
    ])).toEqual({ code: "question_not_in_set", questionIds: ["A9.99"] });

    // Every core question present: the text rule wins over the declined answer's stray text.
    expect(operatorEntryProblem(set, A4_ANSWERS.map((answer) =>
      answer.questionId === "A4.01"
        ? { questionId: "A4.01", disposition: "answered", answerText: " " }
        : answer))).toEqual({ code: "answer_text_required", questionIds: ["A4.01"] });
  });
});

describe("EBATT-726 Sprint 1 — cohort and consent refusals (SPEC §5 cases 7-9)", () => {
  it("case 7: a stale consent text version writes nothing", async () => {
    seedCohort(COHORT_A4);
    runs.length = 0;

    const outcome = await recordOperatorEntry(d1, entry({ consentTextVersion: "consent@0" }), OPERATOR);

    expect(outcome).toEqual({ kind: "consent_text_changed" });
    expect(runs).toEqual([]);
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("T12: the newly stale consent@1 body writes nothing", async () => {
    seedCohort(COHORT_A4);
    runs.length = 0;

    const outcome = await recordOperatorEntry(d1, entry({ consentTextVersion: "consent@1" }), OPERATOR);

    expect(outcome).toEqual({ kind: "consent_text_changed" });
    expect(runs).toEqual([]);
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case 8: an unknown, a registration and a closed cohort are each refused", async () => {
    const notFound = await recordOperatorEntry(d1, entry({ cohortId: "ra726-cohort-absent" }), OPERATOR);
    expect(notFound).toEqual({ kind: "cohort_not_found" });

    seedCohort("ra726-cohort-users", "registration_users", "open", "NS");
    const notInvited = await recordOperatorEntry(d1, entry({ cohortId: "ra726-cohort-users" }), OPERATOR);
    expect(notInvited).toEqual({ kind: "cohort_not_invited" });

    seedCohort("ra726-cohort-closed", "invited", "closed", "A4");
    const closed = await recordOperatorEntry(d1, entry({ cohortId: "ra726-cohort-closed" }), OPERATOR);
    expect(closed).toEqual({ kind: "cohort_closed" });

    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case 9: a cohort closed after getCohort is refused and leaves the tables empty", async () => {
    seedCohort(COHORT_A4);
    const hooked = createSqliteD1(db, (sql) => {
      if (sql.includes("INSERT INTO interview_respondents")) {
        db.exec(`UPDATE interview_cohorts SET status = 'closed' WHERE id = 'ra726-cohort-a4'`);
      }
    });

    const outcome = await recordOperatorEntry(hooked.db, entry(), OPERATOR);

    expect(outcome).toEqual({ kind: "cohort_closed" });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });
});

describe("EBATT-726 Sprint 1 — guides, the evidence board and withdrawal (SPEC §5 cases 10-12)", () => {
  it("case 10: A3 pins A3@1 with its own core questions plus CC.01", async () => {
    seedCohort(COHORT_A3, "invited", "open", "A3");

    const recorded = await recordOperatorEntry(d1, entry({
      cohortId: COHORT_A3, guideId: "A3", answers: A3_ANSWERS,
    }), OPERATOR);
    expect(recordedOf(recorded).bankVersion).toBe("A3@1");

    const missing = await recordOperatorEntry(d1, entry({
      cohortId: COHORT_A3,
      guideId: "A3",
      answers: A3_ANSWERS.filter((answer) => answer.questionId !== "A3.02"),
    }), OPERATOR);
    expect(missing).toEqual({
      kind: "invalid_answers",
      problem: { code: "core_question_missing", questionIds: ["A3.02"] },
    });
  });

  it("case 11: verdicts for H5 and H9 count the entry under od35.operatorEntry, with no review row", async () => {
    seedCohort(COHORT_A4);
    const { responseId } = recordedOf(await recordOperatorEntry(d1, entry(), OPERATOR));
    for (const hypothesisId of ["H5", "H9"]) {
      db.exec(`
        INSERT INTO interview_verdicts
          (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
        VALUES (${lit(`ra726-verdict-${hypothesisId}`)}, ${lit(responseId)}, ${lit(hypothesisId)},
                'supports', 'RA synthetic evidence', ${lit(OPERATOR)});
      `);
    }

    const board = await loadEvidenceBoard(d1);

    expect(board.od35.counted).toBe(1);
    expect(board.od35.operatorEntry).toBe(1);
    expect(board.od35.inProduct).toBe(0);
    expect(board.od35.responseIds).toEqual([responseId]);
    expect(rows(`SELECT COUNT(*) AS n FROM interview_reviews`)[0].n).toBe(0);
  });

  it("case 12: withdrawal removes the answers, response and consent and leaves a tombstone", async () => {
    seedCohort(COHORT_A4);
    const { respondentId } = recordedOf(await recordOperatorEntry(d1, entry(), OPERATOR));

    const outcome = await withdrawRespondent(d1, { id: respondentId, invitationId: null, status: "active" });

    expect(outcome.kind).toBe("withdrawn");
    expect(tableCounts()).toEqual({
      interview_respondents: 1, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
    expect(rows(`SELECT status, email, person_name, organisation_name, sectors_json
      FROM interview_respondents`)[0]).toEqual({
      status: "withdrawn", email: null, person_name: null, organisation_name: null, sectors_json: null,
    });
    expect(rows(`SELECT COUNT(*) AS n FROM interview_invitations`)[0].n).toBe(0);
  });
});

describe("EBATT-726 Sprint 1 — identity is optional (Decision 5)", () => {
  it("records an entry whose respondent carries no email", async () => {
    seedCohort(COHORT_A4);
    const { respondent } = entry();
    const { email: _email, ...withoutEmail } = respondent;

    const outcome = await recordOperatorEntry(d1, entry({ respondent: withoutEmail }), OPERATOR);

    expect(outcome.kind).toBe("recorded");
    expect(rows(`SELECT email FROM interview_respondents`)[0].email).toBeNull();
    expect(tableCounts().interview_answers).toBe(12);
  });
});

describe("EBATT-726 Sprint 5 — A4 contact guards (PROVISIONAL, A12.7)", () => {
  /** An invitation row as the invitation writer would leave it; `withdrawn` keeps its address. */
  function seedInvitation(id: string, cohortId: string, email: string, status: string): void {
    db.exec(`
      INSERT INTO interview_invitations (id, cohort_id, email, channel_role, status, created_by)
      VALUES (${lit(id)}, ${lit(cohortId)}, ${lit(email)}, 'installer', ${lit(status)}, ${lit(OPERATOR)});
    `);
  }

  /** An active respondent, as a registration or another operator entry would leave one. */
  function seedRespondent(id: string, cohortId: string, email: string): void {
    db.exec(`
      INSERT INTO interview_respondents (id, cohort_id, source, email, status)
      VALUES (${lit(id)}, ${lit(cohortId)}, 'operator_entry', ${lit(email)}, 'active');
    `);
  }

  it("case A4-1: a withdrawn invitation's address is refused and writes nothing", async () => {
    seedCohort(COHORT_A4);
    seedInvitation("ra726-inv-w", COHORT_A4, RESPONDENT_EMAIL, "withdrawn");

    const outcome = await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(outcome).toEqual({ kind: "contact_withdrawn" });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case A4-2: a respondent's address is refused, even from another cohort", async () => {
    seedCohort(COHORT_A4);
    seedCohort("ra726-cohort-other");
    seedRespondent("ra726-rsp-x", "ra726-cohort-other", RESPONDENT_EMAIL);

    const outcome = await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(outcome).toEqual({ kind: "respondent_exists" });
    expect(tableCounts()).toEqual({
      interview_respondents: 1, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case A4-3: a recorded entry's own address is refused on a second entry", async () => {
    seedCohort(COHORT_A4);
    expect((await recordOperatorEntry(d1, entry(), OPERATOR)).kind).toBe("recorded");

    const second = await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(second).toEqual({ kind: "respondent_exists" });
    expect(tableCounts()).toEqual({
      interview_respondents: 1, interview_consents: 1, interview_responses: 1, interview_answers: 12,
    });
  });

  it("case A4-4: entries without an email short-circuit the guards and never collide", async () => {
    seedCohort(COHORT_A4);
    seedInvitation("ra726-inv-other", COHORT_A4, "ra726-other@e2e.invalid", "withdrawn");
    seedRespondent("ra726-rsp-other", COHORT_A4, "ra726-another@e2e.invalid");
    const { email: _email, ...withoutEmail } = entry().respondent;

    const first = await recordOperatorEntry(d1, entry({ respondent: withoutEmail }), OPERATOR);
    const second = await recordOperatorEntry(d1, entry({ respondent: withoutEmail }), OPERATOR);

    expect(first.kind).toBe("recorded");
    expect(second.kind).toBe("recorded");
    expect(tableCounts().interview_respondents).toBe(3);
  });

  it("case A4-5 (i): a withdrawn invitation wins over an active respondent", async () => {
    seedCohort(COHORT_A4);
    seedInvitation("ra726-inv-w", COHORT_A4, RESPONDENT_EMAIL, "withdrawn");
    seedRespondent("ra726-rsp-x", COHORT_A4, RESPONDENT_EMAIL);

    const outcome = await recordOperatorEntry(d1, entry(), OPERATOR);

    expect(outcome).toEqual({ kind: "contact_withdrawn" });
    expect(tableCounts()).toEqual({
      interview_respondents: 1, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case A4-5 (ii): a cohort closed mid-write is still cohort_closed, not a contact refusal", async () => {
    seedCohort(COHORT_A4);
    seedInvitation("ra726-inv-w", COHORT_A4, RESPONDENT_EMAIL, "withdrawn");
    const hooked = createSqliteD1(db, (sql) => {
      if (sql.includes("INSERT INTO interview_respondents")) {
        db.exec(`UPDATE interview_cohorts SET status = 'closed' WHERE id = 'ra726-cohort-a4'`);
      }
    });

    const outcome = await recordOperatorEntry(hooked.db, entry(), OPERATOR);

    expect(outcome).toEqual({ kind: "cohort_closed" });
    expect(tableCounts()).toEqual({
      interview_respondents: 0, interview_consents: 0, interview_responses: 0, interview_answers: 0,
    });
  });

  it("case A4-6: the guard compares the lower-cased address, direct call or schema-parsed", async () => {
    seedCohort(COHORT_A4);
    seedInvitation("ra726-inv-w", COHORT_A4, RESPONDENT_EMAIL, "withdrawn");
    const padded = (): OperatorEntryInput => {
      const body = entry();
      return { ...body, respondent: { ...body.respondent, email: "  RA726-Respondent@E2E.Invalid  " } };
    };

    const direct = await recordOperatorEntry(d1, padded(), OPERATOR);
    const throughSchema = await recordOperatorEntry(d1, operatorEntrySchema.parse(padded()), OPERATOR);
    expect(direct).toEqual({ kind: "contact_withdrawn" });
    expect(throughSchema).toEqual({ kind: "contact_withdrawn" });
    expect(tableCounts().interview_respondents).toBe(0);

    db.exec("DELETE FROM interview_invitations");
    const recorded = await recordOperatorEntry(d1, padded(), OPERATOR);

    expect(recorded.kind).toBe("recorded");
    expect(rows(`SELECT email FROM interview_respondents`)[0].email).toBe(RESPONDENT_EMAIL);
  });
});
