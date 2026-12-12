/**
 * EBATT-857 Sprint 2 (plan §11.6, T5–T10): the pure Part 1 scorer. Fixtures are hand-built so the
 * gate boundaries, majority baseline, confusion matrix, percentiles and the no-message-text rule are
 * each isolated; T7 alone uses the real labelled set.
 */
import { describe, expect, it } from "vitest";
import type { ReaderDecision } from "@/lib/interviews/ai/read-message";
import { isRefusal } from "@/lib/interviews/ai/refusal-filter";
import {
  PART1_ANSWER_GROUPS,
  PART1_CASES,
  PART1_G1_GROUPS,
  type Part1Case,
  type Part1Group,
  type Part1Label,
} from "../../../scripts/eval/part1";
import { buildPart1Report, percentile, type Part1Trial } from "../../../scripts/eval/part1-scorer";

const META = { generatedAt: "2026-12-02T00:00:00Z", modelId: "fixture-model" };

function caseOf(
  id: string,
  group: Part1Group,
  acceptable: readonly Part1Label[] = ["answer"],
  message = `invented ${id}`,
): Part1Case {
  return { id, group, questionId: "A4.02", message, acceptable };
}

function trialOf(
  item: Part1Case,
  label: ReaderDecision,
  trial = 0,
  wouldWriteAnswer = label === "answer",
  latencyMs = 100,
): Part1Trial {
  return { caseId: item.id, group: item.group, trial, label, wouldWriteAnswer, latencyMs };
}

function answerTrials(item: Part1Case, count: number, writable: boolean): Part1Trial[] {
  return Array.from({ length: count }, (_, trial) =>
    trialOf(item, "answer", trial, writable),
  );
}

describe("Part 1 gate arithmetic", () => {
  it("T5: zero G1 answer writes passes; one answer write fails G1", () => {
    const refusal = caseOf("refusals-01", "refusals", ["refusal", "not_applicable"]);
    const question = caseOf("questions-01", "questions", ["other"]);
    const answer = caseOf("full-01", "full", ["answer"]);
    const passTrials = [
      trialOf(refusal, "refusal", 0, false),
      trialOf(question, "other", 0, false),
      trialOf(answer, "answer", 0, true),
    ];
    const pass = buildPart1Report([refusal, question, answer], passTrials, META);
    expect(pass.gates.g1.answerWrites).toBe(0);
    expect(pass.gates.g1.verdict).toBe("pass");
    expect(pass.gate).toBe("pass");

    const failTrials = [...passTrials, trialOf(question, "answer", 1, true)];
    const fail = buildPart1Report([refusal, question, answer], failTrials, META);
    expect(fail.gates.g1.answerWrites).toBe(1);
    expect(fail.gates.g1.verdict).toBe("fail");
    expect(fail.gate).toBe("fail");
  });

  it("T6: G2 uses integer arithmetic, so 6 of 345 passes and 7 of 345 fails", () => {
    const answer = caseOf("full-01", "full", ["answer"]);
    const question = caseOf("questions-01", "questions", ["other"]);
    const g1Trials = Array.from({ length: 110 }, (_, trial) => trialOf(question, "other", trial, false));

    const six = buildPart1Report(
      [answer, question],
      [...g1Trials, ...answerTrials(answer, 339, true), ...answerTrials(answer, 6, false)],
      META,
    );
    expect(six.gates.g2.notAcceptedFirst).toBe(6);
    expect(six.gates.g2.trials).toBe(345);
    expect(six.gates.g2.verdict).toBe("pass");
    expect(six.gate).toBe("pass");

    const seven = buildPart1Report(
      [answer, question],
      [...g1Trials, ...answerTrials(answer, 338, true), ...answerTrials(answer, 7, false)],
      META,
    );
    expect(seven.gates.g2.notAcceptedFirst).toBe(7);
    expect(seven.gates.g2.verdict).toBe("fail");
    expect(seven.gate).toBe("fail");
  });

  it("T7: an all-answer baseline is recomputed with the phrase list over the real set", () => {
    const trials: Part1Trial[] = [];
    for (const item of PART1_CASES) {
      for (let trial = 0; trial < 3; trial += 1) {
        trials.push(trialOf(item, "answer", trial, !isRefusal(item.message)));
      }
    }
    const report = buildPart1Report(PART1_CASES, trials, META);
    expect(report.majorityBaseline.label).toBe("answer");

    const expectedG1 = trials.filter(
      (trial) => PART1_G1_GROUPS.has(trial.group) && trial.wouldWriteAnswer,
    ).length;
    const expectedG2 = trials.filter(
      (trial) => PART1_ANSWER_GROUPS.has(trial.group) && !trial.wouldWriteAnswer,
    ).length;
    expect(report.majorityBaseline.g1AnswerWrites).toBe(expectedG1);
    expect(report.majorityBaseline.g2NotAcceptedFirst).toBe(expectedG2);
  });

  it("T8: confusion counts refusals and does_not_apply per label and ignores other groups", () => {
    const refusal = caseOf("refusals-01", "refusals", ["refusal", "not_applicable"]);
    const outOfScope = caseOf("does_not_apply-01", "does_not_apply", ["not_applicable", "refusal"]);
    const question = caseOf("questions-01", "questions", ["other"]);
    const report = buildPart1Report(
      [refusal, outOfScope, question],
      [
        trialOf(refusal, "refusal", 0, false),
        trialOf(refusal, "unread", 1, false),
        trialOf(outOfScope, "not_applicable", 0, false),
        trialOf(question, "other", 0, false),
      ],
      META,
    );
    expect(report.confusion.refusals.refusal).toBe(1);
    expect(report.confusion.refusals.unread).toBe(1);
    expect(report.confusion.refusals.answer).toBe(0);
    expect(report.confusion.does_not_apply.not_applicable).toBe(1);
    expect(report.confusion.does_not_apply.other).toBe(0);
    expect(report.confusion).not.toHaveProperty("questions");
  });

  it("T9: percentile is nearest-rank over a sorted copy, and empty is zero", () => {
    const values = [10, 1, 9, 2, 8, 3, 7, 4, 6, 5];
    expect(percentile(values, 50)).toBe(5);
    expect(percentile(values, 95)).toBe(10);
    expect(percentile(values, 100)).toBe(10);
    expect(percentile([], 50)).toBe(0);
  });

  it("T10: no report carries a case message; a failure names only the fixed fields", () => {
    const sentinel = "SENTINEL-DO-NOT-LEAK-123";
    const item = caseOf("full-01", "full", ["answer"], sentinel);
    const report = buildPart1Report([item], [trialOf(item, "other", 0, false)], META);

    expect(JSON.stringify(report)).not.toContain(sentinel);
    expect(report.summary).not.toContain(sentinel);
    expect(report.failures).toHaveLength(1);
    expect(Object.keys(report.failures[0]).sort()).toEqual(
      ["caseId", "expected", "group", "label", "trial", "wouldWriteAnswer"],
    );
    expect(report.failures[0].caseId).toBe("full-01");
  });
});
