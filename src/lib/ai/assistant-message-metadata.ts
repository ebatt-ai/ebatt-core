/**
 * EBATT-481 Sprint 1 — the one channel through which the persisted
 * `ai_messages.id` reaches the browser.
 *
 * TWO PRODUCERS, ONE ACCESSOR. `chat/route.ts` emits this on the live UI-message
 * stream; `useActiveThread.toUIMessages` stamps it on rehydrated rows. Every
 * consumer reads `readServerMessageId()` and nothing else — do NOT add a second
 * way to obtain the id, and never fall back to `message.id`, which is an
 * SDK-generated value on a live turn and would attach a vote to a message that
 * does not exist (spec §2.2).
 */
export interface AssistantMessageMetadata {
  /** The `ai_messages.id` PRIMARY KEY of the persisted assistant row.
   *  Absent for anonymous turns, project-less turns, and every user message. */
  serverMessageId?: string;
}

/** Total: returns null for any message without a usable id. Never throws. */
export function readServerMessageId(message: {
  role: string;
  metadata?: unknown;
}): string | null {
  if (message.role !== "assistant") return null;
  const m = message.metadata as AssistantMessageMetadata | undefined;
  return typeof m?.serverMessageId === "string" && m.serverMessageId.length > 0
    ? m.serverMessageId
    : null;
}

/**
 * A copy of `message` with `metadata.serverMessageId` removed (SPEC §4.7). Used by
 * the stop wrapper so a stopped partial reply cannot be voted on. Total; never
 * throws: the input is returned unchanged when metadata is absent, not an object,
 * or carries no id.
 */
export function withoutServerMessageId<T extends { metadata?: unknown }>(
  message: T,
): T {
  const metadata = message.metadata;
  if (typeof metadata !== "object" || metadata === null) return message;
  if (Array.isArray(metadata)) return message;
  if (!("serverMessageId" in metadata)) return message;
  const { serverMessageId: _removed, ...rest } = metadata as Record<
    string,
    unknown
  >;
  return { ...message, metadata: rest } as T;
}
