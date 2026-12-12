// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { UIMessage } from "ai";

vi.mock("@/components/ai/ToolResultCard", () => ({
  __esModule: true,
  default: () => null,
  TOOL_DISPLAY_NAMES: {} as Record<string, string>,
}));

vi.mock("@/components/ai/StreamingTextRenderer", () => ({
  __esModule: true,
  default: ({ text }: { text: string }) => React.createElement("span", null, text),
}));

vi.mock("ai", () => ({
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

function makeMessage(role: "user" | "assistant", text: string): UIMessage {
  return {
    id: "test-id",
    role,
    content: text,
    parts: [{ type: "text" as const, text }],
  } as UIMessage;
}

import CosmicChatMessage from "@/components/ai/CosmicChatMessage";
import ChatMessage from "@/components/ai/ChatMessage";

describe("CosmicChatMessage — bubble chrome (FR-bubble-2/3, FR-chat-6)", () => {
  afterEach(() => {
    cleanup();
  });

  it("T1: user bubble carries data-bubble='user' and has border-l-2 + border-rim classes", () => {
    const { container } = render(<CosmicChatMessage message={makeMessage("user", "Hello")} />);
    const bubble = container.querySelector("[data-bubble='user']");
    expect(bubble).not.toBeNull();
    expect(bubble!.className).toContain("border-l-2");
    expect(bubble!.className).toContain("border-rim");
  });

  it("T2: assistant bubble renders a Kicker with 'BATTERY ASSISTANT' text (FR-bubble-3)", () => {
    render(<CosmicChatMessage message={makeMessage("assistant", "Hello")} />);
    const kicker = screen.getByText(/BATTERY ASSISTANT/i);
    expect(kicker).toBeInTheDocument();
    expect(kicker.className).toContain("text-rim");
  });

  it("T3: streaming cursor uses bg-rim class when isStreaming=true (FR-chat-6)", () => {
    const { container } = render(
      <CosmicChatMessage message={makeMessage("assistant", "Streaming...")} isStreaming={true} />,
    );
    const cursor = container.querySelector(".bg-rim.animate-pulse");
    expect(cursor).not.toBeNull();
  });

  it("T4: ChatMessage flag-router with ui='cosmic' renders the kicker (Fallback B router)", () => {
    render(<ChatMessage message={makeMessage("assistant", "Hello")} ui="cosmic" />);
    expect(screen.getByText(/BATTERY ASSISTANT/i)).toBeInTheDocument();
  });
});
