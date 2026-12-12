/**
 * EBATT-789 (PRD A3): a chat turn the user sent and no reply followed. Pure, with type-only
 * imports, so the chat route, both Assistants and the §8.A probe share one definition.
 */
import type { ModelMessage } from "ai";
import type { AiMessageRow } from "@/lib/ai/chat-store";

/** The line both Assistants print under an unanswered user turn. */
export const UNANSWERED_TURN_TEXT = "No reply was saved for this message.";

/** The chat status in which no turn is in flight. */
const READY_STATUS = "ready";

/**
 * True when the conversation ends on the user's turn. Callers pass the UI list, where a tool row
 * is never a message of its own (useActiveThread.toUIMessages), so "last is user" means no reply.
 */
export function endsOnUnansweredTurn(messages: ReadonlyArray<{ role: string }>): boolean {
  return messages.length > 0 && messages[messages.length - 1].role === "user";
}

/**
 * True when the last message is a user turn that came from the stored thread (its id is in
 * `rehydratedIds`) and nothing is in flight. A live trailing user turn (Stop before the first
 * word) is not marked: the marker shows on rehydrate only.
 */
export function isUnansweredRehydratedTail(
  messages: ReadonlyArray<{ id: string; role: string }>,
  status: string,
  rehydratedIds: ReadonlyArray<string>,
): boolean {
  if (status !== READY_STATUS || !endsOnUnansweredTurn(messages)) return false;
  return rehydratedIds.includes(messages[messages.length - 1].id);
}

/**
 * True when `message` resends the stored thread's last row: that row is the user's and holds the
 * same content. Retry on an unanswered turn sends exactly this, and the route stores it once.
 */
export function repeatsStoredTail(
  rows: ReadonlyArray<Pick<AiMessageRow, "role" | "content_json">>,
  message: ModelMessage,
): boolean {
  const tail = rows[rows.length - 1];
  return message.role === "user" && tail?.role === "user"
    && tail.content_json === JSON.stringify(message.content);
}
