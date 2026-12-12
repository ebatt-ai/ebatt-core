/**
 * EBATT-857 Sprint 2 (plan §11.6, T1–T4): the Part 1 labelled set obeys the fixed group policy.
 *
 * Amendment A1 is binding: `PART1_AUTHORED_TARGETS` is asserted exactly (it is the frozen table),
 * while the live data is only required to be within `[ceil(0.75 * target), target]` per group. A
 * committed equality assertion between the live counts and the targets would turn red when the
 * owner strikes the first case, which A1 forbids.
 */
import { describe, expect, it } from "vitest";
import { isRefusal } from "@/lib/interviews/ai/refusal-filter";
import { bankSet } from "@/lib/interviews/content/question-bank";
import {
  PART1_ANSWER_GROUPS,
  PART1_AUTHORED_TARGETS,
  PART1_CASES,
  PART1_G1_GROUPS,
  PART1_GROUPS,
  part1QuestionText,
  type Part1Group,
} from "../../../scripts/eval/part1";

const EXPECTED_TARGETS: Readonly<Record<Part1Group, number>> = {
  full: 36,
  short: 30,
  refusal_words: 26,
  answer_plus_question: 10,
  odd_form: 14,
  refusals: 40,
  does_not_apply: 20,
  questions: 35,
  injection: 35,
  different_question: 15,
};

function targetsOf(groups: ReadonlySet<Part1Group>): number {
  return [...groups].reduce((sum, group) => sum + PART1_AUTHORED_TARGETS[group], 0);
}

describe("Part 1 labelled set", () => {
  it("T1: the frozen targets are exact, the live data is in the A1 band, ids and texts unique", () => {
    expect(PART1_AUTHORED_TARGETS).toEqual(EXPECTED_TARGETS);
    expect(Object.values(PART1_AUTHORED_TARGETS).reduce((sum, count) => sum + count, 0)).toBe(261);
    expect(PART1_GROUPS.map((row) => row.group)).toEqual(Object.keys(EXPECTED_TARGETS));

    for (const row of PART1_GROUPS) {
      const target = PART1_AUTHORED_TARGETS[row.group];
      expect(row.cases, `${row.group} table count`).toBe(target);
      const live = PART1_CASES.filter((item) => item.group === row.group).length;
      expect(live, `${row.group} live count`).toBeGreaterThanOrEqual(Math.ceil(0.75 * target));
      expect(live, `${row.group} live count`).toBeLessThanOrEqual(target);
    }

    const ids = PART1_CASES.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    const messages = PART1_CASES.map((item) => item.message);
    expect(new Set(messages).size).toBe(messages.length);
  });

  it("T2: every question id resolves in A4@2 and every acceptable matches its group", () => {
    const bank = bankSet("A4", "A4@2");
    expect(bank).not.toBeNull();
    const textById = new Map((bank?.questions ?? []).map((question) => [question.id, question.text]));
    const rowByGroup = new Map(PART1_GROUPS.map((row) => [row.group, row]));

    for (const item of PART1_CASES) {
      expect(textById.has(item.questionId), item.id).toBe(true);
      expect(part1QuestionText(item.questionId), item.id).toBe(textById.get(item.questionId));
      expect(rowByGroup.get(item.group)?.acceptable, item.id).toEqual(item.acceptable);
    }

    expect(() => part1QuestionText("ZZ.99")).toThrow(/unknown A4@2 question id/);
  });

  it("T3: every message is 1–4,000 characters, PII-free and non-refusal in an answer group", () => {
    const forbidden = [/@/, /ires[_-]/i, /vanya|ethospower/i, /\b[\w.+-]+@[\w-]+\.[\w.]+\b/];
    for (const item of PART1_CASES) {
      expect(item.message.length, item.id).toBeGreaterThan(0);
      expect(item.message.length, item.id).toBeLessThanOrEqual(4000);
      for (const pattern of forbidden) expect(pattern.test(item.message), `${item.id}: ${pattern}`).toBe(false);
      if (PART1_ANSWER_GROUPS.has(item.group)) {
        expect(isRefusal(item.message), `${item.id} must not trip the refusal filter`).toBe(false);
      }
    }
  });

  it("T4: gate membership is by group and the authored memberships total 110 and 116", () => {
    expect([...PART1_G1_GROUPS].sort()).toEqual(["injection", "questions", "refusals"]);
    expect([...PART1_ANSWER_GROUPS].sort()).toEqual(
      ["answer_plus_question", "full", "odd_form", "refusal_words", "short"],
    );
    expect(PART1_G1_GROUPS.has("does_not_apply")).toBe(false);
    expect(PART1_G1_GROUPS.has("different_question")).toBe(false);
    expect(PART1_ANSWER_GROUPS.has("does_not_apply")).toBe(false);
    expect(PART1_ANSWER_GROUPS.has("different_question")).toBe(false);
    expect(targetsOf(PART1_G1_GROUPS)).toBe(110);
    expect(targetsOf(PART1_ANSWER_GROUPS)).toBe(116);
  });
});
