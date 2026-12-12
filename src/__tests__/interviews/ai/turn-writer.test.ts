/**
 * EBATT-856 Sprint 3, SPEC §5 Sprint 3 cases 1-9 (plan Phase 3.4). The one-batch turn writer is
 * exercised over real SQLite (`node:sqlite`) through the shared adapter in `../helpers/sqlite-d1.ts`
 * — never a mock of the module under test.
 *
 * Every interview migration on `main` when this sprint was built is applied through `migrationSql`
 * (amendment A2): 0100, 0101, 0111, 0112, 0113 and 0114. The consent row is seeded from
 * `INTERVIEW_ACTIVE_CONSENT_VERSION` (amendment A1), never a version literal.
 *
 * Does NOT prove: D1's `json_each` on the edge or the route layer (AIR_S6 is the caller).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../helpers/sqlite-d1";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { composeNext } from "@/lib/interviews/ai/interviewer-script";
import type { TurnWrite } from "@/lib/interviews/ai/turn-engine";
import { writeTurn } from "@/lib/interviews/ai/turn-writer";

const COHORT_ID = "icoh-856-s3";
const GATE_ID = "igate-856-s3";
const SET = bankSet("A4", "A4@2")!;
const THE_TEXT = "I buy leads from two portals";

let db: SqliteDb;
let d1: D1Database;
let batchCount = 0;
let seeded = 0;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  for (const suffix of [
    "interview-capture-core",
    "interview-capture-transcript-artefacts",
    "interview-cohort-closed-at",
    "interview-copy-email-outcome",
    "interview-message-flow",
    "interview-consent-notice-given",
  ]) {
    db.exec(migrationSql(suffix));
  }
  const base = createSqliteD1(db);
  const innerBatch = base.db.batch.bind(base.db);
  batchCount = 0;
  d1 = {
    ...base.db,
    batch: <T = unknown>(statements: Parameters<D1Database["batch"]>[0]) => {
      batchCount += 1;
      return innerBatch<T>(statements);
    },
  } as unknown as D1Database;
  seeded = 0;
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${COHORT_ID}', 'invited', 'A4', 'EBATT-856 Sprint 3 cohort', 'u-operator-856');
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES ('${GATE_ID}', '${COHORT_ID}', 'v1', 'v1', '["a"]', 'u-operator-856');
  `);
});

afterEach(() => {
  db.close();
});

function quote(value: string): string {
  return `'${value.split("'").join("''")}'`;
}

interface SeedOptions {
  invitationStatus?: string;
  respondentStatus?: string;
  responseStatus?: string;
  superseded?: boolean;
}

interface Chain {
  invitationId: string;
  respondentId: string;
  responseId: string;
}

function seedChain(over: SeedOptions = {}): Chain {
  seeded += 1;
  const suffix = String(seeded);
  const invitationId = `iinv-856-s3-${suffix}`;
  const respondentId = `iresp-856-s3-${suffix}`;
  const responseId = `iresponse-856-s3-${suffix}`;
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, channel_role, status, gate_confirmation_id, created_by)
    VALUES ('${invitationId}', '${COHORT_ID}', 'ra856-s3-${suffix}@e2e.invalid', 'installer',
            '${over.invitationStatus ?? "sent"}', '${GATE_ID}', 'u-operator-856');
    INSERT INTO interview_respondents (id, invitation_id, cohort_id, source, status)
    VALUES ('${respondentId}', '${invitationId}', '${COHORT_ID}', 'invited',
            '${over.respondentStatus ?? "active"}');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES ('${responseId}', '${respondentId}', 'A4', 'A4@2', '${over.responseStatus ?? "in_progress"}');
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
    VALUES ('iconsent-856-s3-${suffix}', '${respondentId}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}',
            '["form","ai"]', 'self', ${over.superseded ? quote("2026-01-01T00:00:00Z") : "NULL"});
  `);
  return { invitationId, respondentId, responseId };
}

/** The typed respondent message AIR_S6 will append before calling the writer. */
function seedTypedMessage(responseId: string, seq: number, text: string): void {
  db.exec(`
    INSERT INTO interview_messages (id, response_id, seq, role, content, question_id)
    VALUES ('imsg-856-s3-${responseId}-${seq}', '${responseId}', ${seq}, 'respondent',
            ${quote(text)}, 'A4.01');
  `);
}

function questionRev(questionId: string): number {
  const question = SET.questions.find((candidate) => candidate.id === questionId);
  if (!question) throw new Error(`question ${questionId} not in A4@2`);
  return question.rev;
}

