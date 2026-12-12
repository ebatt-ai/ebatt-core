/**
 * EBATT-859 Sprint 1 — the pure reply helpers behind the scripted chat turn (SPEC §4.1).
 *
 * `run-turn.ts` owns the reads and the writes; this sibling maps stored interviewer rows and planned
 * turns to the public reply. It is pure: no database, no model, no logging, no Node builtin.
 */
import {
  INTERVIEW_INTERVIEWER_MESSAGE_KINDS,
  type InterviewInterviewerMessageKind,
} from "../vocab";
import type { InterviewMessageFlow } from "./transcript-store";
import type { TapChoice, TurnPlan, TurnWrite } from "./turn-engine";

/** The chat screen's three taps: the same set the turn planner accepts. */
export type ChatChoice = TapChoice;

/** The public reply. `buttons` is the exact tap set the screen may show under this line. */
export interface ChatTurnReply {
  reply: string;
  kind: InterviewInterviewerMessageKind;
  questionId: string | null;
  buttons: readonly ChatChoice[];
}

/** An interviewer row whose `kind` is one of the script's four moves. */
export type InterviewerRow = InterviewMessageFlow & { kind: InterviewInterviewerMessageKind };

/** True when `kind` is one of INTERVIEW_INTERVIEWER_MESSAGE_KINDS. */
function isInterviewerKind(
  kind: InterviewMessageFlow["kind"],
): kind is InterviewInterviewerMessageKind {
  return kind !== null
    && (INTERVIEW_INTERVIEWER_MESSAGE_KINDS as readonly string[]).includes(kind);
}

/** The highest-seq interviewer row, new-style only or of any kind (a legacy NULL-kind row). */
function latestInterviewerOf(
  rows: readonly InterviewMessageFlow[],
  newStyleOnly: boolean,
): InterviewMessageFlow | null {
  let latest: InterviewMessageFlow | null = null;
  for (const row of rows) {
    if (row.role !== "interviewer") continue;
    if (newStyleOnly && !isInterviewerKind(row.kind)) continue;
    if (latest === null || row.seq > latest.seq) latest = row;
  }
  return latest;
}

/** The highest-seq interviewer row with a non-null kind (the post-cutover "new-style" row). */
export function latestInterviewer(rows: readonly InterviewMessageFlow[]): InterviewerRow | null {
  const row = latestInterviewerOf(rows, true);
  return row === null ? null : { ...row, kind: row.kind as InterviewInterviewerMessageKind };
}

/** The highest-seq interviewer row of any kind, including a legacy NULL-kind row. */
export function latestInterviewerAny(rows: readonly InterviewMessageFlow[]): InterviewMessageFlow | null {
  return latestInterviewerOf(rows, false);
}

/** The tap buttons the screen may show under each scripted move. */
function buttonsFor(kind: InterviewInterviewerMessageKind): readonly ChatChoice[] {
  if (kind === "skip_offer") return ["declined", "not_applicable", "that_is_my_answer"];
  if (kind === "ask" || kind === "re_ask") return ["declined", "not_applicable"];
  return [];
}

/** An interviewer row as the public reply. */
export function replyFromRow(row: InterviewerRow): ChatTurnReply {
  return {
    reply: row.content,
    kind: row.kind,
    questionId: row.questionId,
    buttons: buttonsFor(row.kind),
  };
}

/** The last interviewer write in a plan, or undefined when it wrote none. */
function interviewerWrite(plan: TurnPlan): Extract<TurnWrite, { type: "interviewer" }> | undefined {
  let found: Extract<TurnWrite, { type: "interviewer" }> | undefined;
  for (const write of plan.writes) {
    if (write.type === "interviewer") found = write;
  }
  return found;
}

/**
 * A plan as the public reply. A zero-write plan is the no-pending "That is my answer" tap: the skip
 * line, so its kind is `skip_offer` even though the plan wrote no interviewer row.
 */
export function replyFromPlan(plan: TurnPlan): ChatTurnReply {
  const write = interviewerWrite(plan);
  const kind: InterviewInterviewerMessageKind = write?.kind ?? "skip_offer";
  return {
    reply: plan.reply,
    kind,
    questionId: plan.nextCursor,
    buttons: buttonsFor(kind),
  };
}

/** The latest respondent row for the cursor that a tap can promote, or null. */
export function pendingFor(
  rows: readonly InterviewMessageFlow[],
  cursorId: string,
): { seq: number; text: string } | null {
  let latest: InterviewMessageFlow | null = null;
  for (const row of rows) {
    if (row.role !== "respondent" || row.questionId !== cursorId) continue;
    if (row.kind !== "refusal" && row.kind !== "not_applicable" && row.kind !== "other"
      && row.kind !== "unread") continue;
    if (latest === null || row.seq > latest.seq) latest = row;
  }
  return latest === null ? null : { seq: latest.seq, text: latest.content };
}
