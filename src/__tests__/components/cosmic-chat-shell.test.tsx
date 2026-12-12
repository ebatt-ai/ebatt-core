// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (_k: string): string | null => null }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

const mockChatActionValue = {
  sendMessage: vi.fn(),
  requestSignupGate: vi.fn(),
  isAuthenticated: false,
};

// EBATT-972: mutable so the prepend-scroll guard test can replace the message
// list between renders without a hoisting error.
const { shellState } = vi.hoisted(() => ({
  shellState: { messages: [] as unknown[] },
}));

vi.mock("@/hooks/useBatteryAssistantState", () => ({
  useBatteryAssistantState: () => ({
    messages: shellState.messages,
    sendMessage: vi.fn(),
    status: "ready",
    error: null,
    stop: vi.fn(),
    setMessages: vi.fn(),
    authState: "anon",
    project: null,
    chatActionValue: mockChatActionValue,
    handleClearAndRetry: vi.fn(),
    resume: {
      thread: null,
      checkpoint: null,
      lastMessageAt: null,
      shownTurns: 0,
      conversationTurns: 0,
      hasOlder: false,
      isLoadingOlder: false,
      olderError: null,
      loadOlder: vi.fn(async () => false),
      onContinue: vi.fn(),
      startFresh: vi.fn(),
    },
  }),
}));

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({
    fault: vi.fn(),
    ok: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("@/hooks/useFileUpload", () => ({
  useFileUpload: () => ({
    fileInputRef: { current: null },
    uploading: false,
    uploadError: null,
    acceptString: "",
    openFilePicker: vi.fn(),
    handleFileChange: vi.fn(),
    clearError: vi.fn(),
  }),
}));

vi.mock("@/components/ai/ChatMessage", () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock("@/components/ai/ToolLifecycleIndicator", () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock("@/components/ai/ToolResultCard", () => ({
  TOOL_DISPLAY_NAMES: {} as Record<string, string>,
}));

vi.mock("@/components/ai/ChatActionContext", () => ({
  ChatActionProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", { "data-testid": "chat-action-provider" }, children),
}));

vi.mock("@/components/ai/ProjectChip", () => ({
  __esModule: true,
  default: () => React.createElement("div", { "data-testid": "project-chip-stub" }),
}));

vi.mock("@/components/auth/SignupGateModal", () => ({
  __esModule: true,
  default: () => null,
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(_opts: unknown) {}
  },
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

import CosmicBatteryAssistant from "@/components/ai/CosmicBatteryAssistant";

describe("CosmicBatteryAssistant — shell a11y + contracts (FR-chat-3/4/5)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shellState.messages = [];
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("T1: composer textarea has aria-label='Message Battery Assistant' (NFR-a11y-2)", () => {
    render(<CosmicBatteryAssistant />);
    const textarea = screen.getByRole("textbox", { name: /Message Battery Assistant/i });
    expect(textarea).toBeInTheDocument();
  });

  it("T2: send button has aria-label='Send message' (NFR-a11y-2)", () => {
    render(<CosmicBatteryAssistant />);
    expect(screen.getByRole("button", { name: /Send message/i })).toBeInTheDocument();
  });

  it("T3: suggested-prompt chips render as <button> elements (FR-chat-4)", () => {
    render(<CosmicBatteryAssistant />);
    // At least one of the 5 suggested prompts should appear as a button
    const buttons = screen.getAllByRole("button");
    const promptButtons = buttons.filter((b) =>
      b.textContent?.includes("VRLA") ||
      b.textContent?.includes("LiFePO4") ||
      b.textContent?.includes("EverExceed") ||
      b.textContent?.includes("200Ah") ||
      b.textContent?.includes("Resume my project"),
    );
    expect(promptButtons.length).toBeGreaterThanOrEqual(5);
  });

  it("T4: ChatActionProvider wraps the messages area (FR-chat-2)", () => {
    render(<CosmicBatteryAssistant />);
    expect(screen.getByTestId("chat-action-provider")).toBeInTheDocument();
  });

  it("T5: project chip renders in the sub-bar (FR-chat-3)", () => {
    render(<CosmicBatteryAssistant />);
    expect(screen.getByTestId("project-chip-stub")).toBeInTheDocument();
  });

  it("T6 (EBATT-972): a prepended older page does not scroll the list to the bottom", () => {
    const scrollSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollSpy;

    shellState.messages = [{ id: "m-26", role: "assistant", parts: [] }];
    const { rerender } = render(<CosmicBatteryAssistant />);
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    scrollSpy.mockClear();
    shellState.messages = [
      { id: "m-25", role: "user", parts: [] },
      { id: "m-26", role: "assistant", parts: [] },
    ];
    rerender(<CosmicBatteryAssistant />);
    expect(scrollSpy).not.toHaveBeenCalled();

    shellState.messages = [
      { id: "m-25", role: "user", parts: [] },
      { id: "m-26", role: "assistant", parts: [] },
      { id: "m-27", role: "assistant", parts: [] },
    ];
    rerender(<CosmicBatteryAssistant />);
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });
});
