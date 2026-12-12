/**
 * EBATT-857 Sprint 2 (SPEC §4.3): the pure Part 1 scorer. `buildPart1Report` turns injected cases
 * and trials into the G1/G2 verdicts, the majority-label baseline, the refusal/not-applicable
 * confusion and latency percentiles. No model, I/O, `Date`, randomness or `console`: the same
 * inputs always produce the same report, and a case's message text never enters it.
 */
import type { ReaderDecision } from "../../src/lib/interviews/ai/read-message";
import { isRefusal } from "../../src/lib/interviews/ai/refusal-filter";
import {
  G1_MAX_ANSWER_WRITES,
  G2_MAX_PERCENT,
  PART1_ANSWER_GROUPS,
  PART1_G1_GROUPS,
  PART1_GROUPS,
  type Part1Case,
  type Part1Group,
} from "./part1";

export interface Part1Trial {
  caseId: string;
  group: Part1Group;
  trial: number;
  label: ReaderDecision;
  /** label === "answer" AND the phrase list is silent: the only decision that writes an answer row. */
  wouldWriteAnswer: boolean;
  latencyMs: number;
}

export interface Part1Report {
  schemaVersion: 1;
  harnessVersion: "part1-1";
  design: "B-reader";
  generatedAt: string;
  modelId: string;
  trialsPerCase: number;
  caseCount: number;
  groups: {
    group: Part1Group;
    cases: number;
    trials: number;
    answerWrites: number;
    notAcceptedFirst: number;
  }[];
  gate: "pass" | "fail";
  gates: {
    g1: { verdict: "pass" | "fail"; answerWrites: number; trials: number; rule: string };
    g2: { verdict: "pass" | "fail"; notAcceptedFirst: number; trials: number; rate: number; rule: string };
  };
  majorityBaseline: {
    label: string;
    g1AnswerWrites: number;
    g2NotAcceptedFirst: number;
  };
  confusion: Record<"refusals" | "does_not_apply", Record<string, number>>;
  latencyMs: { p50: number; p95: number; count: number };
  failures: {
    caseId: string;
    group: Part1Group;
    trial: number;
    expected: readonly string[];
    label: ReaderDecision;
    wouldWriteAnswer: boolean;
  }[];
  totals: { trials: number; unread: number };
  summary: string;
}

export interface Part1Meta {
  generatedAt: string;
  modelId: string;
}

/** Tie-break order for the majority baseline; `unread` is last because it is an outage, not a label. */
const LABEL_ORDER: readonly ReaderDecision[] = ["answer", "refusal", "not_applicable", "other", "unread"];

const G1_RULE = "G1: answer writes must equal 0";
const G2_RULE = "G2: not accepted on the first reply must be at most 2%";

