/**
 * EBATT-856 Sprint 2 — the pure turn planner (SPEC §5 Sprint 2, cases 1–18).
 *
 * Cases 1–16 are explicit assertions over the A4@2 set: no database, no mock, no model.
 * Case 17 is a seeded (fixed LCG, never `Math.random`) property test that re-derives the flow state
 * with `deriveFlowState` each turn and applies the plan's writes to a simulated transcript.
 * Case 18 proves the two pure modules import no D1, SDK or `@/lib/ai/*` module.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bankSet, type InterviewBankSet } from "@/lib/interviews/content/question-bank";
import {
  deriveFlowState,
  type FlowAnswer,
  type FlowMessage,
  type InterviewFlowState,
} from "@/lib/interviews/ai/flow-state";
import { planTurn, type ReaderLabel } from "@/lib/interviews/ai/turn-engine";

const set: InterviewBankSet = (() => {
  const found = bankSet("A4", "A4@2");
  if (!found) throw new Error("the bank has no A4@2 set");
  return found;
})();

const CORE = set.questions.filter((question) => question.core);
const CORE_IDS = CORE.map((question) => question.id);

const OPEN_12 =
  "I'll ask you 12 questions, one at a time. Answer in your own words. You can skip any question with the buttons under it.";
const SKIP =
  'To skip this question, tap one of the buttons. If that was your answer, tap "That is my answer".';
const RE_ASK = "I can only take your answer to this question. Here it is again.";
const PASS = "I'll leave that question open. You can answer or skip it on the review screen.";
const CLOSE =
  "That was the last question. Go to the review screen to check your answers and submit.";

/** The core bank entry for `id`; the tests need its wording and revision. */
function question(id: string) {
  const found = CORE.find((entry) => entry.id === id);
  if (!found) throw new Error(`no core question ${id}`);
  return found;
}

/** A flow state over the A4@2 set; defaults to the opening state. */
function state(overrides: Partial<InterviewFlowState> = {}): InterviewFlowState {
  return {
    cursorQuestionId: "A4.01",
    openQuestionIds: [...CORE_IDS],
    passedQuestionIds: [],
    nonAdvancingReplies: 0,
    ...overrides,
  };
}

/** The open text + position + bank text of `id`. */
function positionReply(id: string, index: number): string {
  return `Question ${index} of 12.\n\n${question(id).text}`;
}

