/**
 * Streaming performance metrics for AI chat.
 * Used by both server-side (chunk emission timing) and client-side (render timing).
 *
 * EBATT-477 Sprint 4: this module previously classified chunks by AI SDK **v4**
 * data-stream line prefixes (`0:`, `9:`, `a:`). This project is on `ai@6`, whose
 * UI-message stream is SSE (`data: {"type":…}`), so every chunk classified as
 * `"other"` and `toolCallCount` was permanently 0. `ttftMs` was the offset of the
 * first chunk — the SSE envelope — so it was permanently ~0 as well.
 */

/** Metric kind for one SSE frame of the `ai@6` UI-message stream. */
export type ChunkKind = "text" | "reasoning" | "tool-call" | "tool-result" | "other";

export interface ChunkMetric {
  /** Milliseconds since stream start */
  offsetMs: number;
  /** Length in characters of this SSE frame's `data:` payload */
  chars: number;
  /** Event type from the stream */
  type: ChunkKind;
}

export interface StreamMetricsSummary {
  /**
   * Offset of the first TEXT frame — the honest time-to-first-token.
   * `null` when the stream produced no text at all (tool-only or errored turn).
   * Was `chunks[0].offsetMs`, which is the SSE envelope and therefore ~0
   * regardless of model latency (EBATT-477 amendment §A-2).
   */
  ttftMs: number | null;
  /** Total chunks emitted */
  totalChunks: number;
  /** Total characters streamed */
  totalChars: number;
  /**
   * Full stream wall-clock span: last frame offset − FIRST frame offset.
   * Deliberately NOT `last − ttftMs` — that would subtract thinking time and
   * hide the very regression this metric exists to catch.
   */
  durationMs: number;
  /** Average inter-chunk interval in ms */
  avgIntervalMs: number;
  /** Max gap between chunks (identifies tool pauses) */
  maxGapMs: number;
  /** Number of tool calls during stream */
  toolCallCount: number;
  /** Total time spent in tool execution (ms) */
  toolTimeMs: number;
}

/**
 * Map an `ai@6` UI-message-stream part type to a metric kind.
 *
 * The wire discriminants come from the `UIMessageChunk` union in
 * `ai/dist/index.d.ts`. Note that `tool-call` / `tool-result` are `streamText`'s
 * *internal* part names and never appear on the UI stream; the UI-stream
 * equivalents are `tool-input-available` / `tool-output-available`.
 */
export function classifyPartType(partType: string): ChunkKind {
  if (partType === "text-delta") return "text";
  if (partType === "reasoning-delta") return "reasoning";
  if (partType === "tool-input-available") return "tool-call";
  if (partType === "tool-output-available" || partType === "tool-output-error") {
    return "tool-result";
  }
  return "other";
}

/** One decoded `data:` frame of the SSE wire format. */
export interface ParsedFrame {
  type: ChunkKind;
  /** Length in characters of the frame's payload (the text after `data: `) */
  chars: number;
}

const DONE_SENTINEL = "[DONE]";

/**
 * Decompose one network chunk of the `ai@6` SSE wire format into its frames.
 *
 * Wire format (`JsonToSseTransformStream` in `ai/dist/index.mjs`):
 *   `data: {"type":"…",…}\n\n`, one part per data line, terminated by
 *   `data: [DONE]`.
 *
 * TOTAL BY CONTRACT: never throws, for any input, including a JSON frame split
 * across a chunk boundary by the `TextDecoder`. An unparseable or non-`data:`
 * chunk yields a single `"other"` frame so the chunk is still counted. This
 * matters because the caller runs inside `TransformStream.transform` on the
 * Workers edge — a throw there breaks the live response stream.
 *
 * KNOWN LIMITATION (do not claim otherwise): a frame split across two network
 * chunks is counted as two `"other"` frames, not one typed frame. In practice
 * the SDK enqueues one part per chunk, so this is rare; it can only under-count,
 * never over-count.
 */
export function parseSseChunk(chunk: string): ParsedFrame[] {
  const frames: ParsedFrame[] = [];

  for (const rawLine of chunk.split("\n")) {
    const line = rawLine.trimEnd();
    if (!line.startsWith("data:")) continue;

    const payload = line.slice("data:".length).trim();
    if (payload === DONE_SENTINEL || payload.length === 0) continue;

    let partType: string | null = null;
    try {
      const parsed: unknown = JSON.parse(payload);
      if (
        typeof parsed === "object" &&
        parsed !== null &&
        typeof (parsed as { type?: unknown }).type === "string"
      ) {
        partType = (parsed as { type: string }).type;
      }
    } catch {
      // Truncated or non-JSON payload: counted as an "other" frame below.
      partType = null;
    }

    frames.push({
      type: partType === null ? "other" : classifyPartType(partType),
      chars: payload.length,
    });
  }

  if (frames.length === 0) {
    return [{ type: "other", chars: chunk.length }];
  }
  return frames;
}

/**
 * Compute summary metrics from a list of chunk metrics.
 */
export function computeSummary(chunks: ChunkMetric[]): StreamMetricsSummary | null {
  if (chunks.length === 0) return null;

  const firstText = chunks.find((c) => c.type === "text");
  const ttftMs = firstText ? firstText.offsetMs : null;
  const durationMs = chunks[chunks.length - 1].offsetMs - chunks[0].offsetMs;
  const totalChars = chunks.reduce((sum, c) => sum + c.chars, 0);

  let maxGapMs = 0;
  for (let i = 1; i < chunks.length; i++) {
    const gap = chunks[i].offsetMs - chunks[i - 1].offsetMs;
    if (gap > maxGapMs) maxGapMs = gap;
  }

  // Tool accounting runs over ALL chunks including index 0: the previous
  // implementation started at i = 1, so a tool call in the first chunk was
  // invisible. Every tool-call frame is counted (parallel tool calls are real);
  // the `inTool` window is used only to attribute elapsed tool time.
  let toolCallCount = 0;
  let toolTimeMs = 0;
  let inTool = false;
  let toolStartMs = 0;

  for (const chunk of chunks) {
    if (chunk.type === "tool-call") {
      toolCallCount++;
      if (!inTool) {
        inTool = true;
        toolStartMs = chunk.offsetMs;
      }
    }
    if (chunk.type === "tool-result" && inTool) {
      toolTimeMs += chunk.offsetMs - toolStartMs;
      inTool = false;
    }
  }

  const intervals = chunks.slice(1).map((c, i) => c.offsetMs - chunks[i].offsetMs);
  const avgIntervalMs = intervals.length > 0
    ? intervals.reduce((a, b) => a + b, 0) / intervals.length
    : 0;

  return {
    ttftMs,
    totalChunks: chunks.length,
    totalChars,
    durationMs,
    avgIntervalMs: Math.round(avgIntervalMs * 10) / 10,
    maxGapMs,
    toolCallCount,
    toolTimeMs,
  };
}
