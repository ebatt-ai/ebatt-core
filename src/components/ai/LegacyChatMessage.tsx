"use client";

/**
 * Renders a single chat message by iterating its UIMessage parts[].
 * Text parts use StreamingTextRenderer when actively streaming (two-lane rendering),
 * or direct renderText for completed messages.
 * Tool parts are delegated to ToolResultCard.
 *
 * EBATT-COSMIC-005 Sprint 1c: verbatim move from ChatMessage.tsx (Fallback B).
 * Only the default export's function name changes.
 */
import type { UIMessage } from "ai";
import { isToolUIPart, getToolName } from "ai";
import ToolResultCard from "./ToolResultCard";
import StreamingTextRenderer from "./StreamingTextRenderer";
import { useChatAction } from "./ChatActionContext";
import ThumbFeedback from "./ThumbFeedback";
import { renderChatMarkdown } from "./chat-markdown";
import { readServerMessageId } from "@/lib/ai/assistant-message-metadata";

interface LegacyChatMessageProps {
  message: UIMessage;
  /** Whether this message is currently being streamed. */
  isStreaming?: boolean;
}

/** Render text with newline support and basic bold (**text**). */
function renderText(text: string): React.ReactNode[] {
  return renderChatMarkdown(text);
}

export default function LegacyChatMessage({ message, isStreaming = false }: LegacyChatMessageProps): React.ReactElement {
  const isUser = message.role === "user";
  const isAssistantStreaming = !isUser && isStreaming;
  // EBATT-481 §4.7 — null for user messages, so the shared bubble below needs
  // no extra !isUser guard: one gate, one reason.
  const serverMessageId = readServerMessageId(message);
  // EBATT-972: read unconditionally (hook), absent provider / predicate → false.
  const hasLaterUserTurn = useChatAction()?.hasLaterUserTurn?.(message.id) ?? false;

  return (
    <div className={`flex ${isUser ? "justify-end" : "justify-start"} mb-4`}>
      <div
        className={`max-w-[85%] rounded-lg px-4 py-3 ${
          isUser
            ? "bg-blue-600/20 border border-blue-500/30 text-blue-100"
            : "bg-slate-800 border border-slate-700 text-slate-200"
        }`}
      >
        {/* Role label */}
        <div className={`mb-1 text-xs font-medium ${isUser ? "text-blue-400" : "text-cyan-400"}`}>
          {isUser ? "You" : "Battery Assistant"}
        </div>

        {/* Render parts */}
        {message.parts.map((part, i) => {
          if (part.type === "text") {
            // Use two-lane renderer for the actively streaming assistant message
            if (isAssistantStreaming) {
              return (
                <div key={i} className="text-sm leading-relaxed">
                  <StreamingTextRenderer
                    text={part.text}
                    isStreaming={true}
                    renderFinal={(t) => renderText(t)}
                  />
                  {/* Blinking cursor during streaming */}
                  <span className="inline-block w-0.5 h-4 bg-cyan-400 animate-pulse ml-0.5 align-text-bottom" />
                </div>
              );
            }

            return (
              <div key={i} className="text-sm leading-relaxed">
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
          <ThumbFeedback serverMessageId={serverMessageId} ui="legacy" />
        )}
      </div>
    </div>
  );
}
