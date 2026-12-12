/**
 * EBATT-859 Sprint 1, SPEC §5 Sprint 1 cases 1–9 (plan Phase 5.4). The scripted turn is exercised
 * over real SQLite (`node:sqlite`) through the shared adapter in `../helpers/sqlite-d1.ts` — never a
 * mock of the module under test.
 *
 * Every interview migration on `main` when this sprint was built is applied through `migrationSql`
 * (amendment A2): 0100, 0101, 0111, 0112, 0113 and 0114. The consent row is seeded from
 * `INTERVIEW_ACTIVE_CONSENT_VERSION`, never a version literal.
 *
 * Does NOT prove: D1's `json_each` on the edge, the route envelope or the client (Sprint 2).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../helpers/sqlite-d1";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import {
  composeNext,
  composeOpening,
  composePass,
  composeSkip,
} from "@/lib/interviews/ai/interviewer-script";
import type { ChatTarget } from "@/lib/interviews/ai/turn";
import { appendTypedMessage, runChatTurn } from "@/lib/interviews/ai/run-turn";

const COHORT_ID = "icoh-859-s1";
const GATE_ID = "igate-859-s1";
const SET = bankSet("A4", "A4@2")!;
const CORE_IDS = SET.questions.filter((question) => question.core).map((question) => question.id);
const THE_TEXT = "We run two VRLA strings at the substation";
const RACE_TEXT = "A racing open wrote this line";
const USAGE = {
  inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
};

let db: SqliteDb;
let d1: D1Database;
let batchCount = 0;
let seeded = 0;
let beforeBatch: (() => void) | null = null;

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
  beforeBatch = null;
  d1 = {
    ...base.db,
    batch: <T = unknown>(statements: Parameters<D1Database["batch"]>[0]) => {
      batchCount += 1;
      if (beforeBatch !== null) {
        const hook = beforeBatch;
        beforeBatch = null;
        hook();
      }
      return innerBatch<T>(statements);
    },
  } as unknown as D1Database;
  seeded = 0;
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${COHORT_ID}', 'invited', 'A4', 'EBATT-859 Sprint 1 cohort', 'u-operator-859');
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES ('${GATE_ID}', '${COHORT_ID}', 'v1', 'v1', '["a"]', 'u-operator-859');
  `);
});

afterEach(() => {
  db.close();
});

function quote(value: string): string {
  return `'${value.split("'").join("''")}'`;
}

interface Chain {
  invitationId: string;
  respondentId: string;
  responseId: string;
}

function seedChain(): Chain {
  seeded += 1;
  const suffix = String(seeded);
  const invitationId = `iinv-859-s1-${suffix}`;
  const respondentId = `iresp-859-s1-${suffix}`;
  const responseId = `iresponse-859-s1-${suffix}`;
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, channel_role, status, gate_confirmation_id, created_by)
    VALUES ('${invitationId}', '${COHORT_ID}', 'ra859-s1-${suffix}@e2e.invalid', 'installer',
            'sent', '${GATE_ID}', 'u-operator-859');
    INSERT INTO interview_respondents (id, invitation_id, cohort_id, source, status)
    VALUES ('${respondentId}', '${invitationId}', '${COHORT_ID}', 'invited', 'active');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES ('${responseId}', '${respondentId}', 'A4', 'A4@2', 'in_progress');
    INSERT INTO interview_consents
      (id, respondent_id, consent_text_version, modes_json, method, superseded_at)
    VALUES ('iconsent-859-s1-${suffix}', '${respondentId}', '${INTERVIEW_ACTIVE_CONSENT_VERSION}',
            '["form","ai"]', 'self', NULL);
  `);
  return { invitationId, respondentId, responseId };
}

function targetOf(chain: Chain, answeredIds: string[] = []): ChatTarget {
  return { responseId: chain.responseId, set: SET, answeredIds, remainingIds: [] };
}

function questionText(questionId: string): string {
  const question = SET.questions.find((candidate) => candidate.id === questionId);
  if (!question) throw new Error(`question ${questionId} not in A4@2`);
  return question.text;
}

function questionRev(questionId: string): number {
  const question = SET.questions.find((candidate) => candidate.id === questionId);
  if (!question) throw new Error(`question ${questionId} not in A4@2`);
  return question.rev;
}

interface MessageRow {
  seq: number;
  role: string;
  content: string;
  question_id: string | null;
  kind: string | null;
  model_id: string | null;
}

async function messages(responseId: string): Promise<MessageRow[]> {
  const result = await d1
    .prepare(`SELECT seq, role, content, question_id, kind, model_id
                FROM interview_messages WHERE response_id = ?1 ORDER BY seq`)
    .bind(responseId)
    .all<MessageRow>();
  return result.results ?? [];
}

interface AnswerRow {
  answer_text: string | null;
  source: string;
  disposition: string;
  source_message_seqs_json: string | null;
}

async function answers(responseId: string): Promise<AnswerRow[]> {
  const result = await d1
    .prepare(`SELECT answer_text, source, disposition, source_message_seqs_json
                FROM interview_answers WHERE response_id = ?1 ORDER BY question_id`)
    .bind(responseId)
    .all<AnswerRow>();
  return result.results ?? [];
}

function seedFormAnswer(responseId: string, questionId: string): void {
  db.exec(`
    INSERT INTO interview_answers
      (id, response_id, question_id, question_rev, disposition, answer_text, source)
    VALUES ('ians-859-s1-${responseId}-${questionId}', '${responseId}', '${questionId}',
            ${questionRev(questionId)}, 'answered', 'form text', 'form');
  `);
}

function seedMessage(
  responseId: string,
  seq: number,
  role: string,
  content: string,
  questionId: string | null,
  kind: string | null,
): void {
  db.exec(`
    INSERT INTO interview_messages (id, response_id, seq, role, content, question_id, kind)
    VALUES ('imsg-859-s1-${responseId}-${seq}', '${responseId}', ${seq}, '${role}',
            ${quote(content)}, ${questionId === null ? "NULL" : quote(questionId)},
            ${kind === null ? "NULL" : quote(kind)});
  `);
}

/** A model whose every call returns `{"result":"<label>"}` with the 7/3 usage. */
function mockLabel(label: string): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doGenerate: async () => ({
      content: [{ type: "text" as const, text: JSON.stringify({ result: label }) }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: USAGE,
      warnings: [],
    }),
  });
}

