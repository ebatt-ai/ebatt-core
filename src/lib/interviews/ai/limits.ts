/**
 * The interview chat limits (EBATT-722 Sprint 1, SPEC §4, A7). Pure checks plus a thin wrapper over
 * the rolling-window limiter (`src/lib/rate-limit/rolling-window.ts`).
 *
 * The per-minute limit lives in an in-memory Map, so it is per Worker isolate and resets on isolate
 * restart (`rolling-window.ts:11-13`); concurrent requests can exceed it. The D1 turn budget
 * (`INTERVIEW_CHAT_MAX_TURNS_PER_RESPONSE`) and the transcript cap
 * (`INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS`) are the hard bounds, checked against stored rows.
 */
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";

export const INTERVIEW_CHAT_TURNS_PER_MINUTE = 6;
export const INTERVIEW_CHAT_WINDOW_MS = 60_000;
export const INTERVIEW_CHAT_MAX_TURNS_PER_RESPONSE = 60;
export const INTERVIEW_CHAT_MAX_MESSAGE_CHARS = 4_000;
/** A7: the whole stored transcript of one response, every role. */
export const INTERVIEW_CHAT_MAX_TRANSCRIPT_CHARS = 60_000;

export type ChatLimitRefusal =
  | { code: "turn_rate_exceeded"; retryAfterSec: number }
  | { code: "turn_budget_spent" };

const SCOPE = "interview_chat";

/** Whether one more turn from this invitation is inside the per-minute window. Does not record. */
export function checkTurnRate(invitationId: string): ChatLimitRefusal | null {
  const window = checkRollingWindow(SCOPE, invitationId, INTERVIEW_CHAT_TURNS_PER_MINUTE, INTERVIEW_CHAT_WINDOW_MS);
  return window.allowed ? null : { code: "turn_rate_exceeded", retryAfterSec: window.retryAfterSec };
}

/** Record one admitted turn (the decision/record split keeps a refused request out of the window). */
export function recordTurn(invitationId: string): void {
  recordHit(SCOPE, invitationId);
}

/** How many respondent turns the response may still take: max(0, 60 - n). */
export function turnBudgetLeft(respondentTurns: number): number {
  return Math.max(0, INTERVIEW_CHAT_MAX_TURNS_PER_RESPONSE - respondentTurns);
}

/** `text.length > 4000` — the stored string's characters, not its UTF-8 bytes. */
export function messageTooLong(text: string): boolean {
  return text.length > INTERVIEW_CHAT_MAX_MESSAGE_CHARS;
}