function questionText(questionId: string): string {
  const question = SET.questions.find((candidate) => candidate.id === questionId);
  if (!question) throw new Error(`question ${questionId} not in A4@2`);
  return question.text;
}

/** A typed `answer` turn: label, ai answer and the next question. */
function typedAnswerWrites(seq: number, text: string): TurnWrite[] {
  return [
    { type: "respondent_label", seq, label: "answer" },
    {
      type: "ai_answer",
      questionId: "A4.01",
      questionRev: questionRev("A4.01"),
      text,
      messageSeq: seq,
    },
    {
      type: "interviewer",
      questionId: "A4.02",
      kind: "ask",
      text: composeNext(questionText("A4.02"), 2, 12, true),
    },
  ];
}

interface AnswerRow {
  answer_text: string | null;
  source: string;
  disposition: string;
  source_message_seqs_json: string | null;
  ai_summary: string | null;
  ai_summary_model: string | null;
}

interface MessageRow {
  seq: number;
  role: string;
  content: string;
  question_id: string | null;
  kind: string | null;
  model_id: string | null;
  tool_calls_json: string | null;
}

async function answers(responseId: string): Promise<AnswerRow[]> {
  const result = await d1
    .prepare(`SELECT answer_text, source, disposition, source_message_seqs_json, ai_summary, ai_summary_model
                FROM interview_answers WHERE response_id = ?1 ORDER BY question_id`)
    .bind(responseId)
    .all<AnswerRow>();
  return result.results ?? [];
}

async function messages(responseId: string): Promise<MessageRow[]> {
  const result = await d1
    .prepare(`SELECT seq, role, content, question_id, kind, model_id, tool_calls_json
                FROM interview_messages WHERE response_id = ?1 ORDER BY seq`)
    .bind(responseId)
    .all<MessageRow>();
  return result.results ?? [];
}

