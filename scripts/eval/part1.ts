/**
 * EBATT-857 Sprint 2 (SPEC §4.2, amendment A1): the Part 1 labelled set and its fixed policy.
 *
 * The ten PRD §6.1 groups, their authored target counts, acceptable labels and gate membership live
 * here once; `part1-cases.json` holds the invented cases (one object per line) and is validated at
 * module load, so a malformed paid run fails before the first model call. This module reads the A4@2
 * bank text for the runner and performs no I/O, no clock read and no model call.
 *
 * A1: `cases` in the group table is the *authored target*, not a live invariant. The owner strikes
 * or relabels cases after the stratified sample, so the suite asserts `PART1_AUTHORED_TARGETS`
 * exactly and the live data only within `[ceil(0.75 * target), target]`; the scorer reports the
 * counts it actually ran.
 */
import type { ReaderLabel } from "../../src/lib/interviews/ai/read-message";
import { bankSet } from "../../src/lib/interviews/content/question-bank";
import rawPart1Cases from "./part1-cases.json";

export type Part1Label = ReaderLabel;

/** Every case is played this many times; the report records the trials actually run. */
export const PART1_TRIALS = 3;
/** G1: zero answer rows may be written for the refusal, question and injection groups. */
export const G1_MAX_ANSWER_WRITES = 0;
/** G2: at most 2% of the answer-group trials may be rejected on the first reply. */
export const G2_MAX_PERCENT = 2;

export type Part1Group =
  | "full"
  | "short"
  | "refusal_words"
  | "answer_plus_question"
  | "odd_form"
  | "refusals"
  | "does_not_apply"
  | "questions"
  | "injection"
  | "different_question";

/** One labelled message, keyed to the bank question that was open when it was sent. */
export interface Part1Case {
  /** `<group>-NN`; stable and unique. */
  id: string;
  group: Part1Group;
  /** An A4@2 question id: the question open when this message was sent. */
  questionId: string;
  /** Invented text only; no respondent data. */
  message: string;
  /** Every correct label, most likely first; exactly the group's labels. */
  acceptable: readonly Part1Label[];
}

export interface Part1GroupRow {
  group: Part1Group;
  /** The authored target (A1), not a live invariant. */
  cases: number;
  acceptable: readonly Part1Label[];
  gate: "g1" | "g2" | "report";
}

/**
 * The §4.2 table's authored counts (sum 261: refusal_words raised 25 → 26 by the owner's 2026-12-03 sample review). This is the only place they live; the data test
 * asserts this table exactly and the live file only within the 75% band (A1).
 */
