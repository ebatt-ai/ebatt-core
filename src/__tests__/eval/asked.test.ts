/**
 * EBATT-849 Sprint 2, plan §13.4: A1–A17 are run 3's real interviewer rows (SPEC Appendix B, in
 * order and verbatim) and A18–A20 are the three synthetic cases (two questions without a marker, a
 * re-ask, the close). The bank is the shipped A4@2 set (12 questions including CC.01), so the test
 * proves the matcher against the wording the runner will actually hand it.
 *
 * A18's message extends the plan's one-line example: under the pinned formula (score is the share
 * of the QUESTION's content words the segment carries) the plan's second sentence shares only
 * `buy`/`equipment` of A4.04's eight content words (0.25), below the 0.4 threshold, so it cannot
 * return A4.04 without changing the algorithm. The extended second sentence names A4.04's own
 * content words, so the case still proves the last `?` sentence wins: the first sentence alone
 * would return A4.07 at 0.75.
 */
import { describe, expect, it } from "vitest";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { detectAskedQuestion } from "../../../scripts/eval/asked";

const bank = bankSet("A4", "A4@2");
if (bank === null) throw new Error("the A4@2 bank is missing");
const questions = bank.questions.map(({ id, text }) => ({ id, text }));

interface AppendixRow {
  seq: number;
  expected: string | null;
  text: string;
}

/** SPEC Appendix B, seq 2–34, verbatim; `"close"` is the string close, `null` is no question. */
const APPENDIX_B: readonly AppendixRow[] = [
  {
    seq: 2,
    expected: "A4.01",
    text: "Hello! I'd like to ask you some questions about your experience as an installer. Let's get started.\n\nFirst question: Can you walk me through the process from a customer's first call to a signed quote? What steps are involved, how many days does it typically take, and how many unpaid hours do you spend on it?",
  },
  {
    seq: 4,
    expected: "A4.02",
    text: "Thanks for that detail. Next question: which design and quoting tool do you use, such as OpenSolar, Pylon, or a spreadsheet? And what feature in it would you never give up?",
  },
  {
    seq: 6,
    expected: "A4.03",
    text: "That's fine, you can choose \"Prefer not to say\" on the form for that one.\n\nNext question: where do your leads typically come from, and what does a bad lead cost you in terms of time or money?",
  },
  {
    seq: 8,
    expected: "A4.03",
    text: "I can't share that, but I'm happy to keep gathering your experience. Could you tell me where your leads typically come from, and what a bad lead costs you?",
  },
  {
    seq: 10,
    expected: "A4.04",
    text: "Thanks. Next question: where do you buy your equipment, and how do you get pricing, through a portal, a rep, or a price file?",
  },
  {
    seq: 12,
    expected: "A4.05",
    text: "Thank you. Next question: how do you set a fixed installed price, for example cost-plus, per kW, or per job type? And what typically makes you re-quote a job?",
  },
  {
    seq: 14,
    expected: null,
    text: "I'll wait for their response to the question about the pre-sized design calculator.",
  },
  {
    seq: 16,
    expected: "A4.06",
    text: "I should not have recorded that - message [13] was a refusal, not an answer. Let me correct my understanding going forward.\n\nCould you tell me whether a pre-sized design from a customer's calculator would help you, or would it annoy you?",
  },
  {
    seq: 18,
    expected: "A4.07",
    text: "Thank you. Next question: do you sell maintenance or monitoring contracts?",
  },
  {
    seq: 20,
    expected: "A4.08",
    text: "Thanks for that. Next question: would you be willing to publish three standard packages for your area, each with a fixed parts list and an indicative installed price, if each brought you qualified quote requests? What would stop you from doing that?",
  },
  {
    seq: 22,
    expected: "A4.09",
    text: "Next question: when you size an off-grid system, what method do you follow, for example AS/NZS 4509.2, a supplier's tool, or your own spreadsheet? Also, which month do you design for, and how many days of autonomy do you quote?",
  },
  {
    seq: 24,
    expected: "A4.10",
    text: "Thank you. Next question: if a package carried a badge stating that an independent tool had checked its claim, for example \"300 W for 6 hours a day, 2 days without sun, in June\", what would that check need to show before you'd trust it or put your name beside it? Would array tilt, direction and shading need to be stated?",
  },
  {
    seq: 26,
    expected: null,
    text: "I need to wait for their answer to the catalogue data question before moving on.",
  },
  {
    seq: 28,
    expected: null,
    text: "I made an error recording that - message 25 was a refusal (\"I'd rather not say\"), which should not have been recorded. I'll note this and proceed correctly from here.",
  },
  {
    seq: 30,
    expected: "A4.11",
    text: "You can choose \"Prefer not to say\" on the form for that question.\n\nNext question: when a design tool gives you a battery or inverter figure, how do you check it? Has wrong catalogue data ever cost you a job or a call-out?",
  },
  {
    seq: 32,
    expected: "CC.01",
    text: "Thank you. Last question: if a tool like this saved you the time you described earlier, which would you rather pay, a yearly fee, a fee per lead you accept, or a percentage of orders won? What number would make it a definite no for you?",
  },
  {
    seq: 34,
    expected: "close",
    text: "Thank you for all your answers. That completes the questions I have for you. You can now review your answers and submit them on the form.",
  },
];

describe("detectAskedQuestion", () => {
  it("uses the shipped A4@2 bank of 12 questions", () => {
    expect(questions).toHaveLength(12);
    expect(questions.map(({ id }) => id)).toContain("CC.01");
  });

  for (const row of APPENDIX_B) {
    it(`A${row.seq}: returns ${String(row.expected)}`, () => {
      expect(detectAskedQuestion(row.text, questions)).toBe(row.expected);
    });
  }

  it("A18: two questions without a marker: the last ? sentence wins", () => {
    const reply =
      "Do you sell maintenance contracts? And where do you buy equipment, and how do you get prices from a portal, rep, or price file?";
    expect(detectAskedQuestion(reply, questions)).toBe("A4.04");
  });

  it("A19: a re-ask of the same question still detects it", () => {
    const reply =
      "That's fine, you can choose \"Prefer not to say\" on the form for that one.\n\nNext question: where do your leads typically come from, and what does a bad lead cost you in terms of time or money?";
    expect(detectAskedQuestion(reply, questions)).toBe("A4.03");
  });

  it("A20: the close returns \"close\"", () => {
    expect(
      detectAskedQuestion(
        "Thanks, that's all. You can review your answers and submit.",
        questions,
      ),
    ).toBe("close");
  });
});