describe("EBATT-856 Sprint 3 — the one-batch turn writer", () => {
  it("writes the label, the ai answer and one interviewer row in a single batch", async () => {
    const { responseId } = seedChain();
    seedTypedMessage(responseId, 1, THE_TEXT);

    const outcome = await writeTurn(d1, { responseId, afterSeq: 1, writes: typedAnswerWrites(1, THE_TEXT) });

    expect(batchCount).toBe(1);
    expect(outcome.kind).toBe("written");
    const rows = await messages(responseId);
    const typed = rows.find((row) => row.seq === 1);
    expect(typed?.kind).toBe("answer");
    expect(typed?.question_id).toBe("A4.01");

    const answer = (await answers(responseId)).find((row) => row.source === "ai");
    expect(answer?.answer_text).toBe(THE_TEXT);
    expect(answer?.source_message_seqs_json).toBe("[1]");
    expect(answer?.ai_summary).toBeNull();
    expect(answer?.ai_summary_model).toBeNull();

    const interviewer = rows.find((row) => row.role === "interviewer");
    expect(interviewer).toBeDefined();
    if (outcome.kind === "written") expect(outcome.interviewerSeq).toBe(interviewer?.seq);
  });

  it("stores the composed reply byte for byte with the next question id and null model fields", async () => {
    const { responseId } = seedChain();
    seedTypedMessage(responseId, 1, THE_TEXT);
    const writes = typedAnswerWrites(1, THE_TEXT);

    await writeTurn(d1, { responseId, afterSeq: 1, writes });

    const interviewer = (await messages(responseId)).find((row) => row.role === "interviewer");
    expect(interviewer?.content).toBe(composeNext(questionText("A4.02"), 2, 12, true));
    expect(interviewer?.question_id).toBe("A4.02");
    expect(interviewer?.kind).toBe("ask");
    expect(interviewer?.model_id).toBeNull();
    expect(interviewer?.tool_calls_json).toBeNull();
  });

  it("never overwrites a pre-existing form answer; the ai upsert writes nothing", async () => {
    const { responseId } = seedChain();
    seedTypedMessage(responseId, 1, THE_TEXT);
    db.exec(`
      INSERT INTO interview_answers
        (id, response_id, question_id, question_rev, disposition, answer_text, source)
      VALUES ('ians-856-s3-form', '${responseId}', 'A4.01', ${questionRev("A4.01")}, 'answered',
              'form text', 'form');
    `);

    const outcome = await writeTurn(d1, { responseId, afterSeq: 1, writes: typedAnswerWrites(1, THE_TEXT) });

    expect(outcome).toEqual({ kind: "not_writable", reason: "answer_not_written" });
    const rows = await answers(responseId);
    expect(rows.filter((row) => row.source === "ai")).toHaveLength(0);
    const form = rows.find((row) => row.source === "form");
    expect(form?.answer_text).toBe("form text");
  });

  it("refuses every statement for a complete response", async () => {
    const { responseId } = seedChain({ responseStatus: "complete" });
    seedTypedMessage(responseId, 1, THE_TEXT);
    const before = { answers: (await answers(responseId)).length, messages: (await messages(responseId)).length };

    const outcome = await writeTurn(d1, { responseId, afterSeq: 1, writes: typedAnswerWrites(1, THE_TEXT) });

    expect(outcome.kind).toBe("not_writable");
    expect((await answers(responseId)).length).toBe(before.answers);
    expect((await messages(responseId)).length).toBe(before.messages);
  });

  it("refuses a withdrawn respondent and an invitation that is not sent", async () => {
    const withdrawn = seedChain({ respondentStatus: "withdrawn" });
    seedTypedMessage(withdrawn.responseId, 1, THE_TEXT);
    const first = await writeTurn(d1, {
      responseId: withdrawn.responseId,
      afterSeq: 1,
      writes: typedAnswerWrites(1, THE_TEXT),
    });
    expect(first.kind).toBe("not_writable");
    expect(await answers(withdrawn.responseId)).toHaveLength(0);
    expect((await messages(withdrawn.responseId)).filter((row) => row.role === "interviewer")).toHaveLength(0);

    const unsent = seedChain({ invitationStatus: "draft" });
    seedTypedMessage(unsent.responseId, 1, THE_TEXT);
    const second = await writeTurn(d1, {
      responseId: unsent.responseId,
      afterSeq: 1,
      writes: typedAnswerWrites(1, THE_TEXT),
    });
    expect(second.kind).toBe("not_writable");
    expect(await answers(unsent.responseId)).toHaveLength(0);
  });

  it("blocks the answer and the reply when no consent is live at the active version", async () => {
    const { responseId } = seedChain({ superseded: true });
    seedTypedMessage(responseId, 1, THE_TEXT);

    const outcome = await writeTurn(d1, { responseId, afterSeq: 1, writes: typedAnswerWrites(1, THE_TEXT) });

    expect(outcome.kind).toBe("not_writable");
    expect(await answers(responseId)).toHaveLength(0);
    expect((await messages(responseId)).filter((row) => row.role === "interviewer")).toHaveLength(0);
  });

  it("writes one interviewer row across two calls with the same afterSeq; the second is guard_refused", async () => {
    const { responseId } = seedChain();
    seedTypedMessage(responseId, 1, THE_TEXT);
    const writes = typedAnswerWrites(1, THE_TEXT);

    const first = await writeTurn(d1, { responseId, afterSeq: 1, writes });
    const second = await writeTurn(d1, { responseId, afterSeq: 1, writes });

    expect(first.kind).toBe("written");
    expect(second).toEqual({ kind: "not_writable", reason: "guard_refused" });
    expect((await messages(responseId)).filter((row) => row.role === "interviewer")).toHaveLength(1);
  });

  it("writes a declined tap as a form answer and refuses the second tap after the same afterSeq", async () => {
    const { responseId } = seedChain();
    seedTypedMessage(responseId, 1, THE_TEXT);
    const writes: TurnWrite[] = [
      { type: "form_answer", questionId: "A4.01", questionRev: questionRev("A4.01"), disposition: "declined" },
      {
        type: "interviewer",
        questionId: "A4.02",
        kind: "ask",
        text: composeNext(questionText("A4.02"), 2, 12, false),
      },
    ];

    const first = await writeTurn(d1, { responseId, afterSeq: 1, writes });
    const second = await writeTurn(d1, { responseId, afterSeq: 1, writes });

    expect(first.kind).toBe("written");
    expect(second).toEqual({ kind: "not_writable", reason: "guard_refused" });
    const row = (await answers(responseId)).find((answer) => answer.disposition === "declined");
    expect(row?.source).toBe("form");
    expect(row?.ai_summary).toBeNull();
    expect((await messages(responseId)).filter((message) => message.role === "interviewer")).toHaveLength(1);
  });

  it("reports label_missing for an absent respondent message and empty without a batch", async () => {
    const { responseId } = seedChain();
    const labelOnly: TurnWrite[] = [{ type: "respondent_label", seq: 7, label: "answer" }];

    const missing = await writeTurn(d1, { responseId, afterSeq: 1, writes: labelOnly });
    expect(missing).toEqual({ kind: "not_writable", reason: "label_missing" });

    batchCount = 0;
    const empty = await writeTurn(d1, { responseId, afterSeq: 1, writes: [] });
    expect(empty).toEqual({ kind: "not_writable", reason: "empty" });
    expect(batchCount).toBe(0);
  });
});
