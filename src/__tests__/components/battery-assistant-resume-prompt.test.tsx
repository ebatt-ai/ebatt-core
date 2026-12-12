// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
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

type MockProject = {
  id: string;
  name: string;
  stage: number;
  primaryConversationId: string | null;
} | null;

let mockProject: MockProject = null;
const mockPatchContext = vi.fn(async (_patch: unknown) => {});
const mockListProjects = vi.fn(async () => [] as Array<unknown>);
const mockActivate = vi.fn(async (_id: string) => {});
const mockDeactivate = vi.fn(() => {});

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: mockProject,
    status: mockProject ? "ready" : "idle",
    error: null,
    activate: mockActivate,
    deactivate: mockDeactivate,
    patchContext: mockPatchContext,
    patchContextDebounced: vi.fn(),
    createProject: vi.fn(),
    archiveActive: vi.fn(),
    listProjects: mockListProjects,
  }),
}));

vi.mock("@/hooks/useAdminAuth", () => ({
  useAdminAuth: () => ({ state: "ready" }),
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

const { mockSendMessage } = vi.hoisted(() => ({
  mockSendMessage: vi.fn(async (_args: { text: string }) => {}),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage: mockSendMessage,
    status: "ready",
    error: null,
    stop: vi.fn(),
    setMessages: vi.fn(),
  }),
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(_opts: unknown) {}
  },
  isToolUIPart: () => false,
  getToolName: () => "unknown",
}));

// Neutralise child rendering costs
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

import BatteryAssistant from "@/components/ai/BatteryAssistant";

describe("BatteryAssistant — Resume my project prompt templating (BUG-FIX-148)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("substitutes the active project's name into the sent message", async () => {
    mockProject = {
      id: "proj-active-148",
      name: "EBATT-230 verification",
      stage: 4,
      primaryConversationId: "conv-x",
    };
    render(<BatteryAssistant />);

    const button = await waitFor(() =>
      screen.getByRole("button", { name: "Resume my project workflow" }),
    );
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    const arg = mockSendMessage.mock.calls[0][0] as { text: string };
    expect(arg.text).toContain("EBATT-230 verification");
    expect(arg.text).not.toContain("{{");
    expect(arg.text).not.toBe("Resume my project workflow");
  });

  it("sends the literal prompt unchanged when no project is active", async () => {
    mockProject = null;
    render(<BatteryAssistant />);

    const button = await waitFor(() =>
      screen.getByRole("button", { name: "Resume my project workflow" }),
    );
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    const arg = mockSendMessage.mock.calls[0][0] as { text: string };
    expect(arg.text).toBe("Resume my project workflow");
    expect(arg.text).not.toContain("{{");
  });
});