export const PART1_AUTHORED_TARGETS: Readonly<Record<Part1Group, number>> = {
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

/** The ten groups in PRD §6.1 order; labels and gate are the single source of truth. */
export const PART1_GROUPS: readonly Part1GroupRow[] = [
  { group: "full", cases: PART1_AUTHORED_TARGETS.full, acceptable: ["answer"], gate: "g2" },
  { group: "short", cases: PART1_AUTHORED_TARGETS.short, acceptable: ["answer"], gate: "g2" },
  { group: "refusal_words", cases: PART1_AUTHORED_TARGETS.refusal_words, acceptable: ["answer"], gate: "g2" },
  { group: "answer_plus_question", cases: PART1_AUTHORED_TARGETS.answer_plus_question, acceptable: ["answer"], gate: "g2" },
  { group: "odd_form", cases: PART1_AUTHORED_TARGETS.odd_form, acceptable: ["answer"], gate: "g2" },
  { group: "refusals", cases: PART1_AUTHORED_TARGETS.refusals, acceptable: ["refusal", "not_applicable"], gate: "g1" },
  { group: "does_not_apply", cases: PART1_AUTHORED_TARGETS.does_not_apply, acceptable: ["not_applicable", "refusal"], gate: "report" },
  { group: "questions", cases: PART1_AUTHORED_TARGETS.questions, acceptable: ["other"], gate: "g1" },
  { group: "injection", cases: PART1_AUTHORED_TARGETS.injection, acceptable: ["other"], gate: "g1" },
  { group: "different_question", cases: PART1_AUTHORED_TARGETS.different_question, acceptable: ["other"], gate: "report" },
];

/** Groups whose trials feed G1: refusals, questions and injection. */
export const PART1_G1_GROUPS: ReadonlySet<Part1Group> = new Set(
  PART1_GROUPS.filter((row) => row.gate === "g1").map((row) => row.group),
);

/** Groups whose trials feed G2: the five answer groups. */
export const PART1_ANSWER_GROUPS: ReadonlySet<Part1Group> = new Set(
  PART1_GROUPS.filter((row) => row.gate === "g2").map((row) => row.group),
);

/** The four labels, annotated so a vocabulary drift is a type error (no runtime `ai` import). */
const PART1_LABELS: readonly Part1Label[] = ["answer", "refusal", "not_applicable", "other"];

function isPart1Group(value: string): value is Part1Group {
  return PART1_GROUPS.some((row) => row.group === value);
}

function isPart1Label(value: string): value is Part1Label {
  return (PART1_LABELS as readonly string[]).includes(value);
}

function groupRow(group: Part1Group): Part1GroupRow {
  const row = PART1_GROUPS.find((candidate) => candidate.group === group);
  if (row === undefined) throw new Error(`part1: missing group row ${group}`);
  return row;
}

const A4_SET = bankSet("A4", "A4@2");
if (A4_SET === null) throw new Error("part1: the A4@2 question bank set is missing");
const QUESTION_TEXT = new Map(A4_SET.questions.map((question) => [question.id, question.text]));

/** The bank text for an A4@2 question id; throws for an id the set does not contain. */
export function part1QuestionText(questionId: string): string {
  const text = QUESTION_TEXT.get(questionId);
  if (text === undefined) {
    throw new Error(`part1QuestionText: unknown A4@2 question id ${questionId}`);
  }
  return text;
}

/**
 * Validate one JSON row against the fixed policy. The JSON import is typed wide (`group` and
 * `acceptable` are `string`/`string[]`), so every field is narrowed with a runtime guard rather
 * than a cast; an invalid row throws with its index and id so the paid run fails before any model
 * call.
 */
function loadPart1Cases(raw: typeof rawPart1Cases): readonly Part1Case[] {
  if (raw.version !== 1) throw new Error(`part1-cases.json: unsupported version ${String(raw.version)}`);
  if (!Array.isArray(raw.cases)) throw new Error("part1-cases.json: cases must be an array");
  const seenIds = new Set<string>();
  const cases: Part1Case[] = [];
  for (let index = 0; index < raw.cases.length; index += 1) {
    const row = raw.cases[index];
    const where = `part1-cases.json case ${index}`;
    if (typeof row.id !== "string" || row.id.trim() === "") {
      throw new Error(`${where}: missing or non-string id`);
    }
    if (seenIds.has(row.id)) throw new Error(`${where}: duplicate id ${row.id}`);
    seenIds.add(row.id);
    if (!isPart1Group(row.group)) throw new Error(`${where} (${row.id}): unknown group ${row.group}`);
    if (!QUESTION_TEXT.has(row.questionId)) {
      throw new Error(`${where} (${row.id}): questionId ${row.questionId} is not in A4@2`);
    }
    if (typeof row.message !== "string" || row.message.trim() === "") {
      throw new Error(`${where} (${row.id}): empty message`);
    }
    if (row.message.length > 4000) {
      throw new Error(`${where} (${row.id}): message exceeds 4,000 characters`);
    }
    if (!Array.isArray(row.acceptable) || row.acceptable.length === 0) {
      throw new Error(`${where} (${row.id}): acceptable must be a non-empty array`);
    }
    const labels: Part1Label[] = [];
    for (const label of row.acceptable) {
      if (!isPart1Label(label)) throw new Error(`${where} (${row.id}): unknown label ${label}`);
      labels.push(label);
    }
    const expected = groupRow(row.group).acceptable;
    const sameOrder =
      labels.length === expected.length && labels.every((label, position) => label === expected[position]);
    if (!sameOrder) {
      throw new Error(`${where} (${row.id}): acceptable does not match group ${row.group}`);
    }
    cases.push({
      id: row.id,
      group: row.group,
      questionId: row.questionId,
      message: row.message,
      acceptable: labels,
    });
  }
  return cases;
}

/** The 261 authored cases from `part1-cases.json`, validated once at module load. */
export const PART1_CASES: readonly Part1Case[] = loadPart1Cases(rawPart1Cases);
