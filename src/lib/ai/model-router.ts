/**
 * Turn classifier for the ebatt-ai Assistant chat.
 *
 * OD-57.3 (2026-12-10): every chat turn runs on the chat lane, so this module no
 * longer picks between models — every branch returns `DEFAULT_MODEL`. The
 * classifier survives for the `ai_model_routed` log line (reason + signals) and
 * for future tuning; it must stay a pure function with no side effects, no env
 * access and no clock reads.
 *
 * Design tenets:
 *
 *   1. One model. `model` is always `DEFAULT_MODEL`; the reason only labels the
 *      branch taken so operators can see the mix of turns.
 *
 *   2. Thresholds kept. <=120 chars on the last user message is the upper bound
 *      for "trivial" in practice, and more than 2 user turns means a longer
 *      conversation. Both labels remain observable.
 *
 *   3. Tool history is dispositive. If any prior message in this conversation
 *      came from a tool result, the turn is labelled `chat_tool_history`.
 */

import type { ModelMessage } from "ai";

import { DEFAULT_MODEL } from "./provider";

/** Upper bound on last-user-message char length for the "trivial" route. */
const TRIVIAL_CHAR_LIMIT = 120;

/** Conversations longer than this many user turns are assumed substantive. */
const TRIVIAL_USER_TURN_LIMIT = 2;

export interface ModelRoutingDecision {
  /** The Anthropic model ID to use for this turn. */
  model: string;
  /** Human-readable label of the heuristic branch taken. Goes into logs. */
  reason:
    | "chat_no_messages"
    | "chat_tool_history"
    | "chat_long_message"
    | "chat_multi_turn"
    | "chat_short";
  /** Numeric signals — useful in logs for future threshold tuning. */
  signals: {
    lastUserChars: number;
    userTurnCount: number;
    hasToolHistory: boolean;
  };
}

/**
 * Decide which model to use for the next turn.
 *
 * @param messages Pruned + sanitized ModelMessage[] about to be sent to
 *   the provider. Same array shape as Vercel AI SDK's streamText expects.
 */
export function selectModel(messages: ModelMessage[]): ModelRoutingDecision {
  // Defensive default — the empty messages array should never reach here, but
  // if it does, label it so the route still logs a decision.
  if (!messages.length) {
    return {
      model: DEFAULT_MODEL,
      reason: "chat_no_messages",
      signals: { lastUserChars: 0, userTurnCount: 0, hasToolHistory: false },
    };
  }

  // Tool-history detection. The Vercel AI SDK represents tool results either
  // as messages with role "tool" or as assistant messages carrying tool-call
  // content parts. Either presence means the conversation has crossed into
  // substantive territory.
  const hasToolHistory = messages.some((m) => {
    if (m.role === "tool") return true;
    if (m.role === "assistant" && Array.isArray(m.content)) {
      return m.content.some(
        (part) =>
          typeof part === "object" &&
          part !== null &&
          "type" in part &&
          (part.type === "tool-call" || part.type === "tool-result"),
      );
    }
    return false;
  });

  const userTurns = messages.filter((m) => m.role === "user");
  const userTurnCount = userTurns.length;
  const lastUser = userTurns[userTurns.length - 1];
  const lastUserChars = extractTextChars(lastUser);

  const signals = { lastUserChars, userTurnCount, hasToolHistory };

  if (hasToolHistory) {
    return { model: DEFAULT_MODEL, reason: "chat_tool_history", signals };
  }

  if (lastUserChars > TRIVIAL_CHAR_LIMIT) {
    return { model: DEFAULT_MODEL, reason: "chat_long_message", signals };
  }

  if (userTurnCount > TRIVIAL_USER_TURN_LIMIT) {
    return { model: DEFAULT_MODEL, reason: "chat_multi_turn", signals };
  }

  return { model: DEFAULT_MODEL, reason: "chat_short", signals };
}

/**
 * Pull the text-equivalent character count out of a user message. The user
 * message content can be a plain string (legacy CoreMessage shape) or an
 * array of content parts (UIMessage / multimodal shape). Returns 0 for
 * non-text content (images, files); a non-text part is labelled
 * `chat_long_message` regardless of its text length.
 */
function extractTextChars(message: ModelMessage | undefined): number {
  if (!message) return 0;
  const content = message.content;
  if (typeof content === "string") return content.length;
  if (!Array.isArray(content)) return 0;

  let total = 0;
  for (const part of content) {
    if (typeof part === "object" && part !== null && "type" in part) {
      if (part.type === "text" && "text" in part && typeof part.text === "string") {
        total += part.text.length;
      } else {
        // Image / file / non-text part present — label the turn
        // `chat_long_message` by inflating the count past the threshold.
        return TRIVIAL_CHAR_LIMIT + 1;
      }
    }
  }
  return total;
}
