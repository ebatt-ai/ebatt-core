"use client";

/**
 * EBATT-481 Sprint 2 — the injection channel for assistant-message feedback.
 *
 * Mirrors `ChatActionContext` structurally: a nullable context, a provider, and
 * a reader. The variant `BatteryAssistant` components own the hook and publish
 * its state here (Sprint 5); `ThumbFeedback` (Sprint 4) consumes it from deep
 * inside the message renderer without prop-drilling through every card.
 */
import { createContext, useContext } from "react";
import type { MessageFeedbackState } from "@/hooks/useMessageFeedback";

const MessageFeedbackContext = createContext<MessageFeedbackState | null>(null);

export function MessageFeedbackProvider({
  value,
  children,
}: {
  value: MessageFeedbackState;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <MessageFeedbackContext.Provider value={value}>
      {children}
    </MessageFeedbackContext.Provider>
  );
}

/**
 * Null is the supported "not wired" state (spec §4.4) — it makes
 * `ThumbFeedback` render nothing, so the message components stay mountable in
 * isolation in existing tests without new scaffolding.
 */
export function useMessageFeedbackContext(): MessageFeedbackState | null {
  return useContext(MessageFeedbackContext);
}
