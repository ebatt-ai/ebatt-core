/**
 * EBATT-856 Sprint 1 — the fixed interviewer string list (SPEC §5 Sprint 1, cases 1–12).
 *
 * Pure table assertions: `interviewer-script.ts` imports nothing and performs no I/O, so there is
 * no database, no mock and no model. The inline objects below pin `script@1` word for word; a
 * wording change requires a new version and an update to this test.
 */
import { describe, expect, it } from "vitest";
import {
  INTERVIEWER_BUTTONS,
  INTERVIEWER_SCRIPT,
  INTERVIEWER_SCRIPT_VERSION,
  composeClose,
  composeNext,
  composeOpening,
  composePass,
  composeReAsk,
  composeSkip,
} from "@/lib/interviews/ai/interviewer-script";

const OPEN_FILLED_12 =
  "I'll ask you 12 questions, one at a time. Answer in your own words. You can skip any question with the buttons under it.";

/** The filled fixed lines a composed reply may contain, used by case 10's strip check. */
function fixedLines(index: number, total: number): string[] {
  return [
    INTERVIEWER_SCRIPT.open.replace("{n}", String(total)),
    INTERVIEWER_SCRIPT.position.replace("{i}", String(index)).replace("{n}", String(total)),
    INTERVIEWER_SCRIPT.thanks,
    INTERVIEWER_SCRIPT.skip,
    INTERVIEWER_SCRIPT.re_ask,
    INTERVIEWER_SCRIPT.pass,
    INTERVIEWER_SCRIPT.close,
    INTERVIEWER_SCRIPT.open_count_one,
    INTERVIEWER_SCRIPT.open_count_other.replace("{k}", "3"),
  ];
}

