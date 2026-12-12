/**
 * Bidirectional sanitizer: strip orphaned tool_result blocks (no matching
 * tool-call) AND orphaned tool-call parts (no matching tool-result).
 *
 * This prevents the Anthropic API from rejecting the conversation with
 * "unexpected tool_use_id" errors after mid-stream interruptions or
 * context pruning.
 *
 * BUG-FIX-149: Also normalises tool-call parts whose `input` is undefined
 * or null to `input: {}`. AI SDK can leave tool-call.input undefined for
 * tools whose `inputSchema` is `z.object({})`; @ai-sdk/anthropic then
 * sends `input: undefined` (omitted) to Anthropic on step 2+, producing
 * `tool_use.input: Field required`.
 */
export function sanitizeToolMessages<T extends { role: string; content: unknown }>(
  messages: T[],
): T[] {
  // Pass 1: Collect all tool-call IDs from assistant messages
  const toolCallIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (isToolCallPart(part)) {
          toolCallIds.add((part as Record<string, unknown>).toolCallId as string);
        }
      }
    }
  }

  // Pass 2: Collect all tool-result IDs from tool messages
  const toolResultIds = new Set<string>();
  for (const msg of messages) {
    if (msg.role === "tool" && Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (isToolResultPart(part)) {
          toolResultIds.add((part as Record<string, unknown>).toolCallId as string);
        }
      }
    }
  }

  // Valid IDs = intersection (have both call AND result)
  const validIds = new Set<string>();
  for (const id of toolCallIds) {
    if (toolResultIds.has(id)) {
      validIds.add(id);
    }
  }

  // Pass 3: Filter messages, stripping orphaned parts in both directions
  // and normalising tool-call.input where missing.
  const result: T[] = [];
  for (const msg of messages) {
    if (msg.role === "assistant" && Array.isArray(msg.content)) {
      const filtered = (msg.content as Record<string, unknown>[])
        .filter((part) =>
          isToolCallPart(part) ? validIds.has(part.toolCallId as string) : true,
        )
        .map((part) => (isToolCallPart(part) ? normalizeToolCallInput(part) : part));
      if (filtered.length === 0) continue;
      result.push({ ...msg, content: filtered });
    } else if (msg.role === "tool" && Array.isArray(msg.content)) {
      const filtered = (msg.content as Record<string, unknown>[]).filter((part) =>
        isToolResultPart(part) ? validIds.has(part.toolCallId as string) : true,
      );
      if (filtered.length === 0) continue;
      result.push({ ...msg, content: filtered });
    } else {
      result.push(msg);
    }
  }
  return result;
}

/**
 * Ensure a tool-call part carries an `input` object. Anthropic rejects
 * tool_use blocks whose `input` is undefined/omitted.
 */
function normalizeToolCallInput(part: Record<string, unknown>): Record<string, unknown> {
  if (part.input === undefined || part.input === null) {
    return { ...part, input: {} };
  }
  return part;
}

/** Type guard for tool-call parts in assistant messages. */
function isToolCallPart(part: unknown): part is Record<string, unknown> {
  return (
    typeof part === "object" && part !== null &&
    "type" in part && (part as Record<string, unknown>).type === "tool-call" &&
    "toolCallId" in part
  );
}

/** Type guard for tool-result parts in tool messages. */
function isToolResultPart(part: unknown): part is Record<string, unknown> {
  return (
    typeof part === "object" && part !== null &&
    "toolCallId" in part
  );
}
