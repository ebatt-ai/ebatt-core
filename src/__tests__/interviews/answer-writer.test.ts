/**
 * EBATT-713 Sprint 3 cases 6-12 plus amendment cases 10a-10c (A8) and 13 (SPEC §5, plan Phase 3.4):
 * `src/lib/interviews/answer-writer.ts` over real SQLite. State is built through the shipped modules
 * (`startResponses`, `completeInProgressResponses`) wherever they can produce it; the shared adapter
 * in `helpers/sqlite-d1.ts` runs a batch as ONE transaction and reports a `RETURNING` statement's
 * rows through `results`, so amendment A6's count is exercised, not mocked.
 *
 * The seed helpers are copied from `response-queries.test.ts` (which this sprint must not edit), not
 * imported. Does NOT prove: workerd's `db.batch`/`RETURNING` wire behaviour (Sprint 5's probe, with
 * Fallbacks A/B in the plan) or the route layer (Sprints 4-5).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "./helpers/sqlite-d1";
import type { InterviewBankGuideId } from "@/lib/interviews/content/bank-entry";
import {
  findSentInvitation,
  type RespondentInvitation,
  type RespondentStart,
} from "@/lib/interviews/respondent-access";
import {
  completeInProgressResponses,
  listResponses,
  startResponses,
} from "@/lib/interviews/response-queries";
import { pinnedSets, type PinnedSet } from "@/lib/interviews/progress";
import {
  formAnswerProblem,
  listAnswers,
  recordFormAnswer,
} from "@/lib/interviews/answer-writer";

interface RespondentRow {
  id: string;
  invitation_id: string | null;
  status: string;
}

interface AnswerRow {
  id: string;
  response_id: string;
  question_id: string;
  question_rev: number;
  disposition: string;
  answer_text: string | null;
  structured_json: string | null;
  source: string;
  source_message_seqs_json: string | null;
  ai_summary: string | null;
  ai_summary_model: string | null;
}

let sqlite: SqliteDb;
let d1: D1Database;
let runs: RunLog[];

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  sqlite.exec(migrationSql("interview-capture-core"));
  sqlite.exec(migrationSql("interview-copy-email-outcome"));
  ({ db: d1, runs } = createSqliteD1(sqlite));
});

afterEach(() => {
  sqlite.close();
});

/** The invitations' cohort_id foreign key needs a cohort row first. */
function seedCohort(id = "icoh-1"): void {
  sqlite.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', 'invited', 'A4', 'Seeded cohort', 'u-operator-1');
  `);
}

interface SeedInvitation {
  id: string;
  email: string;
  personName?: string | null;
  organisationName?: string | null;
}

function seedInvitation(input: SeedInvitation): void {
  const personName = input.personName === undefined ? null : input.personName;
  const organisationName = input.organisationName === undefined ? null : input.organisationName;
  sqlite.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, person_name, organisation_name, channel_role, status, created_by)
    VALUES ('${input.id}', 'icoh-1', '${input.email}',
            ${personName === null ? "NULL" : `'${personName}'`},
            ${organisationName === null ? "NULL" : `'${organisationName}'`},
            'installer', 'sent', 'u-operator-1');
  `);
}

/** A `sent` invitation, seeded and read back the way the route resolves it. */
async function sentInvitation(input: SeedInvitation): Promise<RespondentInvitation> {
  seedInvitation(input);
  const found = await findSentInvitation(d1, input.email);
  if (!found) throw new Error(`no sent invitation for ${input.email}`);
  return found;
}

function start(over: Partial<RespondentStart> = {}): RespondentStart {
  return {
    invitation: {
      id: "iinv-1",
      cohortId: "icoh-1",
      email: "invited@example.com",
      personName: "Pat Example",
      organisationName: "Example Ltd",
      channelRole: "installer",
      firstOpenedAt: null,
    },
    userId: "u-respondent-1",
    sectors: ["solar_hybrid"],
    sectorOther: null,
    organisationName: null,
    roleTitle: "Field engineer",
    country: "PT",
    ...over,
  };
}

