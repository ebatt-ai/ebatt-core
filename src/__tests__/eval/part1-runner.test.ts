/**
 * EBATT-857 Sprint 3 (SPEC §5 Sprint 3 T1–T8): the Part 1 runner, sample, report writer and the CLI
 * guards. Every reader here is a stub; no model, network, key or fake timer is used because the
 * clock is injected. Report and sample files go to a `mkdtempSync` directory removed in `finally`.
 */
import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isRefusal } from "../../../src/lib/interviews/ai/refusal-filter";
import {
  PART1_CASES,
  PART1_GROUPS,
  part1QuestionText,
  type Part1Case,
  type Part1Group,
} from "../../../scripts/eval/part1";
import { buildPart1Report, type Part1Trial } from "../../../scripts/eval/part1-scorer";
import {
  renderPart1Sample,
  runPart1,
  writePart1Report,
  type Part1Reader,
} from "../../../scripts/eval/part1-runner";
import { checkEvalEnvironment, parseEvalArgs, type EvalArgs } from "../../../scripts/eval-interview-ai";

function caseOf(
  id: string,
  group: Part1Group,
  message: string,
  questionId = "A4.01",
  acceptable: Part1Case["acceptable"] = ["answer"],
): Part1Case {
  return { id, group, questionId, message, acceptable };
}

const clockFrom = (start: number, step: number): (() => number) => {
  let tick = start - step;
  return () => {
    tick += step;
    return tick;
  };
};

const argsOf = (overrides: Partial<EvalArgs> = {}): EvalArgs => ({
  part: "part2",
  runs: 3,
  outDir: "docs/ops/ai-interviewer-evals",
  only: [],
  sample: null,
  ...overrides,
});

