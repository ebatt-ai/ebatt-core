/**
 * EBATT-859 Sprint 1 — the scripted chat turn (SPEC §4.1, PRD §3.4, design B).
 *
 * Code owns the cursor, the words and the writes; the model only labels the latest typed message
 * (`readMessageWithUsage`). `runChatTurn` handles the three bodies the chat route accepts — open,
 * typed and tap — and returns the public reply, the reader outage or the refusal to write. An open
 * or a tap never calls a model and never builds a provider; a typed turn calls the reader only when
 * the route passes a model, otherwise the appended message is marked `unread`.
 *
 * The whole turn is one `writeTurn` batch (or one guarded UPDATE for the unread branch). The reader
 * label, the answer (if any) and the interviewer row are guarded by the existing writer SQL, so a
 * refused statement becomes `not_writable` and the route shows the form fallback.
 *
 * Every turn emits exactly one `console.info` line with the request id, the label, the elapsed
 * milliseconds and the reader's token totals. It never carries a message, a reply, a question or a
 * model id. No `console.log`, no Node builtin, no direct `@/lib/ai/*` import.
 */
import type { LanguageModel } from "ai";
import type { D1Database } from "@/lib/cloudflare-types";
import { deriveFlowState, type InterviewFlowState } from "./flow-state";
import { readMessageWithUsage } from "./read-message";
import {
  latestInterviewer,
  latestInterviewerAny,
  pendingFor,
  replyFromPlan,
  replyFromRow,
  type ChatChoice,
  type ChatTurnReply,
} from "./reply";
import { appendMessage, listMessages, type InterviewMessageFlow } from "./transcript-store";
import type { ChatTarget } from "./turn";
import { planTurn } from "./turn-engine";
import { writeTurn } from "./turn-writer";

export type { ChatChoice, ChatTurnReply };

export type ChatTurnBody =
  | { type: "open" }
  | { type: "typed"; text: string; seq: number }
  | { type: "tap"; choice: ChatChoice };

export interface ChatTurnInput {
  db: D1Database;
  target: ChatTarget;
  requestId: string;
  /** `performance.now()` at the request start. */
  startedAt: number;
  body: ChatTurnBody;
  /** Typed turns only. Absent means the reader is unavailable: the message is marked unread. */
  model?: LanguageModel;
  modelId?: string;
  signal?: AbortSignal;
}

export type ChatTurnOutcome =
  | { kind: "reply"; reply: ChatTurnReply }
  | { kind: "unread"; seq: number }
  | { kind: "no_cursor" }
  | { kind: "not_writable"; reason: string };