async function respondentRow(invitationId = "iinv-1"): Promise<RespondentRow> {
  const row = await d1
    .prepare("SELECT id, invitation_id, status FROM interview_respondents WHERE invitation_id = ?1")
    .bind(invitationId)
    .first<RespondentRow>();
  if (!row) throw new Error(`no respondent row for ${invitationId}`);
  return row;
}

/** A respondent started on these guides, with its pinned sets read back through `pinnedSets`. */
async function started(
  guides: InterviewBankGuideId[],
): Promise<{ respondentId: string; pinned: PinnedSet[] }> {
  seedCohort();
  const found = await sentInvitation({
    id: "iinv-1",
    email: "invited@example.com",
    personName: "Pat Example",
    organisationName: "Example Ltd",
  });
  await startResponses(d1, start({ invitation: found }), ["form"], guides);
  const respondent = await respondentRow();
  return { respondentId: respondent.id, pinned: pinnedSets(await listResponses(d1, respondent.id)) };
}

async function answerRows(responseId: string): Promise<AnswerRow[]> {
  const { results } = await d1
    .prepare(
      `SELECT id, response_id, question_id, question_rev, disposition, answer_text, structured_json,
              source, source_message_seqs_json, ai_summary, ai_summary_model
         FROM interview_answers WHERE response_id = ?1 ORDER BY rowid`,
    )
    .bind(responseId)
    .all<AnswerRow>();
  return results ?? [];
}

async function answerCount(): Promise<number> {
  const { results } = await d1.prepare("SELECT id FROM interview_answers").all<{ id: string }>();
  return (results ?? []).length;
}

/** The pinned entry for one guide; throws when the fixture does not hold it. */
function forGuide(pinned: readonly PinnedSet[], guideId: InterviewBankGuideId): PinnedSet {
  const entry = pinned.find((candidate) => candidate.set.guideId === guideId);
  if (!entry) throw new Error(`no pinned set for ${guideId}`);
  return entry;
}

describe("EBATT-713 Sprint 3 case 6 — insert", () => {
  it("writes one form row with the trimmed text and the pinned question revision", async () => {
    const { pinned } = await started(["A4"]);
    const outcome = await recordFormAnswer(d1, pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: "  Spoken words  ",
    });

    expect(outcome).toEqual({ kind: "recorded", responseIds: [pinned[0].responseId] });
    const rows = await answerRows(pinned[0].responseId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      question_id: "A4.01",
      question_rev: 1,
      disposition: "answered",
      answer_text: "Spoken words",
      source: "form",
      structured_json: null,
      source_message_seqs_json: null,
      ai_summary: null,
      ai_summary_model: null,
    });
    expect(rows[0].id).toMatch(/^ians_[0-9a-f-]{36}$/);
  });
});

describe("EBATT-713 Sprint 3 case 7 — overwrite in place", () => {
  it("keeps the first row and its id, clearing the text for a declined answer", async () => {
    const { pinned } = await started(["A4"]);
    await recordFormAnswer(d1, pinned, { questionId: "A4.01", disposition: "answered", answerText: "first" });
    const first = (await answerRows(pinned[0].responseId))[0];

    const outcome = await recordFormAnswer(d1, pinned, { questionId: "A4.01", disposition: "declined" });
    expect(outcome).toEqual({ kind: "recorded", responseIds: [pinned[0].responseId] });

    const rows = await answerRows(pinned[0].responseId);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(first.id);
    expect(rows[0].disposition).toBe("declined");
    expect(rows[0].answer_text).toBeNull();
    expect(rows[0].question_rev).toBe(1);
  });
});

