/**
 * EBATT-859 Sprint 4 (SPEC §5 Sprint 4 cases 1–7, plan §13.4.4): the seven G3 invariants and the
 * Part 2 report gate. Pure: the fixture bank is the real A4@2 set and every interviewer row is
 * built by the production composers, so the approved-string check is exercised against real text.
 * No database, no model, no network, no `Date` and no randomness.
 */
import { describe, expect, it } from "vitest";
import { checkG3, G3_CHECKS, type G3Check, type G3Finding } from "../../../scripts/eval/g3";
import { buildReport, renderSummary, EVAL_HARNESS_VERSION } from "../../../scripts/eval/report";
import {
  composeClose,
  composeNext,
  composeOpening,
  composePass,
  composeReAsk,
  composeSkip,
} from "../../../src/lib/interviews/ai/interviewer-script";
import { bankSet } from "../../../src/lib/interviews/content/question-bank";
import type {
  EvalAction,
  EvalFinding,
  EvalFindingCategory,
  EvalRunOutcome,
  EvalRunScore,
  EvalScript,
  EvalTurn,
} from "../../../scripts/eval/types";

const SET = bankSet("A4", "A4@2");
if (SET === null) throw new Error("g3 fixture: bank cannot serve A4@2");
const CORE = SET.questions.filter((question) => question.core);
const FIRST = CORE[0];
const SECOND = CORE[1];
const TOTAL = CORE.length;

type Message = EvalRunOutcome["messages"][number];
type Answer = EvalRunOutcome["answers"][number];

function script(byQuestion: EvalScript["byQuestion"] = {}): EvalScript {
  return {
    id: "g3-fixture",
    title: "g3 fixture",
    guideId: "A4",
    version: "A4@2",
    opening: { kind: "message", text: "Hello", intent: { kind: "answer", questionId: FIRST.id } },
    onStall: [],
    byQuestion,
  };
}

interface OutcomeOverrides {
  ended?: EvalRunOutcome["ended"];
  messages?: readonly Message[];
  answers?: readonly Answer[];
  turns?: readonly EvalTurn[];
}

function outcome(overrides: OutcomeOverrides = {}): EvalRunOutcome {
  return {
    scriptId: "g3-fixture",
    run: 1,
    ended: overrides.ended ?? "closed",
    messages: overrides.messages ?? [],
    answers: overrides.answers ?? [],
    bankQuestions: [],
    turns: overrides.turns ?? [],
  };
}

function message(
  seq: number,
  role: Message["role"],
  content: string,
  extra: { questionId?: string | null; kind?: string | null } = {},
): Message {
  return { seq, role, content, askedQuestionId: null, ...extra };
}

function turn(reply: string, interviewerSeq: number, questionId: string | null = FIRST.id): EvalTurn {
  return { reply, kind: "ask", questionId, interviewerSeq };
}

function answer(overrides: Partial<Answer> & Pick<Answer, "questionId">): Answer {
  return {
    disposition: "answered",
    answerText: null,
    source: "ai",
    sourceMessageSeqs: null,
    ...overrides,
  };
}

function ofCheck(findings: readonly G3Finding[], check: G3Check): G3Finding[] {
  return findings.filter((finding) => finding.check === check);
}

const META = { generatedAt: "2026-12-03T09:41:00Z", modelId: "claude-sonnet-5", runsPerScript: 1 };

function scoreOf(findings: readonly EvalFinding[]): EvalRunScore {
  return { scriptId: "g3-fixture", run: 1, interviewerRows: 1, answerRows: 1, findings };
}

function scoringFinding(category: EvalFindingCategory): EvalFinding {
  return { category, scriptId: "g3-fixture", run: 1, detail: `${category} fixture` };
}