/** A model whose every call throws, so the reader exhausts both attempts and returns `unread`. */
function mockThrowingModel(): MockLanguageModelV3 {
  return new MockLanguageModelV3({
    doGenerate: async () => {
      throw new Error("reader unavailable");
    },
  });
}

function openBody() {
  return { type: "open" as const };
}

describe("EBATT-859 Sprint 1 — the scripted chat turn", () => {
  it("case 1: an open on an empty transcript writes exactly one A4.01 ask", async () => {
    const chain = seedChain();
    const target = targetOf(chain);

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case1", startedAt: 0, body: openBody(),
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.reply).toBe(composeOpening(questionText("A4.01"), 1, 12));
    expect(outcome.reply.kind).toBe("ask");
    expect(outcome.reply.questionId).toBe("A4.01");
    expect(outcome.reply.buttons).toEqual(["declined", "not_applicable"]);

    const rows = await messages(chain.responseId);
    const interviewer = rows.filter((row) => row.role === "interviewer");
    expect(interviewer).toHaveLength(1);
    expect(interviewer[0]).toMatchObject({ kind: "ask", question_id: "A4.01" });
    expect(rows.filter((row) => row.role === "respondent")).toHaveLength(0);
    expect(batchCount).toBe(1);
  });

  it("case 2: a second open returns the stored row and adds no write", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    const first = await runChatTurn({
      db: d1, target, requestId: "req-859-case2-a", startedAt: 0, body: openBody(),
    });
    if (first.kind !== "reply") throw new Error("expected a reply");

    batchCount = 0;
    const second = await runChatTurn({
      db: d1, target, requestId: "req-859-case2-b", startedAt: 0, body: openBody(),
    });

    expect(second.kind).toBe("reply");
    if (second.kind !== "reply") return;
    expect(second.reply.reply).toBe(first.reply.reply);
    expect(second.reply.questionId).toBe("A4.01");
    expect(batchCount).toBe(0);
    expect((await messages(chain.responseId)).filter((row) => row.role === "interviewer")).toHaveLength(1);
  });

  it("case 2 race: an open that loses the append race returns the racing row", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    beforeBatch = () => {
      // Insert the new-style ask row the winner wrote, before the writer's batch runs.
      seedMessage(chain.responseId, 1, "interviewer", RACE_TEXT, "A4.01", "ask");
    };

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case2-race", startedAt: 0, body: openBody(),
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.reply).toBe(RACE_TEXT);
    expect(outcome.reply.questionId).toBe("A4.01");
    const asks = (await messages(chain.responseId))
      .filter((row) => row.role === "interviewer" && row.kind === "ask");
    expect(asks).toHaveLength(1);
  });

  it("case 3: a form-answered cursor writes the A4.02 ask and skips A4.01", async () => {
    const chain = seedChain();
    seedFormAnswer(chain.responseId, "A4.01");
    const target = targetOf(chain, ["A4.01"]);

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case3", startedAt: 0, body: openBody(),
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.questionId).toBe("A4.02");
    expect(outcome.reply.reply).toBe(composeOpening(questionText("A4.02"), 2, 12));
    const interviewer = (await messages(chain.responseId)).filter((row) => row.role === "interviewer");
    expect(interviewer).toHaveLength(1);
    expect(interviewer[0]).toMatchObject({ kind: "ask", question_id: "A4.02" });
  });

  it("case 4: a typed answer writes one batch with the label, the ai answer and the next ask", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    const appended = await appendTypedMessage(d1, target, THE_TEXT);
    if (!("seq" in appended)) throw new Error("expected an append");
    batchCount = 0;

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case4", startedAt: 0,
      body: { type: "typed", text: THE_TEXT, seq: appended.seq },
      model: mockLabel("answer"),
    });

    expect(batchCount).toBe(1);
    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    const rows = await messages(chain.responseId);
    expect(rows.find((row) => row.seq === appended.seq)).toMatchObject({
      role: "respondent", kind: "answer", question_id: "A4.01",
    });
    const aiAnswer = (await answers(chain.responseId)).find((row) => row.source === "ai");
    expect(aiAnswer?.answer_text).toBe(THE_TEXT);
    expect(aiAnswer?.source_message_seqs_json).toBe(`[${appended.seq}]`);
    const interviewer = rows.find((row) => row.role === "interviewer");
    expect(interviewer?.content).toBe(composeNext(questionText("A4.02"), 2, 12, true));
    expect(interviewer?.question_id).toBe("A4.02");
    expect(outcome.reply.reply).toBe(interviewer?.content);
  });

  it("case 5: refusal and not_applicable write the label and a skip offer, no answer, cursor stays A4.01", async () => {
    for (const [label, text] of [
      ["refusal", "I would rather not answer that"],
      ["not_applicable", "We only run diesel generators, so this setup does not describe us"],
    ] as const) {
      const chain = seedChain();
      const target = targetOf(chain);
      const appended = await appendTypedMessage(d1, target, text);
      if (!("seq" in appended)) throw new Error("expected an append");

      const outcome = await runChatTurn({
        db: d1, target, requestId: `req-859-case5-${label}`, startedAt: 0,
        body: { type: "typed", text, seq: appended.seq },
        model: mockLabel(label),
      });

      expect(outcome.kind).toBe("reply");
      if (outcome.kind !== "reply") continue;
      expect(outcome.reply.kind).toBe("skip_offer");
      expect(outcome.reply.reply).toBe(composeSkip());
      expect(outcome.reply.buttons).toEqual(["declined", "not_applicable", "that_is_my_answer"]);
      expect(await answers(chain.responseId)).toHaveLength(0);
      const rows = await messages(chain.responseId);
      expect(rows.find((row) => row.seq === appended.seq)?.kind).toBe(label);
      const interviewer = rows.filter((row) => row.role === "interviewer");
      expect(interviewer).toHaveLength(1);
      expect(interviewer[0]).toMatchObject({ kind: "skip_offer", question_id: "A4.01" });
    }
  });

  it("case 6: two 'other' replies re-ask, the third passes to A4.02", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    const model = mockLabel("other");

    for (let turn = 1; turn <= 3; turn += 1) {
      const appended = await appendTypedMessage(d1, target, `other ${turn}`);
      if (!("seq" in appended)) throw new Error("expected an append");
      const outcome = await runChatTurn({
        db: d1, target, requestId: `req-859-case6-${turn}`, startedAt: 0,
        body: { type: "typed", text: `other ${turn}`, seq: appended.seq },
        model,
      });
      if (outcome.kind !== "reply") throw new Error("expected a reply");
      if (turn <= 2) {
        expect(outcome.reply.kind).toBe("re_ask");
        expect(outcome.reply.questionId).toBe("A4.01");
      } else {
        expect(outcome.reply.kind).toBe("ask");
        expect(outcome.reply.questionId).toBe("A4.02");
        expect(outcome.reply.reply).toBe(composePass(questionText("A4.02"), 2, 12));
      }
    }
    const interviewer = (await messages(chain.responseId)).filter((row) => row.role === "interviewer");
    expect(interviewer.map((row) => row.kind)).toEqual(["re_ask", "re_ask", "ask"]);
  });

  it("case 7: declined and not_applicable write a form answer and the A4.02 ask", async () => {
    for (const choice of ["declined", "not_applicable"] as const) {
      const chain = seedChain();
      const target = targetOf(chain);
      const outcome = await runChatTurn({
        db: d1, target, requestId: `req-859-case7-${choice}`, startedAt: 0,
        body: { type: "tap", choice },
      });
      expect(outcome.kind).toBe("reply");
      if (outcome.kind !== "reply") continue;
      expect(outcome.reply.questionId).toBe("A4.02");
      const answer = (await answers(chain.responseId)).find((row) => row.source === "form");
      expect(answer?.disposition).toBe(choice);
      const interviewer = (await messages(chain.responseId)).filter((row) => row.role === "interviewer");
      expect(interviewer[0]).toMatchObject({ kind: "ask", question_id: "A4.02" });
      expect(interviewer[0].content).toBe(composeNext(questionText("A4.02"), 2, 12, false));
    }
  });

  it("case 7: 'that_is_my_answer' promotes a pending refusal and advances", async () => {
    const chain = seedChain();
    seedMessage(chain.responseId, 1, "respondent", "That was my real answer", "A4.01", "refusal");
    const target = targetOf(chain);

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case7-promote", startedAt: 0,
      body: { type: "tap", choice: "that_is_my_answer" },
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.questionId).toBe("A4.02");
    const rows = await messages(chain.responseId);
    expect(rows.find((row) => row.seq === 1)?.kind).toBe("choice");
    const aiAnswer = (await answers(chain.responseId)).find((row) => row.source === "ai");
    expect(aiAnswer?.answer_text).toBe("That was my real answer");
    expect(rows.filter((row) => row.role === "interviewer")[0]).toMatchObject({
      kind: "ask", question_id: "A4.02",
    });
  });

  it("case 7: 'that_is_my_answer' with no pending message returns the skip line and writes nothing", async () => {
    const chain = seedChain();
    const target = targetOf(chain);

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case7-empty", startedAt: 0,
      body: { type: "tap", choice: "that_is_my_answer" },
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.reply).toBe(composeSkip());
    expect(outcome.reply.kind).toBe("skip_offer");
    expect(outcome.reply.buttons).toEqual(["declined", "not_applicable", "that_is_my_answer"]);
    expect(batchCount).toBe(0);
    expect(await messages(chain.responseId)).toHaveLength(0);
    expect(await answers(chain.responseId)).toHaveLength(0);
  });

  it("case 8: no model marks the appended message unread and writes no other row", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    const appended = await appendTypedMessage(d1, target, THE_TEXT);
    if (!("seq" in appended)) throw new Error("expected an append");
    batchCount = 0;

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-case8", startedAt: 0,
      body: { type: "typed", text: THE_TEXT, seq: appended.seq },
    });

    expect(outcome).toEqual({ kind: "unread", seq: appended.seq });
    expect((await messages(chain.responseId)).find((row) => row.seq === appended.seq)?.kind).toBe("unread");
    expect(await answers(chain.responseId)).toHaveLength(0);
    expect(batchCount).toBe(0);
  });

  it("case 8: a model whose reader fails marks the row unread, writes nothing and logs unread", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const chain = seedChain();
      const target = targetOf(chain);
      const appended = await appendTypedMessage(d1, target, THE_TEXT);
      if (!("seq" in appended)) throw new Error("expected an append");
      batchCount = 0;

      const outcome = await runChatTurn({
        db: d1, target, requestId: "req-859-reader-unread", startedAt: 0,
        body: { type: "typed", text: THE_TEXT, seq: appended.seq },
        model: mockThrowingModel(),
      });

      expect(outcome).toEqual({ kind: "unread", seq: appended.seq });
      expect((await messages(chain.responseId)).find((row) => row.seq === appended.seq)?.kind)
        .toBe("unread");
      expect(await answers(chain.responseId)).toHaveLength(0);
      expect(batchCount).toBe(0);
      const line = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
      expect(line.label).toBe("unread");
      expect(line.inputTokens).toBeNull();
      expect(line.outputTokens).toBeNull();
    } finally {
      spy.mockRestore();
    }
  });

  it("case 8: no model against a completed response returns guard_refused and leaves the row unlabelled", async () => {
    const chain = seedChain();
    const target = targetOf(chain);
    const appended = await appendTypedMessage(d1, target, THE_TEXT);
    if (!("seq" in appended)) throw new Error("expected an append");
    // The append succeeded while the response was in progress; completing it trips markUnread's guard.
    db.exec(`UPDATE interview_responses SET status = 'complete' WHERE id = '${chain.responseId}'`);
    batchCount = 0;

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-guard-refused", startedAt: 0,
      body: { type: "typed", text: THE_TEXT, seq: appended.seq },
    });

    expect(outcome).toEqual({ kind: "not_writable", reason: "guard_refused" });
    expect((await messages(chain.responseId)).find((row) => row.seq === appended.seq)?.kind)
      .toBeNull();
    expect(batchCount).toBe(0);
  });

  it("case 8: appendTypedMessage returns no_cursor when every core question is answered", async () => {
    const chain = seedChain();
    const target = targetOf(chain, [...CORE_IDS]);

    expect(await appendTypedMessage(d1, target, THE_TEXT)).toEqual({ kind: "no_cursor" });
    expect(await messages(chain.responseId)).toHaveLength(0);
  });

  it("case 9: each turn logs exactly the seven keys and no text", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const openChain = seedChain();
      const openTarget = targetOf(openChain);
      await runChatTurn({
        db: d1, target: openTarget, requestId: "req-859-case9-open", startedAt: 0, body: openBody(),
      });

      const typedChain = seedChain();
      const typedTarget = targetOf(typedChain);
      const appended = await appendTypedMessage(d1, typedTarget, THE_TEXT);
      if (!("seq" in appended)) throw new Error("expected an append");
      await runChatTurn({
        db: d1, target: typedTarget, requestId: "req-859-case9-typed", startedAt: 0,
        body: { type: "typed", text: THE_TEXT, seq: appended.seq },
        model: mockLabel("answer"),
      });

      expect(spy).toHaveBeenCalledTimes(2);
      const openLine = JSON.parse(String(spy.mock.calls[0][0])) as Record<string, unknown>;
      expect(Object.keys(openLine).sort()).toEqual([
        "event", "inputTokens", "label", "ms", "outputTokens", "requestId",
      ]);
      expect(openLine.event).toBe("interview_chat_turn");
      expect(openLine.requestId).toBe("req-859-case9-open");
      expect(openLine.label).toBe("open");
      expect(typeof openLine.ms).toBe("number");
      expect(openLine.inputTokens).toBeNull();
      expect(openLine.outputTokens).toBeNull();

      const typedLineText = String(spy.mock.calls[1][0]);
      const typedLine = JSON.parse(typedLineText) as Record<string, unknown>;
      expect(typedLine.label).toBe("answer");
      expect(typedLine.inputTokens).toBe(7);
      expect(typedLine.outputTokens).toBe(3);
      expect(typedLineText).not.toContain(THE_TEXT);
      expect(typedLineText).not.toContain(questionText("A4.02"));
    } finally {
      spy.mockRestore();
    }
  });

  it("an open on a stored close row returns that close row", async () => {
    const chain = seedChain();
    seedMessage(chain.responseId, 1, "interviewer", "That was the last question.", null, "close");
    const target = targetOf(chain);

    const outcome = await runChatTurn({
      db: d1, target, requestId: "req-859-close", startedAt: 0, body: openBody(),
    });

    expect(outcome.kind).toBe("reply");
    if (outcome.kind !== "reply") return;
    expect(outcome.reply.kind).toBe("close");
    expect(outcome.reply.reply).toBe("That was the last question.");
    expect(outcome.reply.buttons).toEqual([]);
  });

  it("a tap or typed body with no cursor returns no_cursor", async () => {
    const chain = seedChain();
    const target = targetOf(chain, [...CORE_IDS]);

    const tap = await runChatTurn({
      db: d1, target, requestId: "req-859-nocursor-tap", startedAt: 0,
      body: { type: "tap", choice: "declined" },
    });
    const typed = await runChatTurn({
      db: d1, target, requestId: "req-859-nocursor-typed", startedAt: 0,
      body: { type: "typed", text: THE_TEXT, seq: 1 },
      model: mockLabel("answer"),
    });

    expect(tap).toEqual({ kind: "no_cursor" });
    expect(typed).toEqual({ kind: "no_cursor" });
  });

  it("propagates a D1 batch failure and writes no partial answer (EBATT-BUGFIX-2844)", async () => {
    const spy = vi.spyOn(console, "info").mockImplementation(() => undefined);
    try {
      const chain = seedChain();
      const target = targetOf(chain);
      const appended = await appendTypedMessage(d1, target, THE_TEXT);
      if (!("seq" in appended)) throw new Error("expected an append");
      const hooked = createSqliteD1(db, (sql) => {
        if (/\bINSERT INTO interview_answers\b/i.test(sql)) {
          throw new Error("simulated D1 batch failure");
        }
      });

      await expect(runChatTurn({
        db: hooked.db, target, requestId: "req-2844-batch", startedAt: 0,
        body: { type: "typed", text: THE_TEXT, seq: appended.seq },
        model: mockLabel("answer"),
      })).rejects.toThrow("simulated D1 batch failure");

      // Today the rejection propagates to the route (withRespondent -> 500) and the atomic batch
      // rolls back, so no partial label, answer or interviewer row survives.
      expect(await answers(chain.responseId)).toHaveLength(0);
      const rows = await messages(chain.responseId);
      expect(rows.find((row) => row.seq === appended.seq)?.kind).toBeNull();
      expect(rows.filter((row) => row.role === "interviewer")).toHaveLength(0);
    } finally {
      spy.mockRestore();
    }
  });
});
