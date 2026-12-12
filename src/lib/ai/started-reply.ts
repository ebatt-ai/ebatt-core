/**
 * EBATT-792 (owner ruling OD-2, 2026-11-24): a free-tier reply the chat route starts counts once
 * toward the 250-turn limit whether or not it finishes. One pending unit is added to
 * ai_threads.pending_turns before the stream and settled when the reply ends: given back when the
 * assistant turn is stored or the stream ends in a provider/server error, kept when the user
 * cancels (OD-1: no background completion). Isolated from `total_turns`, which numbers stored rows.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { scheduleBackground } from "@/lib/schedule-background";

/** The one in-memory token a route holds for the reply it started. */
export interface StartedReply {
  db: D1Database;
  threadId: string;
  requestId: string;
  /** True only when the increment reached D1; a failed increment is never decremented. */
  begun: boolean;
  /** Set synchronously on the first settle, so onError and onFinish cannot double-release. */
  settled: boolean;
}

/** The event name both best-effort failure paths log. */
const COUNT_ERROR_EVENT = "chat_started_reply_count_error";

/** One pending unit for a started reply. Exported so the clamp is proved on real SQLite. */
export const BEGIN_PENDING_SQL =
  "UPDATE ai_threads SET pending_turns = pending_turns + 1 WHERE id = ?";
/** Gives one unit back; the CASE keeps an interleaved decrement from going below zero. */
export const RELEASE_PENDING_SQL =
  "UPDATE ai_threads SET pending_turns = CASE WHEN pending_turns > 0 "
    + "THEN pending_turns - 1 ELSE 0 END WHERE id = ?";

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Adds one pending unit. Best-effort, like persistence: a failed increment logs and never breaks
 * the chat (a route whose DB mock has no `prepare` chain still streams).
 */
export async function beginStartedReply(
  db: D1Database, threadId: string, requestId: string,
): Promise<StartedReply> {
  const state: StartedReply = { db, threadId, requestId, begun: false, settled: false };
  try {
    await db.prepare(BEGIN_PENDING_SQL).bind(threadId).run();
    state.begun = true;
  } catch (err) {
    console.error(JSON.stringify({
      event: COUNT_ERROR_EVENT, phase: "begin", requestId, threadId, error: errorMessage(err),
    }));
  }
  return state;
}

/**
 * Gives the pending unit back once. The clamp keeps an interleaved decrement from going below
 * zero. Best-effort: a failed release logs; the reply stays counted rather than under-counted.
 */
export async function releaseStartedReply(state: StartedReply | null): Promise<void> {
  if (!state?.begun || state.settled) return;
  state.settled = true;
  try {
    await state.db.prepare(RELEASE_PENDING_SQL).bind(state.threadId).run();
  } catch (err) {
    console.error(JSON.stringify({
      event: COUNT_ERROR_EVENT, phase: "release", requestId: state.requestId,
      threadId: state.threadId, error: errorMessage(err),
    }));
  }
}

/** An abort/cancel is the user's choice and stays counted; every other error is released. */
function isAbortLike(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { name?: unknown; code?: unknown; cause?: unknown; lastError?: unknown };
  if (e.name === "AbortError" || e.code === "ABORT_ERR") return true;
  for (const nested of [e.cause, e.lastError]) {
    if (!nested || typeof nested !== "object") continue;
    const n = nested as { name?: unknown; code?: unknown };
    if (n.name === "AbortError" || n.code === "ABORT_ERR") return true;
  }
  return false;
}

/** True when a stream error should give the pending unit back (anything but an abort/cancel). */
export function shouldReleaseOnError(error: unknown): boolean {
  return !isAbortLike(error);
}

/**
 * streamText's stream-level onError (amendment 1): a provider/server error that ends the reply gives
 * the pending unit back; an abort-like error keeps it; a tool error that the reply survives and a
 * client cancel never reach this callback. Scheduled because Workers drop un-awaited work after the response.
 */
export function releaseOnStreamError(
  state: StartedReply | null,
): (event: { error: unknown }) => void {
  return ({ error }: { error: unknown }): void => {
    if (shouldReleaseOnError(error)) {
      scheduleBackground(releaseStartedReply(state), "chat_started_reply_release_failed");
    }
  };
}