describe("EBATT-856 Sprint 1 — interviewer script", () => {
  it("case 1: pins script@1 and every line and button label", () => {
    expect(INTERVIEWER_SCRIPT_VERSION).toBe("script@1");
    expect(INTERVIEWER_SCRIPT).toEqual({
      open: "I'll ask you {n} questions, one at a time. Answer in your own words. You can skip any question with the buttons under it.",
      position: "Question {i} of {n}.",
      thanks: "Thank you.",
      skip: 'To skip this question, tap one of the buttons. If that was your answer, tap "That is my answer".',
      re_ask: "I can only take your answer to this question. Here it is again.",
      pass: "I'll leave that question open. You can answer or skip it on the review screen.",
      close:
        "That was the last question. Go to the review screen to check your answers and submit.",
      open_count_one: "1 question is still open.",
      open_count_other: "{k} questions are still open.",
    });
    expect(INTERVIEWER_BUTTONS).toEqual({
      prefer_not_to_say: "Prefer not to say",
      doesnt_apply: "Doesn't apply",
      that_is_my_answer: "That is my answer",
      continue_with_form: "Continue with the form",
    });
  });

  it("case 2: has the PRD keys, including both open-count forms and four buttons", () => {
    expect(Object.keys(INTERVIEWER_SCRIPT).sort()).toEqual([
      "close",
      "open",
      "open_count_one",
      "open_count_other",
      "pass",
      "position",
      "re_ask",
      "skip",
      "thanks",
    ]);
    expect(Object.keys(INTERVIEWER_BUTTONS).sort()).toEqual([
      "continue_with_form",
      "doesnt_apply",
      "prefer_not_to_say",
      "that_is_my_answer",
    ]);
    for (const value of [...Object.values(INTERVIEWER_SCRIPT), ...Object.values(INTERVIEWER_BUTTONS)]) {
      expect(typeof value).toBe("string");
      expect(value.length).toBeGreaterThan(0);
    }
  });

  it("case 3: no line or composed reply claims anything was saved, recorded or stored", () => {
    const outputs = [
      ...Object.values(INTERVIEWER_SCRIPT),
      ...Object.values(INTERVIEWER_BUTTONS),
      composeOpening("A4.01 text", 1, 12),
      composeNext("A4.02 text", 2, 12, true),
      composeNext("A4.02 text", 2, 12, false),
      composeReAsk("A4.01 text"),
      composePass("A4.02 text", 2, 12),
      composeSkip(),
      composeClose(0),
      composeClose(1),
      composeClose(3),
    ];
    for (const output of outputs) {
      expect(output).not.toMatch(/saved|recorded|stored/i);
    }
  });

  it("case 4: opening fills the question count, then position, then bank text", () => {
    const reply = composeOpening("A4.01 text", 1, 12);
    expect(reply).toBe(`${OPEN_FILLED_12}\n\nQuestion 1 of 12.\n\nA4.01 text`);
  });

  it("case 5: next starts with Thank you. only when an answer was written", () => {
    expect(composeNext("A4.02 text", 2, 12, true)).toBe(
      "Thank you.\n\nQuestion 2 of 12.\n\nA4.02 text",
    );
    expect(composeNext("A4.02 text", 2, 12, false)).toBe("Question 2 of 12.\n\nA4.02 text");
    expect(composeNext("A4.02 text", 2, 12, true).startsWith("Thank you.")).toBe(true);
    expect(composeNext("A4.02 text", 2, 12, false).startsWith("Question 2 of 12.")).toBe(true);
  });

  it("case 6: re-ask is the fixed line, a blank line and the same bank text", () => {
    expect(composeReAsk("A4.01 text")).toBe(
      "I can only take your answer to this question. Here it is again.\n\nA4.01 text",
    );
  });

  it("case 7: pass is the fixed line, the next position and the next bank text", () => {
    expect(composePass("A4.02 text", 2, 12)).toBe(
      "I'll leave that question open. You can answer or skip it on the review screen.\n\nQuestion 2 of 12.\n\nA4.02 text",
    );
  });

  it("case 8: close adds the grammatical open count", () => {
    expect(composeClose(0)).toBe(
      "That was the last question. Go to the review screen to check your answers and submit.",
    );
    expect(composeClose(1)).toBe(
      "That was the last question. Go to the review screen to check your answers and submit.\n\n1 question is still open.",
    );
    expect(composeClose(3)).toBe(
      "That was the last question. Go to the review screen to check your answers and submit.\n\n3 questions are still open.",
    );
  });

  it("case 9: no composed string leaves a placeholder", () => {
    const outputs = [
      composeOpening("A4.01 text", 1, 12),
      composeNext("A4.02 text", 2, 12, true),
      composeNext("A4.02 text", 2, 12, false),
      composeReAsk("A4.01 text"),
      composePass("A4.02 text", 2, 12),
      composeSkip(),
      composeClose(0),
      composeClose(1),
      composeClose(3),
    ];
    for (const output of outputs) {
      expect(output).not.toMatch(/\{[^}]*\}/);
    }
  });

  it("case 10: every composed reply is fixed lines plus exactly the sentinel text", () => {
    const sentinel = "SENTINEL_QUESTION_TEXT_9f3a";
    const known = fixedLines(1, 12);
    const composed = [
      composeOpening(sentinel, 1, 12),
      composeNext(sentinel, 1, 12, true),
      composeNext(sentinel, 1, 12, false),
      composeReAsk(sentinel),
      composePass(sentinel, 1, 12),
    ];
    for (const output of composed) {
      const remaining = output.split("\n\n").filter((part) => !known.includes(part));
      expect(remaining).toEqual([sentinel]);
    }
  });

  it("case 11: quotes, apostrophes and emoji in bank text survive byte for byte", () => {
    const tricky = `He said "yes" — it's fine 🙂`;
    for (const output of [
      composeOpening(tricky, 1, 12),
      composeNext(tricky, 2, 12, true),
      composeReAsk(tricky),
      composePass(tricky, 2, 12),
    ]) {
      expect(output.endsWith(tricky)).toBe(true);
    }
  });

  it("case 12: skip is the skip line only, names the button and claims no saved answer", () => {
    const reply = composeSkip();
    expect(reply).toBe(
      'To skip this question, tap one of the buttons. If that was your answer, tap "That is my answer".',
    );
    expect(reply).toContain("That is my answer");
    expect(reply).not.toMatch(/saved|recorded|stored/i);
    expect(reply).not.toContain("Question ");
    expect(reply).not.toContain("\n\n");
  });
});
