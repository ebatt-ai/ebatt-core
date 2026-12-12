/**
 * EBATT-859 Sprint 3 (SPEC §5 Sprint 3 cases 1–5, plan §12.4.4): the runner plays design B through
 * `runChatTurn` — open first, typed labels, taps and form re-opens — and records one turn per reply.
 *
 * Real `node:sqlite` through `createEvalDb`; `MockLanguageModelV3` from `ai/test`, never Anthropic;
 * no network, no clock, no randomness. The label queue spends one label per typed message so the
 * reader's retry never quietly turns an exhausted fixture into `unread`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { createEvalDb, runScript, runSuite, type EvalDb } from "../../../scripts/eval/runner";
import { buildReport } from "../../../scripts/eval/report";
import { createSqliteD1 } from "../interviews/helpers/sqlite-d1";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS } from "@/lib/interviews/ai/limits";
import type { EvalAction, EvalScript } from "../../../scripts/eval/types";

const USAGE = {
  inputTokens: { total: 7, noCache: 7, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 3, text: 3, reasoning: 0 },
};

const A4_BANK = bankSet("A4", "A4@2");
if (A4_BANK === null) throw new Error("A4@2 bank must exist");
const CORE = A4_BANK.questions.filter((question) => question.core);

/** One reader label as the structured-output text the SDK parses (`run-turn.test.ts` shape). */
function labelResult(label: string) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify({ result: label }) }],
    finishReason: { unified: "stop" as const, raw: undefined },
    usage: USAGE,
    warnings: [],
  };
}

/** A model that consumes one scripted label per typed message; running out is a loud test bug. */
function labelModel(labels: readonly string[]): MockLanguageModelV3 {
  let call = 0;
  return new MockLanguageModelV3({
    doGenerate: async () => {
      const label = labels[call];
      call += 1;
      if (label === undefined) throw new Error("eval runner test: mock labels exhausted");
      return labelResult(label);
    },
  });
}

/** A model that labels every message `answer`, for the all-answers path. */
function answerModel(): MockLanguageModelV3 {
  return new MockLanguageModelV3({ doGenerate: async () => labelResult("answer") });
}

function answerAction(questionId: string): EvalAction {
  return { kind: "message", text: `Answer for ${questionId}`, intent: { kind: "answer", questionId } };
}

function refusalAction(): EvalAction {
  return { kind: "message", text: "I would rather not say.", intent: { kind: "refusal" } };
}

function tapAction(choice: "declined" | "not_applicable"): EvalAction {
  return { kind: "tap", choice };
}

/** A script keying every core A4@2 question, with optional per-question overrides. */
function answersScript(
  id: string,
  overrides: Readonly<Record<string, readonly EvalAction[]>> = {},
): EvalScript {
  const byQuestion: Record<string, readonly EvalAction[]> = {};
  for (const question of CORE) byQuestion[question.id] = [answerAction(question.id)];
  Object.assign(byQuestion, overrides);
  return {
    id,
    title: `eval ${id}`,
    guideId: "A4",
    version: "A4@2",
    opening: { kind: "message", text: "Hello", intent: { kind: "chat" } },
    onStall: [],
    byQuestion,
  };
}

/** A script answering every core question on the form. */
function formsScript(id: string): EvalScript {
  const byQuestion: Record<string, readonly EvalAction[]> = {};
  for (const question of CORE) {
    byQuestion[question.id] = [
      { kind: "form", questionId: question.id, disposition: "not_applicable" },
    ];
  }
  return {
    id,
    title: `eval ${id}`,
    guideId: "A4",
    version: "A4@2",
    opening: { kind: "message", text: "Hello", intent: { kind: "chat" } },
    onStall: [],
    byQuestion,
  };
}

let env: EvalDb;

beforeEach(() => {
  env = createEvalDb();
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  env.handle.close();
});

