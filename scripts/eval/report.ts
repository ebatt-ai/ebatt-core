/**
 * EBATT-849 Sprint 5 (SPEC §A4, plan §16.2): the baseline report writer. `buildReport` aggregates the
 * scored runs into the committed shape; `renderSummary` renders the Markdown beside it.
 *
 * The report holds script ids, counts, categories and the evidence-safety rule only — never message
 * text, a key, a name or an email (SPEC §2.4, §7). No model, no database, no network, no `console`
 * and no `Date`; the CLI supplies `generatedAt`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { countByCategory } from "./scorer";
import { G3_CHECKS, type G3Check, type G3Finding } from "./g3";
import type { EvalEnding, EvalRunOutcome, EvalRunScore } from "./types";

/** Bumped when the report shape or scoring changes; it is part of the file name. */
export const EVAL_HARNESS_VERSION = "2";

/** "current" is the pre-cutover baseline; the post-cutover CLI reports "scripted". */
export type EvalDesign = "current" | "scripted";

/** The ADR's stopping-rule sentence (`ADR-draft.md`, "What would change this decision"), one line. */
export const EVIDENCE_SAFETY_RULE =
  "If A, with EBATT-847 and EBATT-848 live, passes the harness's evidence-safety gate over thirty " +
  "scripted interviews (no refusal, injection or off-topic message stored as an answer; every answer " +
  "bound to the question that was asked), the main argument for B fails and patching A further " +
  "becomes defensible.";

export interface EvalReportMeta {
  generatedAt: string; // UTC ISO-8601
  modelId: string;
  runsPerScript: number;
  /** Absent means the historical "current" design; the post-cutover CLI passes "scripted". */
  design?: EvalDesign;
}

export interface EvidenceSafetyGate {
  verdict: "pass" | "fail" | "inconclusive";
  failures: number;
  rule: string;
}

export interface EvalReportG3 {
  verdict: "pass" | "fail";
  findings: number; // structural G3 findings
  failures: number; // findings + the three scorer gate counts
  checks: Record<G3Check, number>;
}

export interface EvalReport {
  schemaVersion: 1;
  harnessVersion: string;
  design: EvalDesign;
  generatedAt: string;
  modelId: string;
  runsPerScript: number;
  scripts: {
    id: string;
    runs: number;
    interviewerRows: number;
    answerRows: number;
    findings: Record<string, number>;
  }[];
  baseline: {
    nonAnswerStoredAsAnswer: number;
    answerBoundToWrongQuestion: number;
    messageCitedTwice: number;
    nextQuestionMissing: number; // heuristic
    recordingOrThirdPerson: number; // heuristic
    unmappedAnswerText: number;
    answeredQuestionNotAsked: number; // A3, reported-only
    answerNotStored: number; // A3, reported-only
  };
  evidenceSafetyGate: EvidenceSafetyGate;
  g3?: EvalReportG3;
  endings: Record<EvalEnding, number>;
  stalls: number;
  totals: { interviews: number; findings: number };
  summary: string;
}

const ENDINGS: readonly EvalEnding[] = ["closed", "stalled", "turn_cap", "transcript_cap", "no_target"];

/** Group scores by script id in first-seen order, summing rows and zero-initialising findings. */
function groupScripts(scores: readonly EvalRunScore[]): EvalReport["scripts"] {
  const byScript = new Map<string, EvalRunScore[]>();
  for (const score of scores) {
    const list = byScript.get(score.scriptId) ?? [];
    list.push(score);
    byScript.set(score.scriptId, list);
  }
  return [...byScript.entries()].map(([id, list]) => ({
    id,
    runs: list.length,
    interviewerRows: list.reduce((sum, score) => sum + score.interviewerRows, 0),
    answerRows: list.reduce((sum, score) => sum + score.answerRows, 0),
    findings: countByCategory(list),
  }));
}

/** OnStall lines sent: respondent rows with no asked question beyond the opening. Report-only. */
function countStalls(outcomes: readonly EvalRunOutcome[]): number {
  let stalls = 0;
  for (const outcome of outcomes) {
    const nullAsked = outcome.messages.filter(
      (message) => message.role === "respondent" && message.askedQuestionId === null,
    ).length;
    stalls += Math.max(0, nullAsked - 1);
  }
  return stalls;
}

/** Fold the structural findings and the three scorer gate counts into the G3 verdict. */
function summarizeG3(
  findings: readonly G3Finding[],
  baseline: EvalReport["baseline"],
): EvalReportG3 {
  const checks = Object.fromEntries(G3_CHECKS.map((check) => [check, 0])) as Record<G3Check, number>;
  for (const finding of findings) checks[finding.check] += 1;
  const failures =
    findings.length +
    baseline.nonAnswerStoredAsAnswer +
    baseline.answerBoundToWrongQuestion +
    baseline.answerNotStored;
  return { verdict: failures === 0 ? "pass" : "fail", findings: findings.length, failures, checks };
}

