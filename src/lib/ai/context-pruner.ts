/**
 * Sliding window context pruner for AI chat conversations.
 * Reduces token usage by pruning old messages and replacing
 * tool results with compact summaries.
 *
 * Generic over message type — works with Vercel AI SDK message format.
 */

/** Options for pruneMessages. */
export interface PruneOptions {
  /** Max user/assistant message pairs to keep in full (default 20). */
  maxPairs?: number;
  /** Number of recent tool-result messages to keep in full (default 3). */
  keepRecentToolResults?: number;
  /** Maximum estimated token budget (default 8000). ~4 chars/token. */
  maxEstimatedTokens?: number;
}

/** Minimal message shape required by the pruner. */
interface PrunableMessage {
  role: string;
  content: string;
  tool_call_id?: string;
  name?: string;
}

const CHARS_PER_TOKEN = 4;

const DEFAULT_MAX_PAIRS = 20;
const DEFAULT_KEEP_RECENT_TOOL_RESULTS = 3;
const DEFAULT_MAX_TOKENS = 8000;

/** Estimate token count from string length. */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/** Estimate total tokens in a message array. */
function estimateTotalTokens(messages: PrunableMessage[]): number {
  return messages.reduce((sum, m) => sum + estimateTokens(m.content), 0);
}

/** Check if a message is a tool result (role=tool or has tool_call_id). */
function isToolResult(msg: PrunableMessage): boolean {
  return msg.role === "tool" || !!msg.tool_call_id;
}

/**
 * Create a summary replacement for a tool-result message.
 * Tries to extract useful metadata from the content.
 */
function summarizeToolResult(msg: PrunableMessage): string {
  const name = msg.name ?? "unknown";
  try {
    const parsed = JSON.parse(msg.content);
    if (parsed.error) {
      return `[Tool: ${name} error: ${String(parsed.error).slice(0, 80)}]`;
    }
    if (Array.isArray(parsed.batteries)) {
      return `[Tool: ${name} returned ${parsed.batteries.length} batteries]`;
    }
    if (parsed.total !== undefined) {
      return `[Tool: ${name} returned ${parsed.total} results]`;
    }
    if (parsed.manufacturers) {
      return `[Tool: ${name} returned ${parsed.manufacturers.length} manufacturers]`;
    }
    if (parsed.amps !== undefined) {
      return `[Tool: ${name} returned ${parsed.amps}A for ${parsed.battery_model}]`;
    }
    if (parsed.requiredCapacityAh !== undefined) {
      return `[Tool: ${name} calculated ${parsed.requiredCapacityAh}Ah required]`;
    }
    return `[Tool: ${name} completed]`;
  } catch {
    const preview = msg.content.slice(0, 60);
    return `[Tool: ${name} returned: ${preview}...]`;
  }
}

/**
 * Prune conversation messages to fit within constraints.
 *
 * Algorithm (applied in order, regardless of token budget):
 * 1. System messages always preserved in full.
 * 2. Replace tool-result messages older than the last `keepRecentToolResults` with summaries.
 * 3. Trim to the last `maxPairs` user/assistant pairs.
 * 4. If still over token budget, drop oldest non-system messages.
 *
 * Generic: accepts and returns the same type as input.
 */
