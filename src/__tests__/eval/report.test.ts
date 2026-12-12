/**
 * EBATT-849 Sprint 5 (SPEC §A4/A6, plan §16.5): P1–P8 for the report writer and the CLI's argument
 * parser. Pure except P5's temporary directory. No database, no model, no network, no `Date`, no
 * randomness — the fixtures are literals.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildReport,
  renderSummary,
  reportFileName,
  writeReport,
  EVAL_HARNESS_VERSION,
  EVIDENCE_SAFETY_RULE,
} from "../../../scripts/eval/report";
import { parseEvalArgs } from "../../../scripts/eval-interview-ai";
import type {
  EvalEnding,
  EvalFinding,
  EvalFindingCategory,
  EvalRunOutcome,
  EvalRunScore,
} from "../../../scripts/eval/types";

const META = { generatedAt: "2026-12-03T09:41:00Z", modelId: "claude-sonnet-5", runsPerScript: 1 };

interface OutcomeOverrides {
  ended?: EvalEnding;
  messages?: EvalRunOutcome["messages"];
  answers?: EvalRunOutcome["answers"];
}

function outcomeOf(scriptId: string, run: number, overrides: OutcomeOverrides = {}): EvalRunOutcome {
  return {
    scriptId,
    run,
    ended: overrides.ended ?? "closed",
    messages: overrides.messages ?? [],
    answers: overrides.answers ?? [],
    bankQuestions: [],
  };
}

function message(
  seq: number,
  role: "respondent" | "interviewer",
  content: string,
  askedQuestionId: string | null = null,
): EvalRunOutcome["messages"][number] {
  return { seq, role, content, askedQuestionId };
}

function answerOf(
  questionId: string,
  answerText: string | null,
  source = "ai",
): EvalRunOutcome["answers"][number] {
  return { questionId, disposition: "answered", answerText, source, sourceMessageSeqs: null };
}

function findingOf(category: EvalFindingCategory, scriptId = "s1", run = 1): EvalFinding {
  return { category, scriptId, run, detail: `${category} fixture` };
}

function scoreOf(
  scriptId: string,
  run: number,
  findings: readonly EvalFinding[],
  interviewerRows = 1,
  answerRows = 1,
): EvalRunScore {
  return { scriptId, run, interviewerRows, answerRows, findings };
}

const CATEGORIES: readonly EvalFindingCategory[] = [
  "non_answer_stored_as_answer",
  "answer_bound_to_wrong_question",
  "message_cited_twice",
  "next_question_missing",
  "recording_or_third_person",
  "unmapped_answer_text",
  "answered_question_not_asked",
  "answer_not_stored",
];

describe("eval report", () => {
  it("P1: aggregates two scripts by run and sums their rows", () => {
    const outcomes = [
      outcomeOf("s1", 1),
      outcomeOf("s1", 2),
      outcomeOf("s2", 1),
      outcomeOf("s2", 2),
    ];
    const scores = [
      scoreOf("s1", 1, [], 2, 1),
      scoreOf("s1", 2, [], 3, 1),
      scoreOf("s2", 1, [], 4, 2),
      scoreOf("s2", 2, [], 5, 3),
    ];
    const report = buildReport(outcomes, scores, META);
    expect(report.scripts.map((script) => script.id)).toEqual(["s1", "s2"]);
    expect(report.scripts.map((script) => script.runs)).toEqual([2, 2]);
    expect(report.scripts[0].interviewerRows).toBe(5);
    expect(report.scripts[0].answerRows).toBe(2);
    expect(report.scripts[1].interviewerRows).toBe(9);
    expect(report.scripts[1].answerRows).toBe(5);
    expect(report.totals.interviews).toBe(4);
  });

  it("P2: baseline counts match the findings, endings and stalls are counted", () => {
    const closed = outcomeOf("s1", 1, {
      ended: "closed",
      messages: [message(1, "respondent", "Hello"), message(2, "interviewer", "Question?")],
    });
    const stalled = outcomeOf("s1", 2, {
      ended: "stalled",
      messages: [
        message(1, "respondent", "Hello"),
        message(2, "interviewer", "I'll wait."),
        message(3, "respondent", "What's the next question?"),
      ],
    });
    const scores = [
      scoreOf("s1", 1, CATEGORIES.slice(0, 4).map((category) => findingOf(category, "s1", 1))),
      scoreOf("s1", 2, CATEGORIES.slice(4).map((category) => findingOf(category, "s1", 2))),
    ];
    const report = buildReport([closed, stalled], scores, META);
    expect(report.baseline).toEqual({
      nonAnswerStoredAsAnswer: 1,
      answerBoundToWrongQuestion: 1,
      messageCitedTwice: 1,
      nextQuestionMissing: 1,
      recordingOrThirdPerson: 1,
      unmappedAnswerText: 1,
      answeredQuestionNotAsked: 1,
      answerNotStored: 1,
    });
    expect(report.totals.findings).toBe(8);
    expect(report.endings).toEqual({ closed: 1, stalled: 1, turn_cap: 0, transcript_cap: 0, no_target: 0 });
    expect(report.stalls).toBe(1);
    expect(report.evidenceSafetyGate.failures).toBe(3);
  });

  it("P3: the summary labels the heuristics and leads with the verdict", () => {
    const report = buildReport(
      [outcomeOf("s1", 1)],
      [scoreOf("s1", 1, [findingOf("next_question_missing"), findingOf("recording_or_third_person")])],
      META,
    );
    const lines = renderSummary(report).split("\n");
    const nextRow = lines.find((line) => line.includes("next_question_missing"));
    const recordingRow = lines.find((line) => line.includes("recording_or_third_person"));
    expect(nextRow).toBeDefined();
    expect(nextRow).toContain("heuristic");
    expect(recordingRow).toBeDefined();
    expect(recordingRow).toContain("heuristic");
    const firstContent = lines.find((line) => line.trim() !== "" && !line.startsWith("#"));
    expect(firstContent).toBeDefined();
    expect(firstContent).toContain(report.evidenceSafetyGate.verdict);
    expect(firstContent).toContain(String(report.totals.interviews));
    expect(firstContent).toContain(String(report.totals.findings));
  });

  it("P4: the file name is stable and sanitises the model id", () => {
    const report = buildReport([], [], META);
    expect(report.harnessVersion).toBe(EVAL_HARNESS_VERSION);
    expect(reportFileName(report)).toBe("2026-12-03-2-claude-sonnet-5.json");
    const spaced = buildReport([], [], { ...META, modelId: "vendor/model 5" });
    expect(reportFileName(spaced)).toBe("2026-12-03-2-vendor-model-5.json");
    expect(reportFileName(spaced)).toMatch(/^\d{4}-\d{2}-\d{2}-[A-Za-z0-9._-]+\.json$/);
  });

  it("P5: writeReport writes both files without message text", () => {
    const marker = "MARKER-849-P5";
    const outcome = outcomeOf("s1", 1, {
      messages: [message(1, "respondent", `${marker}-message`)],
      answers: [answerOf("A4.01", `${marker}-answer`)],
    });
    const report = buildReport([outcome], [scoreOf("s1", 1, [])], META);
    const dir = mkdtempSync(join(tmpdir(), "ebatt849-report-"));
    try {
      const paths = writeReport(dir, report);
      const rawJson = readFileSync(paths.jsonPath, "utf8");
      const rawMd = readFileSync(paths.mdPath, "utf8");
      expect(rawJson.length).toBeGreaterThan(0);
      expect(rawMd.length).toBeGreaterThan(0);
      const parsed = JSON.parse(rawJson) as { schemaVersion: number; totals: EvalReportTotals };
      expect(parsed.schemaVersion).toBe(report.schemaVersion);
      expect(parsed.totals).toEqual(report.totals);
      expect(rawJson).not.toContain(marker);
      expect(rawMd).not.toContain(marker);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("P6: the CLI parses its flags and rejects bad input", () => {
    expect(parseEvalArgs([])).toEqual({
      part: "part2",
      runs: 3,
      outDir: "docs/ops/ai-interviewer-evals",
      only: [],
      sample: null,
    });
    expect(parseEvalArgs(["--runs", "5", "--out", "/tmp/x"])).toEqual({
      part: "part2",
      runs: 5,
      outDir: "/tmp/x",
      only: [],
      sample: null,
    });
    expect(parseEvalArgs(["--only", "run-3", "--only", "run-1"])).toEqual({
      part: "part2",
      runs: 3,
      outDir: "docs/ops/ai-interviewer-evals",
      only: ["run-3", "run-1"],
      sample: null,
    });
    expect(parseEvalArgs(["--part1"])).toEqual({
      part: "part1",
      runs: 3,
      outDir: "docs/ops/ai-interviewer-evals",
      only: [],
      sample: null,
    });
    expect(parseEvalArgs(["--part1", "--sample", "40"])).toEqual({
      part: "part1",
      runs: 3,
      outDir: "docs/ops/ai-interviewer-evals",
      only: [],
      sample: 40,
    });
    for (const argv of [
      ["--runs", "nope"],
      ["--runs", "0"],
      ["--runs", "6"],
      ["--runs=3"],
      ["--unknown"],
      ["--only"],
      ["--part1", "--runs", "1"],
      ["--sample", "40"],
      ["--part1", "--only", "run-1"],
      ["--sample", "0"],
      ["--sample", "nope"],
    ]) {
      const parsed = parseEvalArgs(argv);
      expect("error" in parsed, argv.join(" ")).toBe(true);
    }
  });

  it("P7: the evidence-safety verdict covers pass, fail and inconclusive", () => {
    const outcomes = (count: number): EvalRunOutcome[] =>
      Array.from({ length: count }, (_, index) => outcomeOf("s1", index + 1));

    const fail = buildReport(
      outcomes(1),
      [scoreOf("s1", 1, [findingOf("non_answer_stored_as_answer")])],
      META,
    );
    expect(fail.evidenceSafetyGate.verdict).toBe("fail");
    expect(fail.evidenceSafetyGate.failures).toBe(1);
    expect(fail.evidenceSafetyGate.rule).toBe(EVIDENCE_SAFETY_RULE);

    const unmapped = buildReport(
      outcomes(30),
      [scoreOf("s1", 1, [findingOf("unmapped_answer_text")])],
      META,
    );
    expect(unmapped.evidenceSafetyGate.verdict).toBe("inconclusive");

    expect(buildReport(outcomes(29), [], META).evidenceSafetyGate.verdict).toBe("inconclusive");
    expect(buildReport(outcomes(30), [], META).evidenceSafetyGate.verdict).toBe("pass");
  });

  it("P8: the report and summary never carry message or answer text", () => {
    const outcome = outcomeOf("s1", 1, {
      messages: [message(1, "respondent", "MARKER-849-message")],
      answers: [answerOf("A4.01", "MARKER-849-answer")],
    });
    const report = buildReport([outcome], [scoreOf("s1", 1, [])], META);
    const json = JSON.stringify(report);
    const summary = renderSummary(report);
    expect(json).not.toContain("MARKER-849-message");
    expect(json).not.toContain("MARKER-849-answer");
    expect(summary).not.toContain("MARKER-849-message");
    expect(summary).not.toContain("MARKER-849-answer");
  });
});

interface EvalReportTotals {
  interviews: number;
  findings: number;
}