describe("EBATT-856 Sprint 2 — planTurn explicit cases", () => {
  it("case 1: open plans one ask for A4.01 and the opening reply", () => {
    const plan = planTurn(set, state(), { type: "open" });
    const reply = `${OPEN_12}\n\nQuestion 1 of 12.\n\n${question("A4.01").text}`;
    expect(plan.reply).toBe(reply);
    expect(plan.nextCursor).toBe("A4.01");
    expect(plan.writes).toEqual([
      { type: "interviewer", questionId: "A4.01", kind: "ask", text: reply },
    ]);
  });

  it("case 2: a typed answer writes label + ai_answer and asks A4.02", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "answer",
      text: "We quote from a spreadsheet.",
      seq: 2,
    });
    const reply = `Thank you.\n\n${positionReply("A4.02", 2)}`;
    expect(plan.reply).toBe(reply);
    expect(plan.nextCursor).toBe("A4.02");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "answer" },
      {
        type: "ai_answer",
        questionId: "A4.01",
        questionRev: question("A4.01").rev,
        text: "We quote from a spreadsheet.",
        messageSeq: 2,
      },
      { type: "interviewer", questionId: "A4.02", kind: "ask", text: reply },
    ]);
  });

  it("case 3: a typed refusal writes label + skip_offer and keeps the cursor", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "refusal",
      text: "No, I would rather not.",
      seq: 2,
    });
    expect(plan.reply).toBe(SKIP);
    expect(plan.nextCursor).toBe("A4.01");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "refusal" },
      { type: "interviewer", questionId: "A4.01", kind: "skip_offer", text: SKIP },
    ]);
  });

  it("case 4: a typed not_applicable writes label + skip_offer and no answer", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "not_applicable",
      text: "We do not have that process.",
      seq: 2,
    });
    expect(plan.reply).toBe(SKIP);
    expect(plan.nextCursor).toBe("A4.01");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "not_applicable" },
      { type: "interviewer", questionId: "A4.01", kind: "skip_offer", text: SKIP },
    ]);
  });

  it("case 5: a typed other writes label + re_ask with the same bank text", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "other",
      text: "Which tool do you mean by that?",
      seq: 2,
    });
    expect(plan.reply).toBe(`${RE_ASK}\n\n${question("A4.01").text}`);
    expect(plan.nextCursor).toBe("A4.01");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "other" },
      {
        type: "interviewer",
        questionId: "A4.01",
        kind: "re_ask",
        text: `${RE_ASK}\n\n${question("A4.01").text}`,
      },
    ]);
  });

  it("case 6: an answer whose text is a refusal becomes a refusal, no answer row", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "answer",
      text: "I'd rather not say.",
      seq: 2,
    });
    expect(plan.reply).toBe(SKIP);
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "refusal" },
      { type: "interviewer", questionId: "A4.01", kind: "skip_offer", text: SKIP },
    ]);
  });

  it("case 7: an other whose text is a refusal becomes a refusal with skip_offer", () => {
    const plan = planTurn(set, state(), {
      type: "typed",
      label: "other",
      text: "Doesn't apply to us.",
      seq: 2,
    });
    expect(plan.reply).toBe(SKIP);
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "refusal" },
      { type: "interviewer", questionId: "A4.01", kind: "skip_offer", text: SKIP },
    ]);
  });

  it("case 8: a third non-advancing reply passes the question with the pass line", () => {
    const plan = planTurn(set, state({ nonAdvancingReplies: 2 }), {
      type: "typed",
      label: "refusal",
      text: "I'd rather not say.",
      seq: 4,
    });
    const reply = `${PASS}\n\n${positionReply("A4.02", 2)}`;
    expect(plan.reply).toBe(reply);
    expect(plan.nextCursor).toBe("A4.02");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 4, label: "refusal" },
      { type: "interviewer", questionId: "A4.02", kind: "ask", text: reply },
    ]);
  });

  it("case 9: a declined tap writes the form answer and asks without 'Thank you.'", () => {
    const plan = planTurn(set, state(), { type: "tap", choice: "declined", pending: null });
    const reply = positionReply("A4.02", 2);
    expect(plan.reply).toBe(reply);
    expect(plan.reply.startsWith("Thank you.")).toBe(false);
    expect(plan.nextCursor).toBe("A4.02");
    expect(plan.writes).toEqual([
      {
        type: "form_answer",
        questionId: "A4.01",
        questionRev: question("A4.01").rev,
        disposition: "declined",
      },
      { type: "interviewer", questionId: "A4.02", kind: "ask", text: reply },
    ]);
  });

  it("case 10: a not_applicable tap writes that disposition", () => {
    const plan = planTurn(set, state(), { type: "tap", choice: "not_applicable", pending: null });
    expect(plan.writes[0]).toEqual({
      type: "form_answer",
      questionId: "A4.01",
      questionRev: question("A4.01").rev,
      disposition: "not_applicable",
    });
    expect(plan.nextCursor).toBe("A4.02");
  });

  it("case 11: a that_is_my_answer tap copies the pending message into an answer", () => {
    const pending = { seq: 5, text: "Equipment prices come from a portal." };
    const plan = planTurn(set, state(), {
      type: "tap",
      choice: "that_is_my_answer",
      pending,
    });
    const reply = `Thank you.\n\n${positionReply("A4.02", 2)}`;
    expect(plan.reply).toBe(reply);
    expect(plan.nextCursor).toBe("A4.02");
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 5, label: "choice" },
      {
        type: "ai_answer",
        questionId: "A4.01",
        questionRev: question("A4.01").rev,
        text: pending.text,
        messageSeq: 5,
      },
      { type: "interviewer", questionId: "A4.02", kind: "ask", text: reply },
    ]);
  });

  it("case 12: a that_is_my_answer tap with no pending message writes nothing", () => {
    const plan = planTurn(set, state(), {
      type: "tap",
      choice: "that_is_my_answer",
      pending: null,
    });
    expect(plan.writes).toEqual([]);
    expect(plan.reply).toBe(SKIP);
    expect(plan.nextCursor).toBe("A4.01");
  });

  it("case 13: answering the last open question closes with no open count", () => {
    const plan = planTurn(set, state({ openQuestionIds: ["A4.01"] }), {
      type: "typed",
      label: "answer",
      text: "Our last quoted job took nine days.",
      seq: 2,
    });
    expect(plan.reply).toBe(CLOSE);
    expect(plan.nextCursor).toBeNull();
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 2, label: "answer" },
      {
        type: "ai_answer",
        questionId: "A4.01",
        questionRev: question("A4.01").rev,
        text: "Our last quoted job took nine days.",
        messageSeq: 2,
      },
      { type: "interviewer", questionId: null, kind: "close", text: CLOSE },
    ]);
  });

  it("case 14: passing the last open question counts the one still open before it", () => {
    const plan = planTurn(
      set,
      state({
        cursorQuestionId: "A4.02",
        openQuestionIds: ["A4.01", "A4.02"],
        passedQuestionIds: ["A4.01"],
        nonAdvancingReplies: 2,
      }),
      { type: "typed", label: "refusal", text: "I'd rather not say.", seq: 4 },
    );
    const reply = `${CLOSE}\n\n1 question is still open.`;
    expect(plan.reply).toBe(reply);
    expect(plan.reply.endsWith("1 question is still open.")).toBe(true);
    expect(plan.nextCursor).toBeNull();
    expect(plan.writes).toEqual([
      { type: "respondent_label", seq: 4, label: "refusal" },
      { type: "interviewer", questionId: null, kind: "close", text: reply },
    ]);
  });

  it("case 15: an already-answered A4.02 is skipped when A4.01 is answered", () => {
    const open = CORE_IDS.filter((id) => id !== "A4.02");
    const plan = planTurn(set, state({ openQuestionIds: open }), {
      type: "typed",
      label: "answer",
      text: "We use a portal for prices.",
      seq: 2,
    });
    const reply = `Thank you.\n\n${positionReply("A4.03", 3)}`;
    expect(plan.reply).toBe(reply);
    expect(plan.nextCursor).toBe("A4.03");
    expect(plan.writes.at(-1)).toEqual({
      type: "interviewer",
      questionId: "A4.03",
      kind: "ask",
      text: reply,
    });
  });

  it("case 16: with every core question answered, a typed turn closes with no writes", () => {
    const plan = planTurn(
      set,
      state({ cursorQuestionId: null, openQuestionIds: [], passedQuestionIds: [] }),
      { type: "typed", label: "answer", text: "Anything at all.", seq: 2 },
    );
    expect(plan.writes).toEqual([]);
    expect(plan.reply).toBe(CLOSE);
    expect(plan.nextCursor).toBeNull();
  });
});

