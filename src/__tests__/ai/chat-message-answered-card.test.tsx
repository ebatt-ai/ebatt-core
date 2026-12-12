// @vitest-environment jsdom
/**
 * EBATT-972 Sprint 4 — a reloaded value-check card is inert when a later user
 * turn exists. The predicate rides the chat-action context, so this suite proves
 * the MESSAGE components read it per message id and forward it to the card.
 *
 * Mocking follows chat-message-tool-error.test.tsx's behavioural `ai` mock:
 * `isToolUIPart` must really route `tool-*`, and `ToolResultCard` is NOT stubbed
 * (it is the routing under test); either shortcut would be green before the fix.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, screen } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { UIMessage } from "ai";

/** Behavioural stub mirroring the SDK's real discriminant, so the tool branch executes. */
vi.mock("ai", () => ({
  isToolUIPart: (p: unknown) =>
    typeof (p as { type?: unknown })?.type === "string" &&
    (p as { type: string }).type.startsWith("tool-"),
  getToolName: (p: unknown) => (p as { type: string }).type.slice("tool-".length),
}));

vi.mock("@/components/ai/StreamingTextRenderer", () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

import CosmicChatMessage from "@/components/ai/CosmicChatMessage";
import LegacyChatMessage from "@/components/ai/LegacyChatMessage";
import { ChatActionProvider } from "@/components/ai/ChatActionContext";
import { confirmationRequest } from "@/lib/ai/tools/held-input-model-facing";

afterEach(cleanup);

const VALUE_CHECK = confirmationRequest([{ key: "temperature", project: 15, proposed: 25 }]);
const MESSAGE_ID = "msg-answered-972";

/** An assistant turn whose only part is the seeded value-check tool output. */
function makeValueCheckMessage(): UIMessage {
  return {
    id: MESSAGE_ID,
    role: "assistant",
    parts: [
      {
        type: "tool-calculateIEEE485",
        toolCallId: "call-972-calc",
        state: "output-available",
        input: { temperatureC: 25 },
        output: VALUE_CHECK,
      },
    ],
  } as unknown as UIMessage;
}

const VARIANTS: Array<[string, typeof CosmicChatMessage]> = [
  ["CosmicChatMessage", CosmicChatMessage],
  ["LegacyChatMessage", LegacyChatMessage],
];

describe.each(VARIANTS)("EBATT-972 %s value-check card", (_name, ChatMessage) => {
  it("should render the card inert when the provider says a later user turn exists", () => {
    const hasLaterUserTurn = vi.fn(() => true);
    const sendMessage = vi.fn(async () => {});
    render(
      <ChatActionProvider value={{ sendMessage, isAuthenticated: true, hasLaterUserTurn }}>
        <ChatMessage message={makeValueCheckMessage()} />
      </ChatActionProvider>,
    );
    expect(screen.getByTestId("override-confirmation-card")).toHaveAttribute("data-answered", "true");
    expect(screen.getByText("Answered")).toBeInTheDocument();
    expect(screen.getByTestId("override-confirm-use")).toBeDisabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeDisabled();
    expect(hasLaterUserTurn).toHaveBeenCalledWith(MESSAGE_ID);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("should render the card active when the provider omits the predicate", () => {
    render(
      <ChatActionProvider value={{ sendMessage: vi.fn(async () => {}), isAuthenticated: true }}>
        <ChatMessage message={makeValueCheckMessage()} />
      </ChatActionProvider>,
    );
    expect(screen.getByTestId("override-confirmation-card")).toHaveAttribute("data-answered", "false");
    expect(screen.getByTestId("override-confirm-use")).toBeEnabled();
    expect(screen.getByTestId("override-confirm-keep")).toBeEnabled();
  });
});