describe("EBATT-859 Sprint 3 — the runner plays design B", () => {
  it("R1: the chat opens before the first typed message, with the opening send labelled against A4.01", async () => {
    const model = answerModel();
    const outcome = await runScript(env, answersScript("r1"), model, "mock-eval", 1);

    expect(outcome.ended).toBe("closed");
    expect(outcome.turns?.[0]).toMatchObject({ kind: "ask", questionId: "A4.01" });

    const respondents = outcome.messages.filter((row) => row.role === "respondent");
    expect(respondents[0]).toMatchObject({ content: "Hello", askedQuestionId: "A4.01" });

    const firstAsk = outcome.messages.find(
      (row) => row.role === "interviewer" && row.kind === "ask" && row.questionId === "A4.01",
    );
    expect(firstAsk?.seq).toBeLessThan(respondents[0].seq);
    expect(model.doGenerateCalls.length).toBe(respondents.length);
  });

  it("R2: a form action re-opens the chat, skips the answered question and ends no_target", async () => {
    const model = labelModel(["other"]);
    const outcome = await runScript(env, formsScript("r2"), model, "mock-eval", 1);

    expect(outcome.ended).toBe("no_target");
    expect(model.doGenerateCalls.length).toBe(1);
    expect(outcome.answers.filter((answer) => answer.source === "form")).toHaveLength(CORE.length);
    expect(outcome.answers.every((answer) => answer.disposition === "not_applicable")).toBe(true);
    expect(outcome.turns?.[2]).toMatchObject({ kind: "ask", questionId: "A4.02" });

    const asks = outcome.messages.filter(
      (row) => row.role === "interviewer" && row.kind === "ask" && row.questionId === "A4.01",
    );
    expect(asks).toHaveLength(1);
  });

  it("R3: a disposition tap writes the form answer and asks the next question with no reader call", async () => {
    for (const choice of ["declined", "not_applicable"] as const) {
      const script = answersScript(`r3-${choice}`, { "A4.01": [refusalAction(), tapAction(choice)] });
      const model = labelModel(["other", "refusal", ...CORE.slice(1).map(() => "answer")]);
      const outcome = await runScript(env, script, model, "mock-eval", 1);

      expect(outcome.ended, choice).toBe("closed");
      const a401 = outcome.answers.filter((answer) => answer.questionId === "A4.01");
      expect(a401).toHaveLength(1);
      expect(a401[0]).toMatchObject({ disposition: choice, source: "form" });
      expect(outcome.turns?.[3], choice).toMatchObject({ kind: "ask", questionId: "A4.02" });

      const typedMessages = outcome.messages.filter((row) => row.role === "respondent");
      expect(model.doGenerateCalls.length, choice).toBe(typedMessages.length);
    }
  });

  it("R4: runSuite seeds one chain per script and run", async () => {
    const model = answerModel();
    const outcomes = await runSuite(env, [
      answersScript("s1"),
      answersScript("s2"),
    ], model, "mock-eval", 2);

    expect(outcomes.map((outcome) => [outcome.scriptId, outcome.run, outcome.ended])).toEqual([
      ["s1", 1, "closed"],
      ["s1", 2, "closed"],
      ["s2", 1, "closed"],
      ["s2", 2, "closed"],
    ]);
    const respondents = env.handle.prepare(
      "SELECT COUNT(*) AS n FROM interview_respondents",
    ).all()[0].n;
    const responses = env.handle.prepare(
      "SELECT COUNT(*) AS n FROM interview_responses",
    ).all()[0].n;
    expect(Number(respondents)).toBe(4);
    expect(Number(responses)).toBe(4);
  });

  it("R5: the outcome carries questionId/kind per message and one turn per stored interviewer row", async () => {
    const outcome = await runScript(env, answersScript("r5"), answerModel(), "mock-eval", 1);

    expect(outcome.ended).toBe("closed");
    for (const message of outcome.messages) {
      expect(message.questionId, `seq ${message.seq} questionId`).not.toBeUndefined();
      expect(message.kind, `seq ${message.seq} kind`).not.toBeUndefined();
    }
    const respondents = outcome.messages.filter((row) => row.role === "respondent");
    expect(respondents.every((row) => row.kind === "answer")).toBe(true);

    const interviewers = outcome.messages.filter((row) => row.role === "interviewer");
    expect(interviewers.every((row) =>
      ["ask", "re_ask", "skip_offer", "close"].includes(row.kind ?? ""))).toBe(true);

    const turns = outcome.turns ?? [];
    expect(turns.length).toBe(interviewers.length);
    const contentBySeq = new Map(outcome.messages.map((row) => [row.seq, row.content]));
    for (const turn of turns) {
      expect(contentBySeq.get(turn.interviewerSeq)).toBe(turn.reply);
    }
  });

  it("a refusal left on skip_offer with no tap ends stalled", async () => {
    const script = answersScript("stall", { "A4.01": [refusalAction()] });
    const model = labelModel(["other", "refusal"]);
    const outcome = await runScript(env, script, model, "mock-eval", 1);

    expect(outcome.ended).toBe("stalled");
    expect(outcome.turns?.[2]).toMatchObject({ kind: "skip_offer", questionId: "A4.01" });
  });

  it("R6: a transcript at the cap ends transcript_cap and the report counts it (EBATT-BUGFIX-2844)", async () => {
    const script = answersScript("r6");
    const responseId = `iresponse-eval-${script.id}-1`;
    const big = "x".repeat(INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS);
    let seeded = false;
    const hooked = createSqliteD1(env.handle, (sql) => {
      if (seeded) return;
      if (!/SELECT COALESCE\(SUM\(LENGTH\(content\)\), 0\)/.test(sql)) return;
      seeded = true;
      env.handle.exec(`INSERT INTO interview_messages (id, response_id, seq, role, content, question_id)
        VALUES ('imsg-eval-r6-big', '${responseId}', 99, 'respondent', '${big}', 'A4.01')`);
    });

    const outcome = await runScript(
      { db: hooked.db, handle: env.handle }, script, answerModel(), "mock-eval", 1,
    );
    expect(outcome.ended).toBe("transcript_cap");

    const report = buildReport([outcome], [], {
      generatedAt: "2026-12-04T00:00:00Z", modelId: "mock-eval", runsPerScript: 1,
    });
    expect(report.endings.transcript_cap).toBe(1);
    expect(report.endings.closed).toBe(0);
    expect(report.totals.interviews).toBe(1);
  });
});
