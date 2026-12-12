// @vitest-environment jsdom
/**
 * EBATT-789 (PRD A3) — both Assistant variants, rendered over the real useBatteryAssistantState,
 * mark a rehydrated thread that ends on an unanswered user turn and offer Retry.
 *
 * Mocks follow battery-assistant-resume-prompt.test.tsx; useChat and useActiveThread are
 * controllable (pattern: intent-landing.test.tsx) so each case sets the stored thread, the live
 * message list and the chat status.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";
import type { UIMessage } from "@ai-sdk/react";
import { UNANSWERED_TURN_TEXT } from "@/lib/ai/unanswered-turn";

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (_key: string): string | null => null }),
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    prefetch: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    status: "idle",
    error: null,
    activate: vi.fn(),
    deactivate: vi.fn(),
    patchContext: vi.fn(async () => {}),
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: vi.fn(async () => []),
  }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => ({ state: "ready" }),
}));

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({ fault: vi.fn(), ok: vi.fn(), warn: vi.fn(), info: vi.fn(), dismiss: vi.fn() }),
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

vi.mock("@/hooks/useChatDraft", () => ({
  setDraft: vi.fn(),
  restoreDraft: vi.fn(() => null),
  clearDraft: vi.fn(),
}));

// --- controllable useChat surface ---
const { chatState, mockRegenerate } = vi.hoisted(() => ({
  chatState: { messages: [] as unknown[], status: "ready" },
  mockRegenerate: vi.fn(async () => {}),
}));
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: chatState.messages,
    sendMessage: vi.fn(async () => {}),
    status: chatState.status,
    error: null,
    stop: vi.fn(),
    setMessages: vi.fn(),
    regenerate: mockRegenerate,
  }),
}));

// --- controllable active thread (the rehydrated rows) ---
const { threadState } = vi.hoisted(() => ({ threadState: { messages: [] as unknown[] } }));
vi.mock("@/hooks/useActiveThread", () => ({
  useActiveThread: () => ({
    thread: null,
    messages: threadState.messages,
    checkpoint: null,
    isLoading: false,
    archive: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(_opts: unknown) {}
  },
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

vi.mock("@/components/ai/ChatMessage", () => ({ __esModule: true, default: () => null }));
vi.mock("@/components/ai/ToolLifecycleIndicator", () => ({ __esModule: true, default: () => null }));
vi.mock("@/components/ai/ToolResultCard", () => ({ TOOL_DISPLAY_NAMES: {} as Record<string, string> }));
vi.mock("@/components/ai/ChatActionContext", () => ({
  ChatActionProvider: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
}));

import CosmicBatteryAssistant from "@/components/ai/CosmicBatteryAssistant";
import LegacyBatteryAssistant from "@/components/ai/LegacyBatteryAssistant";

function textMessage(id: string, role: "user" | "assistant", text: string): UIMessage {
  return { id, role, parts: [{ type: "text", text }] };
}

const STORED_QUESTION = textMessage("u1", "user", "Size a 48 V bank");
const STORED_REPLY = textMessage("a1", "assistant", "Here is a 48 V sizing.");

const VARIANTS: Array<[string, () => React.ReactElement]> = [
  ["Cosmic", () => <CosmicBatteryAssistant />],
  ["Legacy", () => <LegacyBatteryAssistant />],
];

beforeEach(() => {
  vi.clearAllMocks();
  chatState.messages = [];
  chatState.status = "ready";
  threadState.messages = [];
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: false } as Response);
  if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => cleanup());

describe.each(VARIANTS)("%s Battery Assistant — unanswered turn marker (EBATT-789)", (_name, renderVariant) => {
  it("should show the marker with Retry when the rehydrated thread ends on the user's turn", () => {
    threadState.messages = [STORED_QUESTION];
    chatState.messages = [STORED_QUESTION];
    render(renderVariant());

    expect(screen.getByTestId("unanswered-turn")).toHaveTextContent(UNANSWERED_TURN_TEXT);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(mockRegenerate).toHaveBeenCalledTimes(1);
  });

  it("should not show the marker when a reply follows the stored question", () => {
    threadState.messages = [STORED_QUESTION, STORED_REPLY];
    chatState.messages = [STORED_QUESTION, STORED_REPLY];
    render(renderVariant());

    expect(screen.queryByTestId("unanswered-turn")).toBeNull();
  });

  it("should not show the marker for a live user turn that was never stored (Stop before the first word)", () => {
    chatState.messages = [textMessage("live-1", "user", "Size a 48 V bank")];
    render(renderVariant());

    expect(screen.queryByTestId("unanswered-turn")).toBeNull();
  });

  it("should hide the marker once Retry moves the status off ready, and after an error", () => {
    threadState.messages = [STORED_QUESTION];
    chatState.messages = [STORED_QUESTION];
    mockRegenerate.mockImplementationOnce(async () => {
      chatState.status = "submitted";
    });
    const { rerender } = render(renderVariant());

    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    rerender(renderVariant());
    expect(screen.queryByTestId("unanswered-turn")).toBeNull();

    chatState.status = "error";
    rerender(renderVariant());
    expect(screen.queryByTestId("unanswered-turn")).toBeNull();
  });
});
