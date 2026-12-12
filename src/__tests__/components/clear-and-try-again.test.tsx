// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup, fireEvent } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Mocks ---

vi.mock("next/navigation", () => ({
  useSearchParams: () => ({
    get: (_key: string): string | null => null,
  }),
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
  default: ({
    children,
    href,
  }: {
    children: React.ReactNode;
    href: string;
  }) => React.createElement("a", { href }, children),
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

// EBATT-481 Sprint 5: LegacyBatteryAssistant now calls useMessageFeedback,
// which calls useToast() internally. Same mock as cosmic-chat-shell.test.tsx:46.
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

const mockClearDraft = vi.fn();
vi.mock("@/hooks/useChatDraft", () => ({
  setDraft: vi.fn(),
  restoreDraft: vi.fn(() => null),
  clearDraft: () => mockClearDraft(),
}));

const mockSetMessages = vi.fn();
const mockChatError = { message: "messages.0.content.0: unexpected `tool_use_id` found in `tool_result` blocks: toolu_01XYZ" };

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage: vi.fn(),
    status: "ready",
    error: mockChatError,
    stop: vi.fn(),
    setMessages: mockSetMessages,
  }),
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(_opts: unknown) {}
  },
  isToolUIPart: () => false,
  getToolName: () => "unknown",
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
    React.createElement(React.Fragment, null, children),
}));
vi.mock("@/components/ai/ProjectChip", () => ({
  __esModule: true,
  default: () => null,
}));
vi.mock("@/components/auth/SignupGateModal", () => ({
  __esModule: true,
  default: () => null,
}));

import BatteryAssistant from "@/components/ai/BatteryAssistant";

describe("BatteryAssistant — Clear and try again button (BUG-FIX-66)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("T1: renders error banner with 'Clear and try again' button when useChat returns an error", async () => {
    render(<BatteryAssistant />);
    await waitFor(() => {
      expect(screen.getByText(/tool_use_id/)).toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: /Clear and try again/i })).toBeInTheDocument();
  });

  it("T2: clicking 'Clear and try again' calls setMessages with []", async () => {
    render(<BatteryAssistant />);
    const button = await screen.findByRole("button", { name: /Clear and try again/i });
    fireEvent.click(button);
    expect(mockSetMessages).toHaveBeenCalledWith([]);
  });

  it("T3: clicking 'Clear and try again' calls clearDraft() exactly once", async () => {
    render(<BatteryAssistant />);
    const button = await screen.findByRole("button", { name: /Clear and try again/i });
    fireEvent.click(button);
    expect(mockClearDraft).toHaveBeenCalledTimes(1);
  });

  it("T4: after clicking, the error banner is removed from the DOM even though the underlying useChat error remains truthy", async () => {
    render(<BatteryAssistant />);
    const button = await screen.findByRole("button", { name: /Clear and try again/i });
    fireEvent.click(button);
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: /Clear and try again/i })).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/tool_use_id/)).not.toBeInTheDocument();
  });
});
