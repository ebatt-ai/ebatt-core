// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, waitFor, cleanup } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// --- Shared mocks ---

type MockProject = {
  id: string;
  name: string;
  stage: number;
  primaryConversationId: string | null;
} | null;

let mockProject: MockProject = null;
const mockPatchContext = vi.fn(async (_patch: unknown) => {});
const mockListProjects = vi.fn(async (_opts?: unknown) => [] as Array<unknown>);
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

import BatteryAssistant from "@/components/ai/BatteryAssistant";
import ProjectSwitcher from "@/components/project-library/ProjectSwitcher";

describe("BUG-FIX-71 — project chip label and aria-label", () => {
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

  it("T1 — BatteryAssistant header renders 'Active project:' label alongside the chip when a project is active", async () => {
    mockProject = {
      id: "p1",
      name: "Demo Project",
      stage: 1,
      primaryConversationId: null,
    };
    render(<BatteryAssistant />);

    const label = await screen.findByText(/Active project:/i);
    expect(label).toBeInTheDocument();

    const chip = screen.getByTestId("project-chip");
    expect(chip).toBeInTheDocument();

    // Label and chip should share the same flex-row parent (sibling check)
    const row = label.parentElement;
    expect(row).not.toBeNull();
    expect(row?.contains(chip)).toBe(true);
  });

  it("T2 — chat-variant button has aria-label containing project name and switch hint", () => {
    mockProject = {
      id: "p1",
      name: "Demo Project",
      stage: 1,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="chat" />);

    const btn = screen.getByTestId("project-chip").querySelector("button");
    expect(btn).not.toBeNull();
    const ariaLabel = btn?.getAttribute("aria-label") ?? "";
    expect(ariaLabel).toContain("Active project:");
    expect(ariaLabel).toContain("Demo Project");
    expect(ariaLabel).toContain("Click to switch");
  });

  it("T3 — topnav-variant button has neither cyan classes nor aria-label", () => {
    mockProject = {
      id: "p1",
      name: "Demo Project",
      stage: 1,
      primaryConversationId: null,
    };
    render(<ProjectSwitcher variant="topnav" />);

    const btn = screen.getByTestId("project-nav-chip").querySelector("button");
    expect(btn).not.toBeNull();
    expect(btn?.className ?? "").not.toMatch(/cyan/);
    expect(btn?.hasAttribute("aria-label")).toBe(false);
  });
});