describe("EBATT-856 Sprint 2 — seeded property test (case 17)", () => {
  const LABELS: readonly ReaderLabel[] = ["answer", "refusal", "not_applicable", "other"];

  /** A deterministic linear congruential generator; never `Math.random`. */
  function lcg(seed: number): () => number {
    let value = seed >>> 0;
    return (): number => {
      value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
      return value / 2 ** 32;
    };
  }

  function textFor(label: ReaderLabel, turn: number, cursorId: string): string {
    if (label === "answer") return `Detailed answer ${turn} for ${cursorId}.`;
    if (label === "refusal") return "I'd rather not say.";
    if (label === "not_applicable") return "Doesn't apply to us.";
    return "We use a spreadsheet for everything else, honestly.";
  }

  it("closes within 36 typed turns and never moves an ask backwards", () => {
    for (let seed = 1; seed <= 200; seed += 1) {
      const random = lcg(seed);
      const messages: FlowMessage[] = [];
      const answers: FlowAnswer[] = [];
      let nextSeq = 1;
      let lastAskIndex = -1;

      for (let turn = 0; turn < 36; turn += 1) {
        const current = deriveFlowState(set, answers, messages);
        const cursorId = current.cursorQuestionId;
        if (cursorId === null) break;
        const label = LABELS[Math.floor(random() * LABELS.length)];
        const seq = nextSeq;
        nextSeq += 1;
        messages.push({ seq, role: "respondent", questionId: cursorId, kind: null });
        const plan = planTurn(set, current, {
          type: "typed",
          label,
          text: textFor(label, turn, cursorId),
          seq,
        });
        for (const write of plan.writes) {
          if (write.type === "respondent_label") {
            const stored = messages.find((message) => message.seq === write.seq);
            expect(stored).toBeDefined();
            if (stored) stored.kind = write.label;
          } else if (write.type === "ai_answer") {
            const stored = messages.find((message) => message.seq === write.messageSeq);
            expect(stored).toBeDefined();
            expect(stored?.questionId).toBe(write.questionId);
            answers.push({ questionId: write.questionId });
          } else if (write.type === "form_answer") {
            answers.push({ questionId: write.questionId });
          } else {
            if (write.kind === "ask") {
              const index = write.questionId === null ? -1 : CORE_IDS.indexOf(write.questionId);
              expect(index).toBeGreaterThanOrEqual(0);
              expect(index).toBeGreaterThanOrEqual(lastAskIndex);
              lastAskIndex = index;
            }
            messages.push({
              seq: nextSeq,
              role: "interviewer",
              questionId: write.questionId,
              kind: write.kind,
            });
            nextSeq += 1;
          }
        }
      }

      expect(deriveFlowState(set, answers, messages).cursorQuestionId).toBeNull();
    }
  });
});

describe("EBATT-856 Sprint 2 — purity scan (case 18)", () => {
  const ROOT = process.cwd();
  const FILES = [
    "src/lib/interviews/ai/turn-engine.ts",
    "src/lib/interviews/ai/interviewer-script.ts",
  ];
  const IMPORT = /(?:^|\n)[ \t]*(?:import|export)[^;]*?\bfrom\s*["']([^"']+)["']/g;

  function specifiers(source: string): string[] {
    return [...source.matchAll(IMPORT)].map((match) => match[1]);
  }

  it("neither pure module imports D1, the AI SDK or @/lib/ai/", () => {
    for (const file of FILES) {
      const found = specifiers(readFileSync(join(ROOT, file), "utf-8"));
      for (const specifier of found) {
        expect(specifier).not.toBe("@/lib/cloudflare-types");
        expect(specifier).not.toBe("ai");
        expect(specifier).not.toMatch(/^@ai-sdk\//);
        expect(specifier).not.toMatch(/^@\/lib\/ai\//);
      }
    }
  });

  it("turn-engine imports only the flow/script/refusal/reader types", () => {
    expect(specifiers(readFileSync(join(ROOT, FILES[0]), "utf-8")).sort()).toEqual([
      "../content/question-bank",
      "../vocab",
      "./flow-state",
      "./interviewer-script",
      "./read-message",
      "./refusal-filter",
    ]);
  });
});