describe("EBATT-713 Sprint 3 case 8 — a form write over an AI answer", () => {
  it("clears source_message_seqs, ai_summary and ai_summary_model and keeps the row id", async () => {
    const { pinned } = await started(["A4"]);
    const responseId = pinned[0].responseId;
    sqlite.exec(`
      INSERT INTO interview_answers
        (id, response_id, question_id, question_rev, disposition, answer_text, source,
         source_message_seqs_json, ai_summary, ai_summary_model)
      VALUES ('ians-seeded-ai', '${responseId}', 'A4.02', 1, 'answered', 'ai words', 'ai',
              '[7,8]', 'a summary', 'model-x');
    `);

    const outcome = await recordFormAnswer(d1, pinned, {
      questionId: "A4.02",
      disposition: "answered",
      answerText: "form words",
      structured: { pick: "a" },
    });
    expect(outcome.kind).toBe("recorded");

    const rows = await answerRows(responseId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: "ians-seeded-ai",
      source: "form",
      source_message_seqs_json: null,
      ai_summary: null,
      ai_summary_model: null,
      answer_text: "form words",
      structured_json: '{"pick":"a"}',
    });
  });
});

describe("EBATT-713 Sprint 3 case 9 — an id outside the pinned sets", () => {
  it("returns question_not_in_set and executes no statement", async () => {
    const { pinned } = await started(["A4"]);
    const before = runs.length;

    const outcome = await recordFormAnswer(d1, pinned, { questionId: "A1.01", disposition: "declined" });

    expect(outcome).toEqual({ kind: "question_not_in_set" });
    expect(runs.length).toBe(before);
    expect(await answerCount()).toBe(0);
  });
});

describe("EBATT-713 Sprint 3 case 10 (amendment A8) — a shared question needs its guide", () => {
  it("10a/10b: refuses CC.01 without a guideId, then writes only the named guide's response", async () => {
    const { pinned } = await started(["A3", "A4"]);
    const a3 = forGuide(pinned, "A3");
    const a4 = forGuide(pinned, "A4");

    const refused = await recordFormAnswer(d1, pinned, {
      questionId: "CC.01",
      disposition: "answered",
      answerText: "a fee",
    });
    expect(refused).toEqual({ kind: "guide_required" });
    expect(await answerCount()).toBe(0);

    const named = await recordFormAnswer(d1, pinned, {
      questionId: "CC.01",
      disposition: "answered",
      answerText: "a fee",
      guideId: "A3",
    });
    expect(named).toEqual({ kind: "recorded", responseIds: [a3.responseId] });
    expect(await answerRows(a3.responseId)).toHaveLength(1);
    expect(await answerRows(a4.responseId)).toHaveLength(0);
  });

  it("10c: writes only the A4 response and refuses a guide that is not pinned", async () => {
    const { pinned } = await started(["A3", "A4"]);
    const a3 = forGuide(pinned, "A3");
    const a4 = forGuide(pinned, "A4");

    const named = await recordFormAnswer(d1, pinned, {
      questionId: "CC.01",
      disposition: "answered",
      answerText: "a fee",
      guideId: "A4",
    });
    expect(named).toEqual({ kind: "recorded", responseIds: [a4.responseId] });
    expect(await answerRows(a4.responseId)).toHaveLength(1);
    expect(await answerRows(a3.responseId)).toHaveLength(0);

    const absent = await recordFormAnswer(d1, pinned, {
      questionId: "A5.01",
      disposition: "declined",
      guideId: "A5",
    });
    expect(absent).toEqual({ kind: "question_not_in_set" });
  });
});

