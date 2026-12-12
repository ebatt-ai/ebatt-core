/**
 * EBATT-536 (#1123): the persisted shape of ONE assistant turn. chat/route.ts
 * writes it in onFinish; useActiveThread reads it back on resume.
 *
 * WHY `steps`, NOT `event.toolCalls`. At ai@6.0.69 the onFinish event is the
 * FINAL step's StepResult plus `steps` (dist/index.mjs:6367-6391). A tool turn
 * ends in a prose-only step, so its toolCalls/toolResults are [] — the reason
 * every production tool_calls_json was NULL (#1123). Each step's `content` is
 * what the StepResult getters filter (dist/index.mjs:3600-3662), in emission
 * order, and it also carries `tool-error` parts the toolResults getter drops
 * (ContentPart, dist/index.d.ts:542-564).
 *
 * ROW LAYOUT — EBATT-221 §2.5, unchanged (EBATT-479's listToolResultsForTurn
 * reads the sibling rows):
 *   assistant   content_json    plain text if no tool ran, else PersistedAssistantPart[]
 *               tool_calls_json PersistedToolCall[] across every step
 *   role:'tool' one row per PersistedToolResult, in step order, right after it
 *
 * content_json is a STORAGE shape, never fed back to the SDK as-is: the text
 * readers extract text and skip unknown parts (chat-store.ts:319-335,
 * ResumeSurface.tsx:60-82), and the resume path rebuilds UI parts from it via
 * assistantRowParts below (useActiveThread.toUIMessages).
 *
 * Client-safe: type-only imports; no D1, no SDK runtime.
 */
import type { ModelMessage, StepResult, ToolSet, UIMessage } from "ai";
import type { AiMessageRow, AiThreadRow } from "./chat-store";

export interface PersistedToolCall {
  type: "tool-call";
  toolCallId: string;
  toolName: string;
  input: unknown;
}

export type PersistedToolResult =
  | { type: "tool-result"; toolCallId: string; toolName: string; input: unknown; output: unknown }
  | { type: "tool-error"; toolCallId: string; toolName: string; input: unknown; errorText: string };

/** `step-start` is the SDK's UI part for a step boundary (dist/index.mjs:5389);
 *  keeping it makes convertToModelMessages re-split the turn per step (:8010). */
export type PersistedAssistantPart =
  | { type: "step-start" }
  | { type: "text"; text: string }
  | PersistedToolCall;

export interface PersistableTurn {
  content: string | PersistedAssistantPart[];
  toolCalls: PersistedToolCall[];
  toolResults: PersistedToolResult[];
}

/** JSON.stringify(new Error("x")) is "{}" — keep the message instead. */
function toErrorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return typeof error === "string" ? error : (JSON.stringify(error) ?? "Unknown error");
}

/** Everything one turn produced, across every step. `fallbackText` is used only
 *  when `steps` is empty — never from the real SDK; route tests stub onFinish. */
export function collectTurnParts(
  steps: ReadonlyArray<Pick<StepResult<ToolSet>, "content">>,
  fallbackText: string,
): PersistableTurn {
  const parts: PersistedAssistantPart[] = [];
  const toolCalls: PersistedToolCall[] = [];
  const toolResults: PersistedToolResult[] = [];
  let text = "";

  for (const step of steps) {
    parts.push({ type: "step-start" });
    for (const part of step.content) {
      if (part.type === "text") {
        if (part.text.length === 0) continue;
        parts.push({ type: "text", text: part.text });
        text += part.text;
      } else if (part.type === "tool-call") {
        const call: PersistedToolCall = {
          type: "tool-call", toolCallId: part.toolCallId, toolName: part.toolName, input: part.input,
        };
        parts.push(call);
        toolCalls.push(call);
      } else if (part.type === "tool-result") {
        if (part.preliminary === true) continue;
        toolResults.push({
          type: "tool-result", toolCallId: part.toolCallId, toolName: part.toolName,
          input: part.input, output: part.output,
        });
      } else if (part.type === "tool-error") {
        toolResults.push({
          type: "tool-error", toolCallId: part.toolCallId, toolName: part.toolName,
          input: part.input, errorText: toErrorText(part.error),
        });
      }
    }
  }

  // `?? ""` guards route-test stubs that omit `text` (Sprint 2); the SDK always sets it.
  if (steps.length === 0) return { content: fallbackText ?? "", toolCalls, toolResults };
  return { content: toolCalls.length > 0 ? parts : text, toolCalls, toolResults };
}

