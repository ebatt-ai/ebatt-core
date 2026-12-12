"use client";

/**
 * Flag-router for ChatMessage — EBATT-COSMIC-005 Sprint 1c (Fallback B).
 *
 * FR-bubble-1 originally specified a chrome-only update with no flag-router.
 * However, the cosmic token aliases are defined globally (not per data-ui
 * selector), so ui=legacy would show the new cosmic chrome rather than the
 * pre-merge blue bubble. Fallback B converts to a flag-router to preserve
 * the legacy visual regression delta = 0 requirement.
 *
 * - ui=legacy (default): LegacyChatMessage (verbatim pre-merge chrome)
 * - ui=cosmic:           CosmicChatMessage (rim-token chrome + Plate + Kicker)
 */
import type { UIMessage } from "ai";
import type { UiFlag } from "@/lib/flags/ui-flag";
import LegacyChatMessage from "./LegacyChatMessage";
import CosmicChatMessage from "./CosmicChatMessage";

interface ChatMessageProps {
  message: UIMessage;
  isStreaming?: boolean;
  ui?: UiFlag;
}

export default function ChatMessage({ message, isStreaming = false, ui = "legacy" }: ChatMessageProps): React.ReactElement {
  return ui === "cosmic"
    ? <CosmicChatMessage message={message} isStreaming={isStreaming} />
    : <LegacyChatMessage message={message} isStreaming={isStreaming} />;
}