/** The reader's usage and label for the one log line. */
interface TurnLog {
  label: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

/** The highest stored seq, or 0 when the transcript is empty. */
function highestSeq(rows: readonly InterviewMessageFlow[]): number {
  return rows.reduce((highest, row) => Math.max(highest, row.seq), 0);
}

/** The flow state from the target's pinned set and answers and the stored transcript. */
function flowFor(target: ChatTarget, rows: readonly InterviewMessageFlow[]): InterviewFlowState {
  return deriveFlowState(
    target.set,
    target.answeredIds.map((questionId) => ({ questionId })),
    rows,
  );
}

/**
 * Mark one appended respondent message `unread` under the same guard chain as the turn writer:
 * response in progress, respondent active, invitation sent. Returns true exactly when the row was
 * updated.
 */
async function markUnread(db: D1Database, responseId: string, seq: number): Promise<boolean> {
  const row = await db
    .prepare(`UPDATE interview_messages
   SET kind = 'unread'
 WHERE response_id = ?1 AND seq = ?2 AND role = 'respondent'
   AND EXISTS (SELECT 1 FROM interview_responses r
                 JOIN interview_respondents p ON p.id = r.respondent_id
                 JOIN interview_invitations i ON i.id = p.invitation_id
                WHERE r.id = ?1 AND r.status = 'in_progress'
                  AND p.status = 'active' AND i.status = 'sent')
 RETURNING seq`)
    .bind(responseId, seq)
    .first<{ seq: number }>();
  return row !== null;
}

/** The one `unread` outcome, or `guard_refused` when the guard chain rejected the UPDATE. */
async function unreadOutcome(input: ChatTurnInput, seq: number): Promise<ChatTurnOutcome> {
  const marked = await markUnread(input.db, input.target.responseId, seq);
  return marked ? { kind: "unread", seq } : { kind: "not_writable", reason: "guard_refused" };
}

/** One D1 append with the cursor's question id, or the reason no append happened. */
export async function appendTypedMessage(
  db: D1Database,
  target: ChatTarget,
  text: string,
): Promise<{ seq: number } | { kind: "no_cursor" | "not_writable" }> {
  const rows = await listMessages(db, target.responseId);
  const flow = flowFor(target, rows);
  if (flow.cursorQuestionId === null) return { kind: "no_cursor" };
  const seq = await appendMessage(db, {
    responseId: target.responseId,
    role: "respondent",
    content: text,
    questionId: flow.cursorQuestionId,
  });
  if (seq === null) return { kind: "not_writable" };
  return { seq };
}

/** The open turn: show the stored new-style row, the stored close, or write the first question. */
async function openOutcome(
  input: ChatTurnInput,
  rows: readonly InterviewMessageFlow[],
  flow: InterviewFlowState,
): Promise<ChatTurnOutcome> {
  const cursorId = flow.cursorQuestionId;
  if (cursorId === null) {
    const latest = latestInterviewerAny(rows);
    if (latest !== null && latest.kind === "close") {
      return { kind: "reply", reply: replyFromRow({ ...latest, kind: "close" }) };
    }
    return { kind: "no_cursor" };
  }
  const stored = latestInterviewer(rows);
  if (stored !== null && stored.questionId === cursorId) {
    return { kind: "reply", reply: replyFromRow(stored) };
  }

  const plan = planTurn(input.target.set, flow, { type: "open" });
  const written = await writeTurn(input.db, {
    responseId: input.target.responseId,
    afterSeq: highestSeq(rows),
    writes: plan.writes,
  });
  if (written.kind === "written") {
    return { kind: "reply", reply: replyFromPlan(plan) };
  }

  // A lost concurrent-append race: re-read once and show the row the winner wrote for this cursor.
  const reread = await listMessages(input.db, input.target.responseId);
  const raced = latestInterviewer(reread);
  if (raced !== null && raced.questionId === cursorId) {
    return { kind: "reply", reply: replyFromRow(raced) };
  }
  return { kind: "not_writable", reason: written.reason };
}

/** The tap turn: a form disposition or a promoted pending message, with no model call. */
async function tapOutcome(
  input: ChatTurnInput,
  rows: readonly InterviewMessageFlow[],
  flow: InterviewFlowState,
): Promise<ChatTurnOutcome> {
  if (input.body.type !== "tap") throw new TypeError("tapOutcome needs a tap body");
  const cursorId = flow.cursorQuestionId;
  if (cursorId === null) return { kind: "no_cursor" };
  const plan = planTurn(input.target.set, flow, {
    type: "tap",
    choice: input.body.choice,
    pending: pendingFor(rows, cursorId),
  });
  // The no-pending "That is my answer" tap is a reply with zero writes: never call the writer.
  if (plan.writes.length === 0) {
    return { kind: "reply", reply: replyFromPlan(plan) };
  }
  const written = await writeTurn(input.db, {
    responseId: input.target.responseId,
    afterSeq: highestSeq(rows),
    writes: plan.writes,
  });
  if (written.kind === "written") {
    return { kind: "reply", reply: replyFromPlan(plan) };
  }
  return { kind: "not_writable", reason: written.reason };
}

/** The typed turn: the reader labels the message (or not, without a model) and the plan is written. */
async function typedOutcome(
  input: ChatTurnInput,
  rows: readonly InterviewMessageFlow[],
  flow: InterviewFlowState,
  log: TurnLog,
): Promise<ChatTurnOutcome> {
  if (input.body.type !== "typed") throw new TypeError("typedOutcome needs a typed body");
  const cursorId = flow.cursorQuestionId;
  if (cursorId === null) return { kind: "no_cursor" };
  const question = input.target.set.questions.find((entry) => entry.id === cursorId);
  const messages = rows
    .filter((row) => row.role === "respondent" && row.questionId === cursorId)
    .map((row) => row.content);

  if (input.model === undefined) return unreadOutcome(input, input.body.seq);

  const result = await readMessageWithUsage({
    model: input.model,
    questionText: question?.text ?? "",
    messages,
    signal: input.signal,
  });
  log.label = result.decision;
  log.inputTokens = result.usage.inputTokens;
  log.outputTokens = result.usage.outputTokens;
  if (result.decision === "unread") return unreadOutcome(input, input.body.seq);

  const plan = planTurn(input.target.set, flow, {
    type: "typed",
    label: result.decision,
    text: input.body.text,
    seq: input.body.seq,
  });
  const written = await writeTurn(input.db, {
    responseId: input.target.responseId,
    afterSeq: highestSeq(rows),
    writes: plan.writes,
  });
  if (written.kind === "written") {
    return { kind: "reply", reply: replyFromPlan(plan) };
  }
  return { kind: "not_writable", reason: written.reason };
}

/**
 * One scripted turn. Emits exactly one structured `console.info` line per call, even when a read
 * or a write throws; the line never contains respondent text.
 */
export async function runChatTurn(input: ChatTurnInput): Promise<ChatTurnOutcome> {
  const log: TurnLog = {
    label: input.body.type === "open"
      ? "open"
      : input.body.type === "tap"
        ? input.body.choice
        : "unread",
    inputTokens: null,
    outputTokens: null,
  };
  try {
    const rows = await listMessages(input.db, input.target.responseId);
    const flow = flowFor(input.target, rows);
    if (input.body.type === "open") return await openOutcome(input, rows, flow);
    if (input.body.type === "tap") return await tapOutcome(input, rows, flow);
    return await typedOutcome(input, rows, flow, log);
  } finally {
    console.info(JSON.stringify({
      event: "interview_chat_turn",
      requestId: input.requestId,
      label: log.label,
      ms: Math.round(performance.now() - input.startedAt),
      inputTokens: log.inputTokens,
      outputTokens: log.outputTokens,
    }));
  }
}
