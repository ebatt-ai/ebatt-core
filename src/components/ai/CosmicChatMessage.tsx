"use client";

/**
 * Cosmic variant of ChatMessage — EBATT-COSMIC-005 Sprint 1c.
 *
 * FR-bubble-2: User bubble — right-aligned, bg-rim/12, border-l-2 border-rim.
 * FR-bubble-3: Assistant bubble — <Plate level={1}> + <Kicker color="rim"> label.
 * FR-chat-6:   Streaming cursor — bg-rim (was bg-cyan-400).
 */
import type { UIMessage } from "ai";
import { isToolUIPart, getToolName } from "ai";
import ToolResultCard from "./ToolResultCard";
import StreamingTextRenderer from "./StreamingTextRenderer";
import { useChatAction } from "./ChatActionContext";
import { Plate } from "@/components/ui/Plate";
import { Kicker } from "@/components/ui/Kicker";
import ThumbFeedback from "./ThumbFeedback";
import { renderChatMarkdown } from "./chat-markdown";
import { readServerMessageId } from "@/lib/ai/assistant-message-metadata";

interface CosmicChatMessageProps {
  message: UIMessage;
  isStreaming?: boolean;
}

function renderText(text: string): React.ReactNode[] {
  return renderChatMarkdown(text);
}

export default function CosmicChatMessage({ message, isStreaming = false }: CosmicChatMessageProps): React.ReactElement {
  const isUser = message.role === "user";
  const isAssistantStreaming = !isUser && isStreaming;
  // EBATT-481 §4.7 — null for user messages and for unpersisted assistant turns.
  const serverMessageId = readServerMessageId(message);
  // EBATT-972: read before the user early-return (hooks may not run conditionally);
  // absent provider / absent predicate → false, so a card stays active.
  const hasLaterUserTurn = useChatAction()?.hasLaterUserTurn?.(message.id) ?? false;

  if (isUser) {
    return (
      <div className="flex justify-end mb-4">
        {/* FR-bubble-2: accent left border, rim tint background via color-mix */}
        <div
          data-bubble="user"
          className="max-w-[85%] rounded-sm px-4 py-3 border-l-2 border-rim text-ink-bright"
          style={{ backgroundColor: "color-mix(in srgb, var(--rim) 12%, transparent)" }}
        >
          <div className="mb-1 text-xs font-medium text-rim">You</div>
          {message.parts.map((part, i) => {
            if (part.type === "text") {
              return (
                <div key={i} className="text-sm leading-relaxed">
                  {renderText(part.text)}
                </div>
              );
            }
            return null;
          })}
        </div>
      </div>
    );
  }

  // FR-bubble-3: assistant bubble — glass plate with kicker label
  return (
    <div className="flex justify-start mb-4">
      <div className="max-w-[85%]" data-bubble="assistant">
        <Plate level={1} className="px-4 py-3">
          <div className="mb-2">
            <Kicker color="rim">◇ BATTERY ASSISTANT</Kicker>
          </div>
          {message.parts.map((part, i) => {
            if (part.type === "text") {
              if (isAssistantStreaming) {
                return (
                  <div key={i} className="text-sm leading-relaxed text-ink">
                    <StreamingTextRenderer
                      text={part.text}
                      isStreaming={true}
                      renderFinal={(t) => renderText(t)}
                    />
                    {/* FR-chat-6: streaming cursor re-tokened to bg-rim */}
                    <span className="inline-block w-0.5 h-4 bg-rim animate-pulse ml-0.5 align-text-bottom" />
                  </div>
                );
              }
              return (
                <div key={i} className="text-sm leading-relaxed text-ink">
                  {renderText(part.text)}
                </div>
              );
            }

            if (isToolUIPart(part)) {
              const toolName = getToolName(part);
              const p = part as Record<string, unknown>;
              return (
                <ToolResultCard
                  key={i}
                  toolName={toolName}
                  state={String(p.state ?? "input-available")}
                  args={(p.input ?? {}) as Record<string, unknown>}
                  output={p.output}
                  errorText={typeof p.errorText === "string" ? p.errorText : undefined}
                  hasLaterUserTurn={hasLaterUserTurn}
                />
              );
            }

            return null;
          })}
          {/* FR-3: no thumbs mid-stream, none without a persisted row. */}
          {!isAssistantStreaming && serverMessageId && (
            <ThumbFeedback serverMessageId={serverMessageId} ui="cosmic" />
          )}
        </Plate>
      </div>
    </div>
  );
}
