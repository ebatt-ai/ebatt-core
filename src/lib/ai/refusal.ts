/**
 * EBATT-949 Sprint 2: one plain line for a refused chat reply.
 *
 * A refused turn finishes with `content-filter` and no text, which today renders
 * an empty assistant bubble and leaves the pending reply unit counted. This
 * transform injects `REFUSAL_LINE` before `finish-step` (upstream of the SDK's
 * event processor), so both the UI stream and `onFinish`'s `event.text` carry
 * the line. The route does not persist the refusal as an assistant turn
 * (OD-57.4 / amendment 2): the line renders, the log line is written once, and
 * the route releases the pending unit on the `content-filter` finish.
 *
 * The injection point is `finish-step`, not `finish`: the SDK builds the final
 * step's text from the parts that precede `finish-step`, and only that final step
 * reaches `onFinish`'s text. Injecting at `finish` would render the line but
 * leave `event.text` empty.
 */
import type { FinishReason, StreamTextTransform, TextStreamPart, ToolSet } from "ai";

/** The one user-visible line for a refusal that survived every fallback. */
export const REFUSAL_LINE = "The assistant declined to answer this message.";

/** The structured log event emitted once per injected refusal. */
export const REFUSAL_EVENT = "ai_chat_refusal";

export interface RefusalTransformOptions {
  requestId: string;
  threadId: string | null;
  modelId: string;
  /** Injected by unit tests; defaults to console.log(JSON.stringify(line)). */
  log?: (line: Record<string, unknown>) => void;
}

/**
 * The refusal details the Anthropic provider documents on the finish part
 * (`providerMetadata.anthropic.stopDetails`). The AI SDK types provider
 * metadata as arbitrary JSON, so the transform narrows it here, once.
 */
interface AnthropicStopMetadata {
  stopDetails?: {
    type?: string;
    category?: string;
  };
}

/** True only for a provider refusal that produced no text. */
export function isUnansweredRefusal(
  finishReason: FinishReason,
  textEmitted: boolean,
): boolean {
  return finishReason === "content-filter" && !textEmitted;
}

/**
 * Injects {@link REFUSAL_LINE} as one text part when a step finishes refused
 * without text, logs one {@link REFUSAL_EVENT} line, then passes the original
 * part through unchanged.
 */
export function createRefusalTransform<TOOLS extends ToolSet>(
  options: RefusalTransformOptions,
): StreamTextTransform<TOOLS> {
  return () => {
    let textEmitted = false;
    let injected = 0;
    const log =
      options.log ??
      ((line: Record<string, unknown>) => {
        console.log(JSON.stringify(line));
      });
    return new TransformStream<TextStreamPart<TOOLS>, TextStreamPart<TOOLS>>({
      transform(part, controller) {
        if (part.type === "text-delta" && part.text.length > 0) textEmitted = true;
        if (part.type === "finish-step" && isUnansweredRefusal(part.finishReason, textEmitted)) {
          const id = `refusal-${++injected}`;
          controller.enqueue({ type: "text-start", id } as TextStreamPart<TOOLS>);
          controller.enqueue({ type: "text-delta", id, text: REFUSAL_LINE } as TextStreamPart<TOOLS>);
          controller.enqueue({ type: "text-end", id } as TextStreamPart<TOOLS>);
          textEmitted = true;
          const anthropic = part.providerMetadata?.anthropic as unknown as
            | AnthropicStopMetadata
            | undefined;
          log({
            event: REFUSAL_EVENT,
            requestId: options.requestId,
            threadId: options.threadId,
            modelId: options.modelId,
            category: anthropic?.stopDetails?.category ?? null,
            rawFinishReason: part.rawFinishReason ?? null,
          });
        }
        controller.enqueue(part);
      },
    });
  };
}
