// @vitest-environment jsdom
/**
 * EBATT-494 (#960) — the chat error card must show the AI SDK's real failure
 * message, not the literal "Unknown error".
 *
 * The defect has TWO independent halves, and this suite pins both:
 *   1. `ToolResultCard` read the message off `output`, which `ai@6.0.69` leaves
 *      structurally absent on an `output-error` part (`output?: never`,
 *      `errorText: string` — verified at node_modules/ai/dist/index.d.ts:1493-1503).
 *   2. Neither chat-message call site forwarded the part's `errorText` at all.
 * Fixing either half alone changes nothing observable, so T1/T2 (call sites) and
 * T3 (card) must all be red before the fix.
 *
 * NOTE on mocking: unlike the sibling precedent cosmic-chat-message-bubbles.test.tsx,
 * this suite must NOT stub `ToolResultCard` (it is the unit under test) and must NOT
 * make `isToolUIPart` return a constant `false` (the tool branch would never run).
 * Either shortcut yields a suite that is green before AND after the fix.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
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
import ToolResultCard from "@/components/ai/ToolResultCard";

const MSG =
  "NoSuchToolError: Model tried to call unavailable tool 'interpretProjectDocument'.";

/**
 * An errored tool part exactly as ai@6.0.69 shapes it: the message lives on the
 * part, and there is NO `output` key at all.
 */
function makeToolErrorMessage(errorText: string): UIMessage {
  return {
    id: "test-msg",
    role: "assistant",
    parts: [
      {
        type: "tool-interpretProjectDocument",
        toolCallId: "call_1",
        state: "output-error",
        errorText,
      },
    ],
  } as unknown as UIMessage;
}

describe("EBATT-494 — tool errorText reaches the chat error card", () => {
  afterEach(() => {
    cleanup();
  });

  it("T1: CosmicChatMessage forwards the part's errorText to the error card", () => {
    const { container } = render(
      <CosmicChatMessage message={makeToolErrorMessage(MSG)} />,
    );
    expect(container.textContent).toContain(MSG);
    expect(container.textContent).not.toContain("Unknown error");
  });

  it("T2: LegacyChatMessage forwards the part's errorText to the error card", () => {
    const { container } = render(
      <LegacyChatMessage message={makeToolErrorMessage(MSG)} />,
    );
    expect(container.textContent).toContain(MSG);
    expect(container.textContent).not.toContain("Unknown error");
  });

  it("T3: ToolResultCard renders the errorText prop inside the error card shell", () => {
    const { container } = render(
      <ToolResultCard
        toolName="interpretProjectDocument"
        state="output-error"
        args={{}}
        output={undefined}
        errorText={MSG}
      />,
    );
    const shell = container.querySelector('[data-testid="error-card-shell"]');
    expect(shell).not.toBeNull();
    expect(shell!.textContent).toContain(MSG);
    expect(shell!.textContent).not.toContain("Unknown error");
  });

  it("T4: falls back to a legacy nested output.errorText when the prop is absent", () => {
    const { container } = render(
      <ToolResultCard
        toolName="someTool"
        state="output-error"
        args={{}}
        output={{ errorText: "legacy shape" }}
      />,
    );
    const shell = container.querySelector('[data-testid="error-card-shell"]');
    expect(shell!.textContent).toContain("legacy shape");
    expect(shell!.textContent).not.toContain("Unknown error");
  });

  it("T5: still reads 'Unknown error' when there genuinely is no message", () => {
    const { container } = render(
      <ToolResultCard toolName="someTool" state="output-error" args={{}} output={undefined} />,
    );
    const shell = container.querySelector('[data-testid="error-card-shell"]');
    expect(shell!.textContent).toContain("Unknown error");
  });

  it("T6: a blank errorText is not a message — falls through to 'Unknown error'", () => {
    const { container } = render(
      <ToolResultCard
        toolName="someTool"
        state="output-error"
        args={{}}
        output={undefined}
        errorText={"   "}
      />,
    );
    const shell = container.querySelector('[data-testid="error-card-shell"]');
    expect(shell!.textContent).toContain("Unknown error");
  });
});
