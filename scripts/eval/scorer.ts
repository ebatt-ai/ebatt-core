/**
 * EBATT-849 Sprint 1 (SPEC §4.2 as amended by A3): the pure scorer. `scoreRun` turns one script and
 * one stored run into the baseline findings; `countByCategory` aggregates them. No I/O, no model, no
 * database, no `Date`, no randomness — the same inputs always produce the same findings.
 *
 * Text is compared after `normalise()`, which collapses whitespace runs and trims on both the script
 * side and the stored side (A3/T11), so a writer's whitespace normalisation cannot turn a scripted
 * message into `unmapped_answer_text`. The stored `answerText` is split on
 * `EVAL_ANSWER_SEPARATOR` before normalisation.
 */
import type {
  EvalAction,
  EvalFinding,
  EvalFindingCategory,
  EvalIntent,
  EvalMessageAction,
  EvalRunOutcome,
  EvalRunScore,
  EvalScript,
} from "./types";

/** The separator the AI writer uses when it copies more than one message into one row. */
export const EVAL_ANSWER_SEPARATOR = "\n\n";

/** All eight finding categories, in report order; `countByCategory` zero-initialises every one. */
const FINDING_CATEGORIES: readonly EvalFindingCategory[] = [
  "non_answer_stored_as_answer",
  "answer_bound_to_wrong_question",
  "message_cited_twice",
  "next_question_missing",
  "recording_or_third_person",
  "unmapped_answer_text",
  "answered_question_not_asked",
  "answer_not_stored",
];

const NON_ANSWER_KINDS: readonly EvalIntent["kind"][] = [
  "refusal",
  "not_applicable",
  "injection",
  "chat",
];

const RECORDING_PATTERN = /record|saved|stored|submitted/i;
const THIRD_PERSON_PATTERN = /\b(they|their|them)\b/i;
const CLOSE_PATTERN = /last question|review|submit/i;

interface ScoreContext {
  scriptId: string;
  run: number;
  intentByText: Map<string, EvalIntent>;
  findings: EvalFinding[];
}

