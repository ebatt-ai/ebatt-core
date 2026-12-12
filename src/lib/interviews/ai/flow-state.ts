/**
 * The interview flow state, derived from stored rows (EBATT-853 Sprint 2, SPEC §4.3, PRD §3.1
 * requirement 1, ADR design B). Code owns the cursor, not the model and not the client: this module
 * is a pure projection over one response's pinned set, its answers and its messages.
 *
 * Derivation order is the contract:
 * 1. a latest interviewer row whose kind is `close` ends the interview: no cursor, and every open
 *    question counts as passed (it stays open for the review screen, PRD §3.4);
 * 2. otherwise the cursor is the latest interviewer row's question id;
 * 3. otherwise (no interviewer row, or a `NULL` question id on an old row) the first unanswered core
 *    question. `nextUnanswered` steps past any question with an answer row, so a form answer written
 *    after the interviewer asked still advances the cursor.
 *
 * `openQuestionIds` is every core question with no answer row, passed questions included. A respondent
 * row counts toward `nonAdvancingReplies` only when it names the cursor and its kind is `refusal`,
 * `not_applicable` or `other`: `unread` is a reader outage (never a judgement), `choice` advances,
 * and a `NULL` kind predates the column.
 *
 * Pure: no `db`, no I/O, no logging, no Node builtin, no model SDK, no `@/lib/ai/*`. It takes exactly
 * one response's set, that response's answers and that response's messages.
 */
import type { InterviewBankSet } from "../content/question-bank";
import type { InterviewAnswer } from "../response-types";
import type { InterviewMessageKind } from "../vocab";
import type { InterviewMessageFlow } from "./transcript-store";

/** The fields this module reads from one stored message; the `listMessages` shape. */
export type FlowMessage = Pick<InterviewMessageFlow, "seq" | "role" | "questionId" | "kind">;

/** The fields this module reads from one answer row. */
export type FlowAnswer = Pick<InterviewAnswer, "questionId">;

export interface InterviewFlowState {
  /** The question now open, or null when every core question is answered or the interview was closed. */
  cursorQuestionId: string | null;
  /** Every core question with no answer row (passed questions included: they stay open for review). */
  openQuestionIds: string[];
  /** Open questions before the cursor: the cursor moved past them without an answer. */
  passedQuestionIds: string[];
  /** Respondent rows against the cursor whose kind is refusal, not_applicable or other. */
  nonAdvancingReplies: number;
}

/** Kinds that leave the cursor where it is (PRD §3.4). `unread` and `choice` are deliberately absent. */
const NON_ADVANCING: ReadonlySet<InterviewMessageKind> = new Set([
  "refusal", "not_applicable", "other",
]);

/** The latest interviewer row by seq, or null. */
function latestInterviewer(messages: readonly FlowMessage[]): FlowMessage | null {
  let latest: FlowMessage | null = null;
  for (const message of messages) {
    if (message.role !== "interviewer") continue;
    if (latest === null || message.seq > latest.seq) latest = message;
  }
  return latest;
}

/** First index at or after `from` whose question has no answer row, or null. */
function nextUnanswered(
  core: readonly string[],
  answered: ReadonlySet<string>,
  from: number,
): number | null {
  for (let index = Math.max(0, from); index < core.length; index += 1) {
    if (!answered.has(core[index])) return index;
  }
  return null;
}

export function deriveFlowState(
  set: InterviewBankSet,
  answers: readonly FlowAnswer[],
  messages: readonly FlowMessage[],
): InterviewFlowState {
  const core = set.questions.filter((question) => question.core).map((question) => question.id);
  const answered = new Set(answers.map((answer) => answer.questionId));
  const openQuestionIds = core.filter((id) => !answered.has(id));
  const latest = latestInterviewer(messages);
  if (latest?.kind === "close") {
    return {
      cursorQuestionId: null,
      openQuestionIds,
      passedQuestionIds: [...openQuestionIds],
      nonAdvancingReplies: 0,
    };
  }
  const indexById = new Map(core.map((id, index) => [id, index]));
  const askedAt = latest === null || latest.questionId === null
    ? null
    : indexById.get(latest.questionId) ?? null;
  const cursor = askedAt === null
    ? nextUnanswered(core, answered, 0)
    : nextUnanswered(core, answered, askedAt);
  if (cursor === null) {
    return {
      cursorQuestionId: null,
      openQuestionIds,
      passedQuestionIds: [],
      nonAdvancingReplies: 0,
    };
  }
  const cursorQuestionId = core[cursor];
  return {
    cursorQuestionId,
    openQuestionIds,
    passedQuestionIds: core.slice(0, cursor).filter((id) => !answered.has(id)),
    nonAdvancingReplies: messages.filter((message) =>
      message.role === "respondent"
      && message.questionId === cursorQuestionId
      && message.kind !== null
      && NON_ADVANCING.has(message.kind)).length,
  };
}