describe("EBATT-713 Sprint 3 case 11 — the guard refuses and writes nothing (A4 + A6)", () => {
  it("(a) a completed response reports not_writable and gains no row", async () => {
    const { respondentId, pinned } = await started(["A4"]);
    expect(await completeInProgressResponses(d1, respondentId)).toBe(1);

    const outcome = await recordFormAnswer(d1, pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: "too late",
    });
    expect(outcome).toEqual({ kind: "not_writable" });
    expect(await answerCount()).toBe(0);
  });

  it("(b) a consent at another version reports not_writable and leaves the earlier answer alone", async () => {
    const { respondentId, pinned } = await started(["A4"]);
    await recordFormAnswer(d1, pinned, {
      questionId: "A4.01",
      disposition: "answered",
      answerText: "kept words",
    });
    const kept = (await answerRows(pinned[0].responseId))[0];

    sqlite.exec(`
      UPDATE interview_consents SET consent_text_version = 'consent@0'
       WHERE respondent_id = '${respondentId}' AND superseded_at IS NULL;
    `);

    const outcome = await recordFormAnswer(d1, pinned, {
      questionId: "A4.02",
      disposition: "answered",
      answerText: "lapsed",
    });
    expect(outcome).toEqual({ kind: "not_writable" });

    const rows = await answerRows(pinned[0].responseId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: kept.id,
      disposition: "answered",
      answer_text: "kept words",
    });
  });
});

describe("EBATT-713 Sprint 3 case 12 — formAnswerProblem", () => {
  it("requires text for answered and forbids it elsewhere, then bounds the structured payload", () => {
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "answered", answerText: "   " }))
      .toBe("answer_text_required");
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "answered" }))
      .toBe("answer_text_required");
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "answered", answerText: "words" }))
      .toBeNull();

    expect(formAnswerProblem({ questionId: "A4.01", disposition: "declined", answerText: "x" }))
      .toBe("answer_not_allowed");
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "declined", structured: { a: 1 } }))
      .toBe("answer_not_allowed");
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "not_applicable", answerText: "" }))
      .toBe("answer_not_allowed");
    expect(formAnswerProblem({ questionId: "A4.01", disposition: "declined" })).toBeNull();

    // JSON.stringify({ n: "x".repeat(3993) }).length === 4001; at 3992 it is exactly 4,000.
    expect(formAnswerProblem({
      questionId: "A4.01",
      disposition: "answered",
      answerText: "ok",
      structured: { n: "x".repeat(3993) },
    })).toBe("structured_too_large");
    expect(formAnswerProblem({
      questionId: "A4.01",
      disposition: "answered",
      answerText: "ok",
      structured: { n: "x".repeat(3992) },
    })).toBeNull();
  });
});

describe("EBATT-713 Sprint 3 case 13 — listAnswers", () => {
  it("returns every response's rows oldest first and parses the two JSON columns", async () => {
    const { pinned } = await started(["A3", "A4"]);
    const a3 = forGuide(pinned, "A3");
    const a4 = forGuide(pinned, "A4");
    sqlite.exec(`
      INSERT INTO interview_answers
        (id, response_id, question_id, question_rev, disposition, answer_text, structured_json,
         source, source_message_seqs_json, created_at)
      VALUES ('ians-1', '${a4.responseId}', 'A4.01', 1, 'answered', 'one', '{"k":1}', 'form', '[1,2]',
              '2026-11-15 10:00:01'),
             ('ians-2', '${a3.responseId}', 'A3.01', 1, 'declined', NULL, NULL, 'form', NULL,
              '2026-11-15 10:00:02'),
             ('ians-3', '${a4.responseId}', 'A4.02', 1, 'answered', 'three', NULL, 'ai', NULL,
              '2026-11-15 10:00:03');
    `);

    const answers = await listAnswers(d1, [a4.responseId, a3.responseId]);
    expect(answers.map((answer) => answer.id)).toEqual(["ians-1", "ians-2", "ians-3"]);
    expect(answers[0].structured).toEqual({ k: 1 });
    expect(answers[0].sourceMessageSeqs).toEqual([1, 2]);
    expect(answers[1].structured).toBeNull();
    expect(answers[1].sourceMessageSeqs).toBeNull();
    expect(answers[2].source).toBe("ai");
    expect(await listAnswers(d1, [])).toEqual([]);
  });
});
