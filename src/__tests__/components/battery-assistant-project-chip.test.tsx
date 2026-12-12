// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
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

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage: vi.fn(),
    status: "ready",
    error: null,
    stop: vi.fn(),
    setMessages: vi.fn(),
  }),
}));

// Capture DefaultChatTransport constructor options so we can invoke
// prepareSendMessagesRequest in tests. Use vi.hoisted so the array is
// available when the hoisted vi.mock factory runs.
const { capturedTransportOptions } = vi.hoisted(() => ({
  capturedTransportOptions: [] as Array<{
    api: string;
    credentials?: RequestCredentials;
    prepareSendMessagesRequest?: (args: {
      messages: unknown[];
      id?: string;
      requestMetadata?: unknown;
      body?: unknown;
      credentials?: RequestCredentials;
      headers?: HeadersInit;
      api?: string;
      trigger?: string;
      messageId?: string;
    }) =>
      | { body: Record<string, unknown> }
      | PromiseLike<{ body: Record<string, unknown> }>;
  }>,
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(opts: {
      api: string;
      credentials?: RequestCredentials;
      prepareSendMessagesRequest?: (args: {
        messages: unknown[];
      }) =>
        | { body: Record<string, unknown> }
        | PromiseLike<{ body: Record<string, unknown> }>;
    }) {
      capturedTransportOptions.push(opts);
    }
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

describe("BatteryAssistant — project chip wiring (EBATT-208-Sprint2)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockProject = null;
    capturedTransportOptions.length = 0;
    // jsdom lacks scrollIntoView; stub on the prototype.
    if (!Element.prototype.scrollIntoView) {
      Element.prototype.scrollIntoView = vi.fn();
    }
  });

  afterEach(() => {
    cleanup();
  });

  it("renders the ProjectChip in the top bar when auth is ready", async () => {
    mockProject = null;
    render(<BatteryAssistant />);
    await waitFor(() => {
      expect(screen.getByTestId("project-chip-empty")).toBeInTheDocument();
    });
  });

  it("transport prepareSendMessagesRequest body includes projectId when a project is active", async () => {
    mockProject = {
      id: "test-proj-id",
      name: "Test Project",
      stage: 2,
      primaryConversationId: "conv-existing",
    };
    render(<BatteryAssistant />);

    await waitFor(() => {
      expect(capturedTransportOptions.length).toBeGreaterThan(0);
    });

    const opts = capturedTransportOptions[0];
    expect(opts.api).toBe("/api/v1/ai/chat");
    expect(typeof opts.prepareSendMessagesRequest).toBe("function");

    const prepared = await opts.prepareSendMessagesRequest!({ messages: [] });
    expect(prepared.body).toMatchObject({ projectId: "test-proj-id" });
    expect((prepared.body as { messages: unknown[] }).messages).toEqual([]);
  });

  it("bootstraps primaryConversationId when project lacks one", async () => {
    mockProject = {
      id: "proj-no-convo",
      name: "Needs Convo",
      stage: 1,
      primaryConversationId: null,
    };
    render(<BatteryAssistant />);

    await waitFor(() => {
      expect(mockPatchContext).toHaveBeenCalled();
    });
    const arg = mockPatchContext.mock.calls[0][0] as {
      primaryConversationId: string;
    };
    expect(arg.primaryConversationId).toMatch(/^conv-/);
  });

  it("does not bootstrap primaryConversationId when already set", async () => {
    mockProject = {
      id: "proj-existing",
      name: "Has Convo",
      stage: 1,
      primaryConversationId: "conv-existing",
    };
    render(<BatteryAssistant />);

    // Give effects a tick to run
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockPatchContext).not.toHaveBeenCalled();
  });
});
