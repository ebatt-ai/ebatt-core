/**
 * EBATT-857 Sprint 3 (SPEC §4.4): the Part 1 runner, stratified sample and report writer.
 *
 * Mechanism only: the reader and the clock are injected, so the runner never reaches a model or a
 * network, and a case's message text never enters a `Part1Trial` or a `Part1Report`. `runPart1` is
 * sequential in case order and then trial order, so the latency sample is not contaminated by
 * concurrency; the phrase list is applied exactly as the turn engine will apply it.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ReaderDecision } from "../../src/lib/interviews/ai/read-message";
import { isRefusal } from "../../src/lib/interviews/ai/refusal-filter";
import { type Part1Report, type Part1Trial } from "./part1-scorer";
import { PART1_GROUPS, PART1_TRIALS, part1QuestionText, type Part1Case } from "./part1";

export type Part1Reader = (input: {
  questionText: string;
  messages: readonly string[];
}) => Promise<ReaderDecision>;

/** Play every case `trialsPerCase` times; the clock is injected so latency tests are deterministic. */
export async function runPart1(
  cases: readonly Part1Case[],
  read: Part1Reader,
  trialsPerCase: number = PART1_TRIALS,
  now: () => number = Date.now,
): Promise<Part1Trial[]> {
  const trials: Part1Trial[] = [];
  for (const item of cases) {
    for (let trial = 0; trial < trialsPerCase; trial += 1) {
      const started = now();
      const label = await read({
        questionText: part1QuestionText(item.questionId),
        messages: [item.message],
      });
      trials.push({
        caseId: item.id,
        group: item.group,
        trial,
        label,
        wouldWriteAnswer: label === "answer" && !isRefusal(item.message),
        latencyMs: now() - started,
      });
    }
  }
  return trials;
}

function describeCase(item: Part1Case): string {
  return [
    `- **\`${item.id}\`** — question \`${item.questionId}\`: ${part1QuestionText(item.questionId)}`,
    `  - acceptable: ${item.acceptable.join(", ")}`,
    `  - message: ${item.message}`,
  ].join("\n");
}

/**
 * A deterministic stratified sample of `size` cases, as Markdown. Group order is `PART1_GROUPS`
 * order; each group takes `floor(size / groups)` cases (plus one for the first `size % groups`)
 * at evenly spaced indexes. A group smaller than its share (after the owner's strikes) gives every
 * case it has, so the sample can be smaller than `size`; the heading prints the actual count.
 */
export function renderPart1Sample(cases: readonly Part1Case[], size: number): string {
  const base = size <= 0 ? 0 : Math.floor(size / PART1_GROUPS.length);
  const extra = size <= 0 ? 0 : size % PART1_GROUPS.length;
  const blocks: string[] = [];
  let selected = 0;
  PART1_GROUPS.forEach((row, index) => {
    const groupCases = cases.filter((item) => item.group === row.group);
    const take = Math.min(groupCases.length, base + (index < extra ? 1 : 0));
    if (take <= 0) return;
    const picked = Array.from({ length: take }, (_, k) =>
      groupCases[Math.floor(((k + 0.5) * groupCases.length) / take)],
    );
    selected += picked.length;
    blocks.push(`## ${row.group} (${picked.length})`, "", ...picked.map(describeCase), "");
  });
  return [
    `# EBATT-857 Part 1 stratified sample (${selected} cases)`,
    "",
    "No model call. Strikes and relabels go in `scripts/eval/part1-cases.json`.",
    "",
    ...blocks,
  ].join("\n");
}

const SUMMARY_LABELS = ["answer", "refusal", "not_applicable", "other", "unread"] as const;

/** The Markdown sibling of the JSON report; carries ids and labels only, never a message text. */
function part1Summary(report: Part1Report): string {
  const { g1, g2 } = report.gates;
  const baseline = report.majorityBaseline;
  const confusionRows = (["refusals", "does_not_apply"] as const).map((group) => {
    const counts = report.confusion[group];
    return `| ${group} | ${SUMMARY_LABELS.map((label) => counts[label] ?? 0).join(" | ")} |`;
  });
  const failureRows = report.failures.map(
    (failure) =>
      `| \`${failure.caseId}\` | ${failure.group} | ${failure.trial} | ` +
      `${failure.expected.join(", ")} | ${failure.label} | ${failure.wouldWriteAnswer} |`,
  );
  return [
    "# EBATT-857 Part 1 report",
    "",
    `Generated: ${report.generatedAt} — model: ${report.modelId}`,
    "",
    `Gate: **${report.gate}**`,
    "",
    `- G1: ${g1.verdict} — ${g1.answerWrites} answer write(s) in ${g1.trials} trial(s); ${g1.rule}`,
    `- G2: ${g2.verdict} — ${g2.notAcceptedFirst}/${g2.trials} not accepted ` +
      `(${g2.rate.toFixed(2)}%); ${g2.rule}`,
    "",
    `Majority baseline (\`${baseline.label}\`): G1 ${baseline.g1AnswerWrites} answer write(s); ` +
      `G2 ${baseline.g2NotAcceptedFirst} not accepted.`,
    "",
    `| Group | ${SUMMARY_LABELS.join(" | ")} |`,
    `| --- | ${SUMMARY_LABELS.map(() => "---").join(" | ")} |`,
    ...confusionRows,
    "",
    `Latency: p50 ${report.latencyMs.p50} ms; p95 ${report.latencyMs.p95} ms; ` +
      `${report.latencyMs.count} sample(s).`,
    `Totals: ${report.totals.trials} trial(s); ${report.totals.unread} unread.`,
    `Failures: ${report.failures.length}`,
    ...(failureRows.length === 0
      ? []
      : [
          "",
          "| Case | Group | Trial | Expected | Label | Would write answer |",
          "| --- | --- | --- | --- | --- | --- |",
          ...failureRows,
        ]),
    "",
  ].join("\n");
}

/** `<YYYY-MM-DD>-part1-<modelId>.json` and `.md`; creates `dir` if absent. */
export function writePart1Report(
  dir: string,
  report: Part1Report,
): { jsonPath: string; mdPath: string } {
  mkdirSync(dir, { recursive: true });
  const date = report.generatedAt.slice(0, 10);
  const model = report.modelId.replace(/[^A-Za-z0-9._-]+/g, "-");
  const jsonPath = join(dir, `${date}-part1-${model}.json`);
  const mdPath = jsonPath.replace(/\.json$/, ".md");
  writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  writeFileSync(mdPath, `${part1Summary(report)}\n`, "utf8");
  return { jsonPath, mdPath };
}

/** Write the sample to `dir/part1-sample.md` (created if absent) and return the path. */
export function writePart1Sample(dir: string, markdown: string): string {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, "part1-sample.md");
  writeFileSync(path, `${markdown}\n`, "utf8");
  return path;
}
