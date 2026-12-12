"use client";

/**
 * IntentLandingMessage — EBATT-222 Sprint 2 (FR-wiz-1/2, §2.3).
 *
 * The synthetic assistant opener shown on a fresh `?intent=` deep-link landing
 * (e.g. `?intent=pick-battery`). It is a
 * purely presentational, client-only bubble: it is NOT injected into the
 * `useChat` message array, so it cannot race the EBATT-221 rehydrate effect on
 * the empty chat (plan R-2 / F1). The system addendum + auto-invoke-tool hint
 * ride on the chat transport body instead (see useBatteryAssistantState).
 *
 * Renders natively in both UI surfaces by delegating the bubble chrome to the
 * shared <ChatMessage> flag-router (Legacy blue bubble / Cosmic rim-token
 * Plate), then appends a "start typing to continue" affordance.
 */
import type { UIMessage } from "ai";
import type { UiFlag } from "@/lib/flags/ui-flag";
import type { StarterPrompt } from "@/lib/ai/intents";
import ChatMessage from "./ChatMessage";

interface IntentLandingMessageProps {
  /** Resolved starter prompt; `assistant_opener` is the visible first turn. */
  opener: StarterPrompt;
  /** Invoked by the "start typing" affordance (e.g. focus the composer). */
  onFollowup: () => void;
  /** Which chat surface to match (Legacy default / Cosmic). */
  ui?: UiFlag;
}

export default function IntentLandingMessage({
  opener,
  onFollowup,
  ui = "legacy",
}: IntentLandingMessageProps): React.ReactElement {
  // Build a UIMessage-shaped synthetic assistant turn so the bubble matches the
  // surrounding chat chrome exactly (no bespoke styling to drift from it).
  const message = {
    id: "intent-opener",
    role: "assistant",
    parts: [{ type: "text", text: opener.assistant_opener }],
  } as unknown as UIMessage;

  return (
    <div data-testid="intent-landing-message" className="flex flex-col">
      <ChatMessage message={message} ui={ui} />
      <button
        type="button"
        onClick={onFollowup}
        className="mt-1 self-start text-xs text-slate-400 underline transition-colors hover:text-slate-200"
      >
        Start typing or click to continue
      </button>
    </div>
  );
}
