// @vitest-environment jsdom
/**
 * EBATT-777 Sprint 2 (A1): a failed extraction's prompt carries eBatt's sentence, attributed.
 *
 * T4 … T5b capture the callback each Assistant hands to useFileUpload and call it with an
 * upload result, then read the text the Assistant sends. Mocks follow
 * battery-assistant-resume-prompt.test.tsx.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { render, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

import { failureSentence } from "@/lib/project-documents/extraction-failure";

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
  default: ({ children, href }: { children: React.ReactNode; href: string }) =>
    React.createElement("a", { href }, children),
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({
    project: null,
    status: "idle",
    error: null,
    activate: vi.fn(async () => {}),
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
  useToast: () => ({
    fault: vi.fn(),
    ok: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
  }),
  ToastProvider: ({ children }: { children: React.ReactNode }) => children,
}));

type UploadCallback = (result: Record<string, unknown>, filename: string) => void;

const { captured, mockSendMessage } = vi.hoisted(() => ({
  captured: { onSuccess: null as null | UploadCallback },
  mockSendMessage: vi.fn(async (_args: { text: string }) => {}),
}));

vi.mock("@/hooks/useFileUpload", () => ({
  useFileUpload: (cb: UploadCallback) => {
    captured.onSuccess = cb;
    return {
      fileInputRef: { current: null },
      uploading: false,
      uploadError: null,
      acceptString: "",
      openFilePicker: vi.fn(),
      handleFileChange: vi.fn(),
      clearError: vi.fn(),
    };
  },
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

const S = failureSentence("provider_auth");

/** Render one Assistant, call its upload callback with result, return the text it sent. */
function sentText(ui: "cosmic" | "legacy", result: Record<string, unknown>): string {
  if (!Element.prototype.scrollIntoView) {
    Element.prototype.scrollIntoView = vi.fn();
  }
  render(<BatteryAssistant ui={ui} />);
  expect(captured.onSuccess).not.toBeNull();
  act(() => {
    captured.onSuccess!(result, "spec.pdf");
  });
  expect(mockSendMessage).toHaveBeenCalledTimes(1);
  return (mockSendMessage.mock.calls[0][0] as { text: string }).text;
}

describe.each(["cosmic", "legacy"] as const)("%s Assistant: a failed extraction's prompt (EBATT-777)", (ui) => {
  afterEach(() => {
    cleanup();
    mockSendMessage.mockClear();
    captured.onSuccess = null;
  });

  it("should post eBatt's sentence, attributed, after the Upload ID", () => {
    const text = sentText(ui, { uploadId: "u1", status: "error", failureNotice: S });

    expect(text).toContain(
      `but extraction failed. Upload ID: u1. eBatt reported: ${S} Can you help me with alternatives?`,
    );
  });

  it("should send today's prompt unchanged when there is no failureNotice", () => {
    const text = sentText(ui, { uploadId: "u1", status: "error" });

    expect(text).toBe(
      'I\'ve uploaded a project document: "spec.pdf", but extraction failed. Upload ID: u1. Can you help me with alternatives?',
    );
  });

  it("should read failureNotice only for a failed extraction", () => {
    const text = sentText(ui, { uploadId: "u1", status: "review", failureNotice: S });

    expect(text).not.toContain("eBatt reported:");
    expect(text).not.toContain(S);
  });
});