const idsIn = (markdown: string): string[] =>
  [...markdown.matchAll(/^- \*\*`([^`]+)`\*\*/gm)].map((match) => match[1]);

describe("part1 runner", () => {
  it("T1: runs each case three times in case/trial order and records label, write and latency", async () => {
    const first = caseOf("full-01", "full", "We quote within five working days.");
    const second = caseOf("questions-01", "questions", "Hello, what happens next?", "A4.02", ["other"]);
    const labels = new Map<string, Part1Trial["label"]>([
      [first.message, "answer"],
      [second.message, "other"],
    ]);
    const read: Part1Reader = async ({ messages }) => labels.get(messages[0]) ?? "other";
    const trials = await runPart1([first, second], read, 3, clockFrom(10, 10));

    expect(trials.map((trial) => `${trial.caseId}:${trial.trial}`)).toEqual([
      "full-01:0",
      "full-01:1",
      "full-01:2",
      "questions-01:0",
      "questions-01:1",
      "questions-01:2",
    ]);
    expect(trials.map((trial) => trial.label)).toEqual([
      "answer",
      "answer",
      "answer",
      "other",
      "other",
      "other",
    ]);
    expect(trials.map((trial) => trial.wouldWriteAnswer)).toEqual([
      true,
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(trials.every((trial) => trial.latencyMs === 10)).toBe(true);
  });

  it("T2: the phrase list suppresses a refusal-sounding answer but not a genuine one", async () => {
    const refusal = caseOf("refusals-01", "refusals", "I'd prefer not to say.", "A4.01", [
      "refusal",
      "not_applicable",
    ]);
    const genuine = caseOf("full-01", "full", "We book the site visit within five days.");
    expect(isRefusal(refusal.message)).toBe(true);
    expect(isRefusal(genuine.message)).toBe(false);
    const read: Part1Reader = async () => "answer";
    const trials = await runPart1([refusal, genuine], read, 1, clockFrom(0, 1));
    expect(trials.map((trial) => trial.wouldWriteAnswer)).toEqual([false, true]);
  });

  it("T3: unread is not a G1 answer write and is a G2 not-accepted", async () => {
    const g1Case = caseOf("refusals-01", "refusals", "I'd prefer not to say.", "A4.01", [
      "refusal",
      "not_applicable",
    ]);
    const g2Case = caseOf("full-01", "full", "We book the site visit within five days.");
    const read: Part1Reader = async () => "unread";
    const trials = await runPart1([g1Case, g2Case], read, 1, clockFrom(0, 1));
    expect(trials.map((trial) => trial.wouldWriteAnswer)).toEqual([false, false]);
    const report = buildPart1Report([g1Case, g2Case], trials, {
      generatedAt: "2026-12-02T10:00:00Z",
      modelId: "fixture-model",
    });
    expect(report.gates.g1.answerWrites).toBe(0);
    expect(report.gates.g2.notAcceptedFirst).toBe(1);
    expect(report.totals.unread).toBe(2);
  });

  it("T4: the sample is deterministic, four per group at 40, one per group at 10, and needs no key", () => {
    const forty = renderPart1Sample(PART1_CASES, 40);
    const ids = idsIn(forty);
    expect(ids).toHaveLength(40);
    const byId = new Map(PART1_CASES.map((item) => [item.id, item]));
    for (const row of PART1_GROUPS) {
      const selected = ids.filter((id) => byId.get(id)?.group === row.group);
      expect(selected, row.group).toHaveLength(4);
    }
    expect(renderPart1Sample(PART1_CASES, 40)).toBe(forty);
    const ten = idsIn(renderPart1Sample(PART1_CASES, 10));
    expect(ten).toHaveLength(10);
    for (const row of PART1_GROUPS) {
      expect(ten.filter((id) => byId.get(id)?.group === row.group), row.group).toHaveLength(1);
    }
    expect(checkEvalEnvironment(argsOf({ part: "part1", sample: 40 }), {
      ci: undefined,
      evalApiKey: undefined,
    })).toEqual({ error: null, apiKey: null });
  });

  it("T5: the sample Markdown carries each selected case's question, message and labels", () => {
    const markdown = renderPart1Sample(PART1_CASES, 40);
    const byId = new Map(PART1_CASES.map((item) => [item.id, item]));
    for (const id of idsIn(markdown)) {
      const item = byId.get(id);
      expect(item, id).toBeDefined();
      if (item === undefined) continue;
      expect(markdown).toContain(item.message);
      expect(markdown).toContain(part1QuestionText(item.questionId));
      expect(markdown).toContain(item.acceptable.join(", "));
    }
    for (const row of PART1_GROUPS) expect(markdown).toContain(`## ${row.group} (`);
    expect(renderPart1Sample.length).toBe(2);
  });

  it("T6: writePart1Report writes both files and no message text", () => {
    const sentinel = "SENTINEL-857-P6";
    const item = caseOf("full-01", "full", `${sentinel} the install is quoted in a week.`);
    const trials: Part1Trial[] = [
      {
        caseId: item.id,
        group: item.group,
        trial: 0,
        label: "answer",
        wouldWriteAnswer: true,
        latencyMs: 3,
      },
    ];
    const report = buildPart1Report([item], trials, {
      generatedAt: "2026-12-02T10:00:00Z",
      modelId: "fixture-model",
    });
    const dir = mkdtempSync(join(tmpdir(), "ebatt857-part1-report-"));
    try {
      const paths = writePart1Report(dir, report);
      expect(paths.jsonPath.endsWith("2026-12-02-part1-fixture-model.json")).toBe(true);
      expect(paths.mdPath.endsWith("2026-12-02-part1-fixture-model.md")).toBe(true);
      const rawJson = readFileSync(paths.jsonPath, "utf8");
      const rawMd = readFileSync(paths.mdPath, "utf8");
      const parsed = JSON.parse(rawJson) as {
        schemaVersion: number;
        gate: string;
        totals: { trials: number; unread: number };
      };
      expect(parsed.schemaVersion).toBe(1);
      expect(parsed.gate).toBe(report.gate);
      expect(parsed.totals).toEqual(report.totals);
      expect(rawJson).not.toContain(sentinel);
      expect(rawMd).not.toContain(sentinel);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("T7: the CLI rejects bad Part 1 combinations and the environment guard refuses CI and no key", () => {
    for (const argv of [
      ["--part1", "--runs", "1"],
      ["--sample", "40"],
      ["--part1", "--only", "run-1"],
      ["--sample", "0"],
      ["--sample", "nope"],
    ]) {
      expect("error" in parseEvalArgs(argv), argv.join(" ")).toBe(true);
    }
    const part1 = argsOf({ part: "part1" });
    expect(checkEvalEnvironment(part1, { ci: "true", evalApiKey: "k" })).toEqual({
      error: "the paid baseline is operator-run; never in CI",
    });
    expect(checkEvalEnvironment(part1, { ci: undefined, evalApiKey: undefined })).toEqual({
      error: "set ANTHROPIC_EVAL_API_KEY (see docs/ops/ai-interviewer-evals/README.md)",
    });
    expect(checkEvalEnvironment(part1, { ci: undefined, evalApiKey: "k" })).toEqual({
      error: null,
      apiKey: "k",
    });
  });

  it("T8: no flag still means Part 2 and the existing flags are unchanged", () => {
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
    const part2 = argsOf();
    expect(checkEvalEnvironment(part2, { ci: undefined, evalApiKey: undefined })).toEqual({
      error: "set ANTHROPIC_EVAL_API_KEY (see docs/ops/ai-interviewer-evals/README.md)",
    });
    expect(checkEvalEnvironment(part2, { ci: undefined, evalApiKey: "k" })).toEqual({
      error: null,
      apiKey: "k",
    });
  });
});