/** chat/route.ts `appendTurnWithRetry` minus its `db` (EBATT-221 F3 retry kept there). */
export type AppendTurn = (
  thread: AiThreadRow,
  message: ModelMessage,
  options: {
    role: AiMessageRow["role"];
    toolCallsJson?: string;
    toolResultsJson?: string;
    modelId?: string;
    id?: string;
  },
) => Promise<AiMessageRow>;

/**
 * Write one turn: the assistant row, then one role:'tool' row per result.
 * turn_index stays monotone by carrying each inserted row's index forward.
 * `assistantMessageId` (EBATT-481 §2.4) is for the ASSISTANT row only — tool
 * rows mint their own ids, or a multi-tool turn collides on the PRIMARY KEY.
 *
 * The `as unknown as ModelMessage` casts are deliberate: appendTurn stores
 * JSON.stringify(message.content) (chat-store.ts:116) and `step-start` is not a
 * ModelMessage part. Precedent: the existing tool-row cast in chat/route.ts:199.
 */
export async function persistAssistantTurn(
  append: AppendTurn,
  thread: AiThreadRow,
  turn: PersistableTurn,
  modelId: string,
  assistantMessageId: string | null,
): Promise<void> {
  const assistantRow = await append(
    thread,
    { role: "assistant", content: turn.content } as unknown as ModelMessage,
    {
      role: "assistant",
      toolCallsJson: turn.toolCalls.length > 0 ? JSON.stringify(turn.toolCalls) : undefined,
      modelId,
      ...(assistantMessageId ? { id: assistantMessageId } : {}),
    },
  );
  let working: AiThreadRow = { ...thread, total_turns: assistantRow.turn_index };
  for (const result of turn.toolResults) {
    const row = await append(
      working,
      { role: "tool", content: [result] } as unknown as ModelMessage,
      { role: "tool", toolResultsJson: JSON.stringify(result) },
    );
    working = { ...working, total_turns: row.turn_index };
  }
}

type UIPart = UIMessage["parts"][number];

/** Every persisted tool outcome in `rows`, keyed by toolCallId. A tool row whose
 *  assistant row fell outside the window is an orphan nobody looks up. */
export function indexToolResults(
  rows: ReadonlyArray<Pick<AiMessageRow, "role" | "tool_results_json">>,
): Map<string, PersistedToolResult> {
  const byCallId = new Map<string, PersistedToolResult>();
  for (const row of rows) {
    if (row.role !== "tool" || !row.tool_results_json) continue;
    try {
      const result = JSON.parse(row.tool_results_json) as PersistedToolResult;
      if (typeof result?.toolCallId === "string") byCallId.set(result.toolCallId, result);
    } catch {
      // A malformed blob costs one card, never the thread.
    }
  }
  return byCallId;
}

/**
 * The UI parts of one persisted assistant row, in the order the live stream
 * produced them. A legacy (string) row yields exactly the one text part
 * toUIMessages always built. A call with no persisted outcome is dropped: an
 * `input-available` part would be a permanent spinner (ToolResultCard.tsx:374-380).
 * Never returns []: the chat route rejects a message with no parts
 * (chat/route.ts:103-107), which would break the next send.
 */
export function assistantRowParts(
  contentJson: string,
  results: ReadonlyMap<string, PersistedToolResult>,
): UIPart[] {
  let content: unknown;
  try {
    content = JSON.parse(contentJson);
  } catch {
    content = contentJson;
  }
  if (!Array.isArray(content)) {
    return [{ type: "text", text: typeof content === "string" ? content : "" }];
  }

  const parts: UIPart[] = [];
  for (const part of content as PersistedAssistantPart[]) {
    if (part?.type === "step-start") {
      parts.push({ type: "step-start" });
    } else if (part?.type === "text" && typeof part.text === "string" && part.text.length > 0) {
      parts.push({ type: "text", text: part.text });
    } else if (part?.type === "tool-call") {
      const outcome = results.get(part.toolCallId);
      if (!outcome) continue;
      const base = { type: `tool-${part.toolName}`, toolCallId: part.toolCallId, input: part.input };
      parts.push(
        (outcome.type === "tool-result"
          ? { ...base, state: "output-available", output: outcome.output }
          : { ...base, state: "output-error", errorText: outcome.errorText }) as UIPart,
      );
    }
  }
  return parts.some((p) => p.type !== "step-start") ? parts : [{ type: "text", text: "" }];
}