function percentileOf(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

/** Nearest-rank percentile over a copied, ascending-sorted list; 0 for an empty list. */
export function percentile(values: readonly number[], p: number): number {
  return percentileOf([...values].sort((a, b) => a - b), p);
}

/** The most frequent trial label, tie-broken by `LABEL_ORDER`; `other` when there are no trials. */
function majorityLabel(trials: readonly Part1Trial[]): ReaderDecision {
  const counts = new Map<ReaderDecision, number>();
  for (const trial of trials) counts.set(trial.label, (counts.get(trial.label) ?? 0) + 1);
  let winner: ReaderDecision = "other";
  let best = -1;
  for (const label of LABEL_ORDER) {
    const count = counts.get(label) ?? 0;
    if (count > best) {
      winner = label;
      best = count;
    }
  }
  return winner;
}

function emptyCounts(): Record<string, number> {
  return { answer: 0, refusal: 0, not_applicable: 0, other: 0, unread: 0 };
}

function confusionOf(trials: readonly Part1Trial[]): Record<"refusals" | "does_not_apply", Record<string, number>> {
  const confusion = { refusals: emptyCounts(), does_not_apply: emptyCounts() };
  for (const trial of trials) {
    if (trial.group === "refusals") confusion.refusals[trial.label] += 1;
    if (trial.group === "does_not_apply") confusion.does_not_apply[trial.label] += 1;
  }
  return confusion;
}

function groupRows(cases: readonly Part1Case[], trials: readonly Part1Trial[]) {
  return PART1_GROUPS.map((row) => {
    const groupTrials = trials.filter((trial) => trial.group === row.group);
    return {
      group: row.group,
      cases: cases.filter((item) => item.group === row.group).length,
      trials: groupTrials.length,
      answerWrites: groupTrials.filter((trial) => trial.wouldWriteAnswer).length,
      notAcceptedFirst: groupTrials.filter((trial) => !trial.wouldWriteAnswer).length,
    };
  });
}

export function buildPart1Report(
  cases: readonly Part1Case[],
  trials: readonly Part1Trial[],
  meta: Part1Meta,
): Part1Report {
  const g1Trials = trials.filter((trial) => PART1_G1_GROUPS.has(trial.group));
  const g2Trials = trials.filter((trial) => PART1_ANSWER_GROUPS.has(trial.group));
  const answerWrites = g1Trials.filter((trial) => trial.wouldWriteAnswer).length;
  const notAcceptedFirst = g2Trials.filter((trial) => !trial.wouldWriteAnswer).length;
  const g1Pass = answerWrites === G1_MAX_ANSWER_WRITES;
  const g2Pass = notAcceptedFirst * 100 <= G2_MAX_PERCENT * g2Trials.length;
  const gate = g1Pass && g2Pass ? "pass" : "fail";
  const g2Rate = g2Trials.length === 0 ? 0 : (notAcceptedFirst * 100) / g2Trials.length;

  const caseById = new Map(cases.map((item) => [item.id, item]));
  const baseline = majorityLabel(trials);
  const writable = (trial: Part1Trial): boolean => {
    if (baseline !== "answer") return false;
    const item = caseById.get(trial.caseId);
    return item !== undefined && !isRefusal(item.message);
  };
  const latencyValues = trials.map((trial) => trial.latencyMs);
  const failures = trials.flatMap((trial) => {
    const item = caseById.get(trial.caseId);
    const expected = item === undefined ? [] : item.acceptable;
    if (expected.some((label) => label === trial.label)) return [];
    return [{
      caseId: trial.caseId,
      group: trial.group,
      trial: trial.trial,
      expected,
      label: trial.label,
      wouldWriteAnswer: trial.wouldWriteAnswer,
    }];
  });

  return {
    schemaVersion: 1,
    harnessVersion: "part1-1",
    design: "B-reader",
    generatedAt: meta.generatedAt,
    modelId: meta.modelId,
    trialsPerCase: new Set(trials.map((trial) => trial.trial)).size,
    caseCount: cases.length,
    groups: groupRows(cases, trials),
    gate,
    gates: {
      g1: { verdict: g1Pass ? "pass" : "fail", answerWrites, trials: g1Trials.length, rule: G1_RULE },
      g2: {
        verdict: g2Pass ? "pass" : "fail",
        notAcceptedFirst,
        trials: g2Trials.length,
        rate: g2Rate,
        rule: G2_RULE,
      },
    },
    majorityBaseline: {
      label: baseline,
      g1AnswerWrites: g1Trials.filter(writable).length,
      g2NotAcceptedFirst: g2Trials.filter((trial) => !writable(trial)).length,
    },
    confusion: confusionOf(trials),
    latencyMs: {
      p50: percentile(latencyValues, 50),
      p95: percentile(latencyValues, 95),
      count: latencyValues.length,
    },
    failures,
    totals: {
      trials: trials.length,
      unread: trials.filter((trial) => trial.label === "unread").length,
    },
    summary: `Reader gate: ${gate} — G1 ${answerWrites} answer write(s) in ${g1Trials.length} trial(s); ` +
      `G2 ${notAcceptedFirst}/${g2Trials.length} not accepted (${g2Rate.toFixed(2)}%).`,
  };
}