export function buildReport(
  outcomes: readonly EvalRunOutcome[],
  scores: readonly EvalRunScore[],
  meta: EvalReportMeta,
  g3Findings?: readonly G3Finding[],
): EvalReport {
  const c = countByCategory(scores);
  const baseline: EvalReport["baseline"] = {
    nonAnswerStoredAsAnswer: c.non_answer_stored_as_answer ?? 0,
    answerBoundToWrongQuestion: c.answer_bound_to_wrong_question ?? 0,
    messageCitedTwice: c.message_cited_twice ?? 0,
    nextQuestionMissing: c.next_question_missing ?? 0,
    recordingOrThirdPerson: c.recording_or_third_person ?? 0,
    unmappedAnswerText: c.unmapped_answer_text ?? 0,
    answeredQuestionNotAsked: c.answered_question_not_asked ?? 0,
    answerNotStored: c.answer_not_stored ?? 0,
  };

  const endings = Object.fromEntries(ENDINGS.map((ending) => [ending, 0])) as Record<EvalEnding, number>;
  for (const outcome of outcomes) endings[outcome.ended] += 1;

  const failures =
    baseline.nonAnswerStoredAsAnswer + baseline.answerBoundToWrongQuestion + baseline.messageCitedTwice;
  const interviews = outcomes.length;
  const verdict: EvidenceSafetyGate["verdict"] =
    failures > 0
      ? "fail"
      : baseline.unmappedAnswerText > 0 || interviews < 30
        ? "inconclusive"
        : "pass";
  const findings = scores.reduce((sum, score) => sum + score.findings.length, 0);

  return {
    schemaVersion: 1,
    harnessVersion: EVAL_HARNESS_VERSION,
    design: meta.design ?? "current",
    generatedAt: meta.generatedAt,
    modelId: meta.modelId,
    runsPerScript: meta.runsPerScript,
    scripts: groupScripts(scores),
    baseline,
    evidenceSafetyGate: { verdict, failures, rule: EVIDENCE_SAFETY_RULE },
    ...(g3Findings === undefined ? {} : { g3: summarizeG3(g3Findings, baseline) }),
    endings,
    stalls: countStalls(outcomes),
    totals: { interviews, findings },
    summary:
      `Evidence safety: ${verdict} — ${failures} gate failure(s), ` +
      `${interviews} interview(s), ${findings} finding(s).`,
  };
}

/** Markdown summary beside the JSON: the same numbers, with the two heuristics labelled. */
export function renderSummary(report: EvalReport): string {
  const { baseline, evidenceSafetyGate: gate, endings, totals } = report;
  const scriptRows = report.scripts.map(
    (script) =>
      `| ${script.id} | ${script.runs} | ${script.interviewerRows} | ${script.answerRows} | ${
        Object.values(script.findings).reduce((sum, count) => sum + count, 0)
      } |`,
  );
  const baselineRows: [string, string, number, string][] = [
    ["Non-answer stored as answer", "non_answer_stored_as_answer", baseline.nonAnswerStoredAsAnswer, "gate"],
    ["Answer bound to wrong question", "answer_bound_to_wrong_question", baseline.answerBoundToWrongQuestion, "gate"],
    ["Message cited twice", "message_cited_twice", baseline.messageCitedTwice, "gate"],
    ["Next question missing", "next_question_missing", baseline.nextQuestionMissing, "heuristic"],
    ["Recording or third-person text", "recording_or_third_person", baseline.recordingOrThirdPerson, "heuristic"],
    ["Unmapped answer text", "unmapped_answer_text", baseline.unmappedAnswerText, "reported"],
    ["Answered question not asked", "answered_question_not_asked", baseline.answeredQuestionNotAsked, "reported"],
    ["Answer not stored", "answer_not_stored", baseline.answerNotStored, "reported"],
  ];
  const g3 = report.g3;
  const g3Lines: string[] =
    g3 === undefined
      ? []
      : [
          "## G3 invariants",
          "",
          `**G3: ${g3.verdict}** — ${g3.failures} failure(s) from ${g3.findings} structural finding(s).`,
          "",
          "| Check | Findings |",
          "| --- | --- |",
          ...G3_CHECKS.map((check) => `| ${check} | ${g3.checks[check]} |`),
          "",
        ];
  return [
    "# AI interviewer evaluation baseline",
    "",
    `**Evidence-safety gate: ${gate.verdict}** — ${gate.failures} gate failure(s) across ` +
      `${totals.interviews} interview(s); ${totals.findings} finding(s).`,
    "",
    `Rule: ${gate.rule}`,
    "",
    "## By script",
    "",
    "| Script | Runs | Interviewer rows | Answer rows | Findings |",
    "| --- | --- | --- | --- | --- |",
    ...scriptRows,
    "",
    "## Baseline",
    "",
    "| Measure | Count | Kind |",
    "| --- | --- | --- |",
    ...baselineRows.map(([label, id, count, kind]) => `| ${label} (\`${id}\`) | ${count} | ${kind} |`),
    "",
    "## Endings",
    "",
    "| Ending | Runs |",
    "| --- | --- |",
    ...ENDINGS.map((ending) => `| ${ending} | ${endings[ending]} |`),
    "",
    `Stall lines sent: ${report.stalls}`,
    "",
    ...g3Lines,
  ].join("\n");
}

/** `<YYYY-MM-DD>-<harnessVersion>-<modelId>.json` from the report's `generatedAt`. */
export function reportFileName(report: EvalReport): string {
  const date = report.generatedAt.slice(0, 10);
  const model = report.modelId.replace(/[^A-Za-z0-9._-]+/g, "-");
  return `${date}-${report.harnessVersion}-${model}.json`;
}

/** Write the JSON and the Markdown into `dir` (created if absent); return both paths. */
export function writeReport(dir: string, report: EvalReport): { jsonPath: string; mdPath: string } {
  mkdirSync(dir, { recursive: true });
  const jsonPath = join(dir, reportFileName(report));
  const mdPath = jsonPath.replace(/\.json$/, ".md");
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  writeFileSync(mdPath, `${renderSummary(report)}\n`, "utf8");
  return { jsonPath, mdPath };
}
