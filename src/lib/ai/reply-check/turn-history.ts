/**
 * EBATT-957 Sprint 2: collect the earlier turns' final tool results from the unpruned
 * conversational history kept for the reply check, so the check sources a restated
 * figure that only a previous turn's tool output carried (SPEC §4.3, EBATT-3361). The
 * current turn's results arrive on the stream, not in these messages. Pure; not
 * exported from the pure barrel.
 */
import type { ModelMessage } from "ai";
import type { ReplyCheckToolResult } from "./types";

/** The SDK stores a tool output either as a plain value or as a { type, value } union. */
function outputValue(output: unknown): unknown {
  if (typeof output !== "object" || output === null) return output;
  const o = output as { type?: unknown; value?: unknown };
  return (o.type === "json" || o.type === "text") && "value" in o ? o.value : output;
}

function partRecord(part: unknown): Record<string, unknown> | null {
  return typeof part === "object" && part !== null ? (part as Record<string, unknown>) : null;
}

/**
 * Every final tool result in the earlier turns, in history order. These are the
 * unpruned conversational messages kept for the check, not the pruned prompt the
 * provider receives. The current turn's results are not in these messages: the SDK
 * appends them to the stream instead.
 */
export function collectEarlierToolResults(messages: ReadonlyArray<ModelMessage>): ReplyCheckToolResult[] {
  const calls = new Map<string, { toolName: string; input: unknown }>();
  for (const message of messages) {
    if (message.role !== "assistant" || !Array.isArray(message.content)) continue;
    for (const raw of message.content) {
      const part = partRecord(raw);
      if (!part || part.type !== "tool-call" || typeof part.toolCallId !== "string") continue;
      calls.set(part.toolCallId, {
        toolName: typeof part.toolName === "string" ? part.toolName : "unknown",
        input: part.input ?? null,
      });
    }
  }
  const results: ReplyCheckToolResult[] = [];
  for (const message of messages) {
    if (message.role !== "tool" || !Array.isArray(message.content)) continue;
    for (const raw of message.content) {
      const part = partRecord(raw);
      if (!part || part.type !== "tool-result" || typeof part.toolCallId !== "string") continue;
      const call = calls.get(part.toolCallId);
      results.push({
        toolName: typeof part.toolName === "string" ? part.toolName : call?.toolName ?? "unknown",
        input: call?.input ?? null,
        output: outputValue(part.output),
      });
    }
  }
  return results;
}
