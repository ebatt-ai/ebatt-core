"use client";

/**
 * React context for injecting chat actions (sendMessage) into
 * deeply nested tool result card components.
 *
 * BatteryAssistant wraps the message area in ChatActionProvider,
 * and interactive cards like ClarifyingQuestionsCard consume it.
 */
import { createContext, useContext } from "react";

export interface ChatActionContextType {
  sendMessage: (text: string) => Promise<void>;
  /**
   * EBATT-216 Sprint 7 — opens the SignupGateModal for anonymous visitors
   * who attempt a session-gated action (Save/Upgrade) from a tool result
   * card. Optional so existing consumers that only need `sendMessage`
   * continue to type-check.
   */
  requestSignupGate?: () => void;
  /**
   * EBATT-216 post-deploy #47 — is the current visitor signed in?
   * Cards route CTAs on this (not `project?.id`) so authed-no-project
   * users see "Save to Project" (hook bootstraps default project) rather
   * than the anon "Sign up to save" CTA. Loading state → false to avoid
   * flashing the Save button before auth check completes.
   */
  isAuthenticated: boolean;
  /**
   * EBATT-972 — true when a user message exists after the message with this id.
   * Interactive cards on an earlier assistant turn render inert after a reload.
   * Optional so existing `{ sendMessage, isAuthenticated }` literals type-check.
   */
  hasLaterUserTurn?: (messageId: string) => boolean;
}

const ChatActionContext = createContext<ChatActionContextType | null>(null);

export function ChatActionProvider({
  value,
  children,
}: {
  value: ChatActionContextType;
  children: React.ReactNode;
}): React.ReactElement {
  return (
    <ChatActionContext.Provider value={value}>
      {children}
    </ChatActionContext.Provider>
  );
}

export function useChatAction(): ChatActionContextType | null {
  return useContext(ChatActionContext);
}