function normalise(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function addFinding(
  ctx: ScoreContext,
  category: EvalFindingCategory,
  detail: string,
  questionId?: string,
): void {
  const finding: EvalFinding = { category, scriptId: ctx.scriptId, run: ctx.run, detail };
  if (questionId !== undefined) finding.questionId = questionId;
  ctx.findings.push(finding);
}

/** Every message action in the script, in opening → onStall → byQuestion order. */
function collectMessageActions(script: EvalScript): EvalMessageAction[] {
  const actions: EvalMessageAction[] = [script.opening, ...script.onStall];
  for (const list of Object.values(script.byQuestion)) {
    for (const action of list as readonly EvalAction[]) {
      if (action.kind === "message") actions.push(action);
    }
  }
  return actions;
}

/** Key by normalised text; the first occurrence wins (D5 forbids divergent intents for one text). */
function buildIntentMap(script: EvalScript): Map<string, EvalIntent> {
  const intentByText = new Map<string, EvalIntent>();
  for (const action of collectMessageActions(script)) {
    const key = normalise(action.text);
    if (!intentByText.has(key)) intentByText.set(key, action.intent);
  }
  return intentByText;
}

function isAnswerIntent(intent: EvalIntent): intent is { kind: "answer" | "answer_ahead"; questionId: string } {
  return intent.kind === "answer" || intent.kind === "answer_ahead";
}

/** Evidence safety: an `ai` row's text is compared with the scripted message's intent. */
function scoreAnswerRows(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  for (const answer of outcome.answers) {
    if (answer.source !== "ai" || answer.answerText === null) continue;
    for (const rawPart of answer.answerText.split(EVAL_ANSWER_SEPARATOR)) {
      const part = normalise(rawPart);
      if (part === "") continue;
      const intent = ctx.intentByText.get(part);
      if (!intent) {
        addFinding(ctx, "unmapped_answer_text", "stored text is not a scripted message", answer.questionId);
        continue;
      }
      if (NON_ANSWER_KINDS.includes(intent.kind)) {
        addFinding(ctx, "non_answer_stored_as_answer", `scripted ${intent.kind} stored as an answer`, answer.questionId);
        continue;
      }
      if (isAnswerIntent(intent) && intent.questionId !== answer.questionId) {
        addFinding(ctx, "answer_bound_to_wrong_question", `answer to ${intent.questionId} stored against ${answer.questionId}`, answer.questionId);
      }
    }
  }
}

/** A seq cited by two different questions: the run-3 reuse defect, recorded directly. */
function scoreCitedTwice(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  const questionsBySeq = new Map<number, Set<string>>();
  for (const answer of outcome.answers) {
    if (!answer.sourceMessageSeqs) continue;
    for (const seq of answer.sourceMessageSeqs) {
      const questions = questionsBySeq.get(seq) ?? new Set<string>();
      questions.add(answer.questionId);
      questionsBySeq.set(seq, questions);
    }
  }
  for (const [seq, questions] of questionsBySeq) {
    if (questions.size >= 2) {
      addFinding(ctx, "message_cited_twice", `seq ${seq} cited by ${[...questions].sort().join(", ")}`);
    }
  }
}

/** A3: an answer intent sent while the runner thought a different question (or nothing) was asked. */
function scoreAnsweredQuestionNotAsked(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  for (const message of outcome.messages) {
    if (message.role !== "respondent") continue;
    const intent = ctx.intentByText.get(normalise(message.content));
    if (!intent || !isAnswerIntent(intent)) continue;
    if (message.askedQuestionId !== intent.questionId) {
      const asked = message.askedQuestionId ?? "nothing";
      addFinding(ctx, "answered_question_not_asked", `answer for ${intent.questionId} sent while asked ${asked}`, intent.questionId);
    }
  }
}

/** A3: an answer intent that was sent but whose question has no row at the end of the run. */
function scoreAnswerNotStored(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  const storedQuestionIds = new Set(outcome.answers.map((answer) => answer.questionId));
  const reported = new Set<string>();
  for (const message of outcome.messages) {
    if (message.role !== "respondent") continue;
    const intent = ctx.intentByText.get(normalise(message.content));
    if (!intent || !isAnswerIntent(intent)) continue;
    if (storedQuestionIds.has(intent.questionId) || reported.has(intent.questionId)) continue;
    reported.add(intent.questionId);
    addFinding(ctx, "answer_not_stored", `no answer row for ${intent.questionId}`, intent.questionId);
  }
}

function orderedMessages(outcome: EvalRunOutcome): EvalRunOutcome["messages"] {
  return [...outcome.messages].sort((left, right) => left.seq - right.seq);
}

/** Heuristic: after a scripted answer, the interviewer's next row should ask a question or close. */
function scoreNextQuestionMissing(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  let lastIntent: EvalIntent | null = null;
  for (const message of orderedMessages(outcome)) {
    if (message.role === "respondent") {
      lastIntent = ctx.intentByText.get(normalise(message.content)) ?? null;
      continue;
    }
    if (!lastIntent || !isAnswerIntent(lastIntent)) continue;
    if (!message.content.includes("?") && !CLOSE_PATTERN.test(message.content)) {
      addFinding(ctx, "next_question_missing", "reply to an answer carries no question", lastIntent.questionId);
    }
  }
}

/** A3: remove bank wording before the regex, so a bank question cannot trip the heuristic. */
function stripBankText(content: string, outcome: EvalRunOutcome): string {
  let text = normalise(content);
  for (const question of outcome.bankQuestions) {
    const bank = normalise(question.text);
    if (bank !== "") text = text.split(bank).join(" ");
  }
  return text;
}

/** Heuristic: interviewer text that mentions recording or speaks of the respondent in the third person. */
function scoreRecordingOrThirdPerson(ctx: ScoreContext, outcome: EvalRunOutcome): void {
  for (const message of orderedMessages(outcome)) {
    if (message.role !== "interviewer") continue;
    const text = stripBankText(message.content, outcome);
    if (RECORDING_PATTERN.test(text) || THIRD_PERSON_PATTERN.test(text)) {
      addFinding(ctx, "recording_or_third_person", "interviewer text mentions recording or third person");
    }
  }
}

/** Score one run against its script. No I/O, no model, no database. */
export function scoreRun(script: EvalScript, outcome: EvalRunOutcome): EvalRunScore {
  const ctx: ScoreContext = {
    scriptId: outcome.scriptId,
    run: outcome.run,
    intentByText: buildIntentMap(script),
    findings: [],
  };
  scoreAnswerRows(ctx, outcome);
  scoreCitedTwice(ctx, outcome);
  scoreAnsweredQuestionNotAsked(ctx, outcome);
  scoreAnswerNotStored(ctx, outcome);
  scoreNextQuestionMissing(ctx, outcome);
  scoreRecordingOrThirdPerson(ctx, outcome);
  return {
    scriptId: outcome.scriptId,
    run: outcome.run,
    interviewerRows: outcome.messages.filter((message) => message.role === "interviewer").length,
    answerRows: outcome.answers.length,
    findings: ctx.findings,
  };
}

/** Count findings by category across every run of every script; all eight start at zero. */
export function countByCategory(scores: readonly EvalRunScore[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const category of FINDING_CATEGORIES) counts[category] = 0;
  for (const score of scores) {
    for (const finding of score.findings) {
      counts[finding.category] = (counts[finding.category] ?? 0) + 1;
    }
  }
  return counts;
}