export function pruneMessages<T extends PrunableMessage>(
  messages: T[],
  options: PruneOptions = {},
): T[] {
  const maxPairs = options.maxPairs ?? DEFAULT_MAX_PAIRS;
  const keepRecentToolResults = options.keepRecentToolResults ?? DEFAULT_KEEP_RECENT_TOOL_RESULTS;
  const maxTokens = options.maxEstimatedTokens ?? DEFAULT_MAX_TOKENS;

  if (messages.length === 0) {
    return [];
  }

  // Separate system messages (always kept)
  const systemMessages = messages.filter((m) => m.role === "system");
  const nonSystemMessages = messages.filter((m) => m.role !== "system");

  // Step 1: Replace old tool-result messages with summaries
  const toolResultIndices: number[] = [];
  for (let i = 0; i < nonSystemMessages.length; i++) {
    if (isToolResult(nonSystemMessages[i])) {
      toolResultIndices.push(i);
    }
  }

  // Fix: slice(-0) returns full array, not empty. Handle 0 explicitly.
  const recentToolIndices = new Set(
    keepRecentToolResults > 0
      ? toolResultIndices.slice(-keepRecentToolResults)
      : [],
  );

  const prunedNonSystem = nonSystemMessages.map((msg, i) => {
    if (isToolResult(msg) && !recentToolIndices.has(i)) {
      return { ...msg, content: summarizeToolResult(msg) } as T;
    }
    return msg;
  });

  // Step 2: Keep last maxPairs user/assistant pairs
  let pairCount = 0;
  let cutoffIndex = 0;
  for (let i = prunedNonSystem.length - 1; i >= 0; i--) {
    if (prunedNonSystem[i].role === "user") {
      pairCount++;
      if (pairCount > maxPairs) {
        cutoffIndex = i + 1;
        break;
      }
    }
  }

  const trimmedNonSystem = prunedNonSystem.slice(cutoffIndex);

  // Step 3: Rebuild and check token budget
  const result = [...systemMessages, ...trimmedNonSystem];

  // Drop oldest non-system messages until under budget
  while (estimateTotalTokens(result) > maxTokens && result.length > systemMessages.length + 1) {
    const firstNonSystemIdx = result.findIndex((m) => m.role !== "system");
    if (firstNonSystemIdx === -1) break;
    result.splice(firstNonSystemIdx, 1);
  }

  return result;
}

/** Minimal shape for ModelMessage (content may be string or ContentPart[]). */
interface ModelLikeMessage {
  role: string;
  content: unknown;
}

/** Estimate tokens for content that may be string or structured array. */
function estimateContentTokens(content: unknown): number {
  const text = typeof content === "string" ? content : JSON.stringify(content);
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

/**
 * Prune ModelMessage[] from the UIMessage conversion pipeline.
 *
 * Unlike `pruneMessages` (which summarizes tool results), this only trims
 * by pair count and token budget — ModelMessage content is structured
 * (ContentPart[]) and cannot be safely stringified without breaking
 * ToolModelMessage's required Array<ToolResultPart> type.
 */
export function pruneModelMessages<T extends ModelLikeMessage>(
  messages: T[],
  options: Pick<PruneOptions, "maxPairs" | "maxEstimatedTokens"> = {},
): T[] {
  const maxPairs = options.maxPairs ?? DEFAULT_MAX_PAIRS;
  const maxTokens = options.maxEstimatedTokens ?? DEFAULT_MAX_TOKENS;

  if (messages.length === 0) return [];

  const systemMessages = messages.filter((m) => m.role === "system");
  const nonSystemMessages = messages.filter((m) => m.role !== "system");

  // Keep last maxPairs user/assistant pairs (with interleaved tool messages)
  let pairCount = 0;
  let cutoffIndex = 0;
  for (let i = nonSystemMessages.length - 1; i >= 0; i--) {
    if (nonSystemMessages[i].role === "user") {
      pairCount++;
      if (pairCount > maxPairs) {
        cutoffIndex = i + 1;
        break;
      }
    }
  }

  const result = [...systemMessages, ...nonSystemMessages.slice(cutoffIndex)];

  // Drop oldest non-system messages until under token budget
  const totalTokens = (): number =>
    result.reduce((sum, m) => sum + estimateContentTokens(m.content), 0);

  while (totalTokens() > maxTokens && result.length > systemMessages.length + 1) {
    const idx = result.findIndex((m) => m.role !== "system");
    if (idx === -1) break;
    result.splice(idx, 1);
  }

  return result;
}