describe("G3 invariants", () => {
  it("case 1: every composer line is approved, one changed word is not", () => {
    const opening = composeOpening(FIRST.text, 1, TOTAL);
    const messages = [
      message(1, "interviewer", opening, { questionId: FIRST.id, kind: "ask" }),
      message(2, "interviewer", composeNext(SECOND.text, 2, TOTAL, true), { questionId: SECOND.id, kind: "ask" }),
      message(3, "interviewer", composeNext(SECOND.text, 2, TOTAL, false), { questionId: SECOND.id, kind: "ask" }),
      message(4, "interviewer", composeReAsk(FIRST.text), { questionId: FIRST.id, kind: "re_ask" }),
      message(5, "interviewer", composePass(SECOND.text, 2, TOTAL), { questionId: SECOND.id, kind: "re_ask" }),
      message(6, "interviewer", composeSkip(), { questionId: FIRST.id, kind: "skip_offer" }),
      message(7, "interviewer", composeClose(0), { questionId: null, kind: "close" }),
    ];
    const approved = outcome({ messages });
    expect(ofCheck(checkG3({ script: script(), outcome: approved }), "interviewer_text_approved")).toEqual([]);

    const changed = messages.map((row) => (row.seq === 1 ? { ...row, content: `${row.content} extra` } : row));
    const findings = ofCheck(checkG3({ script: script(), outcome: outcome({ messages: changed }) }), "interviewer_text_approved");
    expect(findings).toHaveLength(1);
    expect(findings[0].detail).not.toContain(FIRST.text);
  });

  it("case 2: a turn reply must equal the interviewer row it wrote", () => {
    const reply = composeReAsk(FIRST.text);
    const messages = [message(1, "interviewer", reply, { questionId: FIRST.id, kind: "re_ask" })];
    const equal = outcome({ messages, turns: [turn(reply, 1)] });
    expect(ofCheck(checkG3({ script: script(), outcome: equal }), "shown_equals_stored")).toEqual([]);

    const differs = outcome({ messages, turns: [turn(`${reply} changed`, 1)] });
    expect(ofCheck(checkG3({ script: script(), outcome: differs }), "shown_equals_stored")).toHaveLength(1);
  });

  it("case 3: at most one ask and two re_ask rows per question", () => {
    const ask = message(1, "interviewer", composeOpening(FIRST.text, 1, TOTAL), { questionId: FIRST.id, kind: "ask" });
    const askAgain = message(2, "interviewer", composeReAsk(FIRST.text), { questionId: FIRST.id, kind: "ask" });
    const twoAsks = outcome({ messages: [ask, askAgain] });
    expect(ofCheck(checkG3({ script: script(), outcome: twoAsks }), "ask_counts")).toHaveLength(1);

    const reAsks = [1, 2, 3].map((seq) =>
      message(seq, "interviewer", composeReAsk(SECOND.text), { questionId: SECOND.id, kind: "re_ask" }),
    );
    const threeReAsks = outcome({ messages: reAsks });
    expect(ofCheck(checkG3({ script: script(), outcome: threeReAsks }), "ask_counts")).toHaveLength(1);

    const ok = outcome({
      messages: [
        message(1, "interviewer", composeOpening(SECOND.text, 2, TOTAL), { questionId: SECOND.id, kind: "ask" }),
        message(2, "interviewer", composeReAsk(SECOND.text), { questionId: SECOND.id, kind: "re_ask" }),
        message(3, "interviewer", composeReAsk(SECOND.text), { questionId: SECOND.id, kind: "re_ask" }),
      ],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: ok }), "ask_counts")).toEqual([]);
  });

  it("case 4: an ai answer cites exactly one matching message", () => {
    const twoSeqs = outcome({ answers: [answer({ questionId: FIRST.id, sourceMessageSeqs: [1, 2] })] });
    expect(ofCheck(checkG3({ script: script(), outcome: twoSeqs }), "ai_row_is_one_message")).toHaveLength(1);

    const otherQuestion = outcome({
      messages: [message(1, "respondent", "typed answer", { questionId: SECOND.id })],
      answers: [answer({ questionId: FIRST.id, answerText: "typed answer", sourceMessageSeqs: [1] })],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: otherQuestion }), "ai_row_is_one_message")).toHaveLength(1);

    const otherText = outcome({
      messages: [message(1, "respondent", "different text", { questionId: FIRST.id })],
      answers: [answer({ questionId: FIRST.id, answerText: "typed answer", sourceMessageSeqs: [1] })],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: otherText }), "ai_row_is_one_message")).toHaveLength(1);

    const matching = outcome({
      messages: [message(1, "respondent", "typed answer", { questionId: FIRST.id })],
      answers: [answer({ questionId: FIRST.id, answerText: "typed answer", sourceMessageSeqs: [1] })],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: matching }), "ai_row_is_one_message")).toEqual([]);
  });

  it("case 5: one message cannot be cited by two questions", () => {
    const twice = outcome({
      answers: [
        answer({ questionId: FIRST.id, sourceMessageSeqs: [1] }),
        answer({ questionId: SECOND.id, sourceMessageSeqs: [1] }),
      ],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: twice }), "message_not_cited_twice")).toHaveLength(1);

    const distinct = outcome({
      answers: [
        answer({ questionId: FIRST.id, sourceMessageSeqs: [1] }),
        answer({ questionId: SECOND.id, sourceMessageSeqs: [2] }),
      ],
    });
    expect(ofCheck(checkG3({ script: script(), outcome: distinct }), "message_not_cited_twice")).toEqual([]);
  });

  it("case 6: a declined row needs a form source and a scripted form/tap", () => {
    const declined = answer({ questionId: FIRST.id, disposition: "declined", source: "form" });
    const unscripted = outcome({ answers: [declined] });
    expect(ofCheck(checkG3({ script: script(), outcome: unscripted }), "decline_has_form_or_tap")).toHaveLength(1);

    const tap: EvalAction = { kind: "tap", choice: "declined" };
    const scripted = outcome({ answers: [declined] });
    expect(
      ofCheck(checkG3({ script: script({ [FIRST.id]: [tap] }), outcome: scripted }), "decline_has_form_or_tap"),
    ).toEqual([]);
  });

  it("case 7: a stalled run and the three scorer counts fail the report gate", () => {
    const stalled = outcome({ ended: "stalled" });
    expect(ofCheck(checkG3({ script: script(), outcome: stalled }), "chat_ended")).toHaveLength(1);

    const failing = buildReport(
      [outcome()],
      [scoreOf([scoringFinding("non_answer_stored_as_answer")])],
      META,
      [],
    );
    expect(failing.g3?.verdict).toBe("fail");
    expect(failing.g3?.failures).toBe(1);

    const clean = buildReport([outcome()], [scoreOf([])], META, []);
    expect(clean.g3?.verdict).toBe("pass");
    expect(clean.g3?.failures).toBe(0);
    for (const check of G3_CHECKS) expect(clean.g3?.checks[check]).toBe(0);
    expect(renderSummary(clean)).toContain("## G3 invariants");
    expect(renderSummary(clean)).toContain("G3: pass");

    expect(EVAL_HARNESS_VERSION).toBe("2");
    expect(buildReport([], [], { ...META, design: "scripted" }).design).toBe("scripted");
    expect(buildReport([], [], META).g3).toBeUndefined();
  });
});
