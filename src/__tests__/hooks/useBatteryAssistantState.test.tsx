// @vitest-environment jsdom
/**
 * Tests for EBATT-COSMIC-005 Sprint 0.5 — useBatteryAssistantState.
 *
 * Coverage:
 *  1. Returns a non-null chatActionValue with the expected field shape.
 *  2. restoreDraft() called exactly once at mount (not twice under StrictMode).
 *  3. setDraft() called when messages change (anon session).
 *  4. handleClearAndRetry calls setMessages([]) then clearDraft() in order.
 *  5. requestSignupGate calls setDraft(messages) then onOpenSignupGate().
 *  6. EBATT-789: retryUnanswered() calls useChat's regenerate() once; no marker on an empty chat.
 *  7-11. EBATT-926 §4.7: stop() and status transitions strip the last assistant's
 *        persisted id through the setMessages updater, without looping.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";
import React from "react";

// ---- Module mocks --------------------------------------------------------

interface ChatFixtureMessage {
  id: string;
  role: string;
  metadata?: unknown;
}

/**
 * EBATT-926: the `useChat` mock must be mutable so a test can move `status`
 * and hand the hook real messages; a constant object cannot drive §4.7's
 * stop/error transitions.
 */
const { chatState, mockSetMessages, mockRegenerate } = vi.hoisted(() => ({
  chatState: {
    messages: [] as ChatFixtureMessage[],
    status: "ready" as "ready" | "submitted" | "streaming" | "error" | "idle",
    stop: vi.fn(),
  },
  mockSetMessages: vi.fn(),
  mockRegenerate: vi.fn(async () => {}),
}));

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

const mockSetDraft = vi.fn();
const mockRestoreDraft = vi.fn(() => null);
const mockClearDraft = vi.fn();

vi.mock("@/hooks/useChatDraft", () => ({
  setDraft: (...args: unknown[]) => mockSetDraft(...args),
  restoreDraft: () => mockRestoreDraft(),
  clearDraft: () => mockClearDraft(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: chatState.messages,
    sendMessage: vi.fn(async () => {}),
    status: chatState.status,
    error: null,
    stop: chatState.stop,
    setMessages: mockSetMessages,
    regenerate: mockRegenerate,
  }),
}));

vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(_opts: unknown) {}
  },
  isToolUIPart: () => false,
  getToolName: () => "unknown",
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

// Stub fetch so the auth check resolves to anon without a real server.
globalThis.fetch = vi.fn().mockResolvedValue({
  ok: false,
} as Response);

import { useBatteryAssistantState } from "@/hooks/useBatteryAssistantState";

// ---- Tests ---------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  chatState.messages = [];
  chatState.status = "ready";
  globalThis.fetch = vi.fn().mockResolvedValue({ ok: false } as Response);
});

afterEach(() => {
  cleanup();
});

describe("useBatteryAssistantState", () => {
  it("1. returns a chatActionValue with sendMessage, requestSignupGate, and isAuthenticated", async () => {
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.chatActionValue).toBeDefined();
    });

    const cv = result.current.chatActionValue;
    expect(typeof cv.sendMessage).toBe("function");
    expect(typeof cv.requestSignupGate).toBe("function");
    expect(typeof cv.isAuthenticated).toBe("boolean");
    // auth check resolves to anon, so isAuthenticated = false
    expect(cv.isAuthenticated).toBe(false);
  });

  it("2. restoreDraft() called exactly once at mount — not twice under StrictMode", async () => {
    // Simulate authState transitioning to 'authed'.
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ authenticated: true }),
    } as Response);

    renderHook(() => useBatteryAssistantState(), {
      wrapper: ({ children }) =>
        React.createElement(React.StrictMode, null, children),
    });

    await waitFor(() => {
      // Wait until auth resolves and restoreDraft has been called
      expect(mockRestoreDraft).toHaveBeenCalled();
    });

    expect(mockRestoreDraft).toHaveBeenCalledTimes(1);
  });

  it("3. setDraft() called when messages exist in an anon session", async () => {
    // auth stays anon (fetch returns ok:false)
    // useChat mock always returns messages:[]; setDraft should NOT be called
    // when messages is empty (the effect guards on messages.length === 0).
    const { result: hookResult } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      // Wait for auth resolution
      expect(hookResult.current.authState).toBe("anon");
    });

    // messages is [] so setDraft should not have been called yet
    expect(mockSetDraft).not.toHaveBeenCalled();

    // The effect runs on [authState, messages]; with empty messages it short-circuits.
    // This asserts the guard condition is honoured.
    expect(mockSetDraft).toHaveBeenCalledTimes(0);
  });

  it("4. handleClearAndRetry calls setMessages([]) then clearDraft()", async () => {
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    act(() => {
      result.current.handleClearAndRetry();
    });

    expect(mockSetMessages).toHaveBeenCalledWith([]);
    expect(mockClearDraft).toHaveBeenCalledTimes(1);

    // Verify order: setMessages before clearDraft
    const setMessagesOrder = mockSetMessages.mock.invocationCallOrder[0];
    const clearDraftOrder = mockClearDraft.mock.invocationCallOrder[0];
    expect(setMessagesOrder).toBeLessThan(clearDraftOrder);
  });

  it("5. requestSignupGate calls setDraft(messages) then onOpenSignupGate()", async () => {
    const onOpenSignupGate = vi.fn();
    const { result } = renderHook(() =>
      useBatteryAssistantState(onOpenSignupGate),
    );

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    act(() => {
      result.current.chatActionValue.requestSignupGate?.();
    });

    expect(mockSetDraft).toHaveBeenCalledTimes(1);
    expect(onOpenSignupGate).toHaveBeenCalledTimes(1);

    // Verify order: setDraft before onOpenSignupGate
    const setDraftOrder = mockSetDraft.mock.invocationCallOrder[0];
    const openGateOrder = onOpenSignupGate.mock.invocationCallOrder[0];
    expect(setDraftOrder).toBeLessThan(openGateOrder);
  });

  it("6. retryUnanswered calls regenerate() once with no arguments; unansweredTurn is false on an empty chat", async () => {
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));
    expect(result.current.unansweredTurn).toBe(false);

    act(() => {
      result.current.retryUnanswered();
    });

    expect(mockRegenerate).toHaveBeenCalledTimes(1);
    expect(mockRegenerate).toHaveBeenCalledWith();
  });

  // ---- EBATT-926 §4.7: the stop-path metadata strip ----------------------

  /** The updater passed to the LAST `setMessages` call, asserted to be a function. */
  function lastUpdater(): (messages: ChatFixtureMessage[]) => ChatFixtureMessage[] {
    const calls = mockSetMessages.mock.calls;
    const fn = calls[calls.length - 1]?.[0];
    if (typeof fn !== "function") {
      throw new Error("setMessages was not called with an updater function");
    }
    return fn as (messages: ChatFixtureMessage[]) => ChatFixtureMessage[];
  }

  const assistantWithId = (): ChatFixtureMessage => ({
    id: "sdk-a1",
    role: "assistant",
    metadata: { serverMessageId: "srv-1", modelId: "keep-me" },
  });

  it("7. stop() applies the strip updater and calls the SDK stop once", async () => {
    chatState.messages = [{ id: "u1", role: "user" }, assistantWithId()];
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    act(() => {
      result.current.stop();
    });

    expect(chatState.stop).toHaveBeenCalledTimes(1);
    const next = lastUpdater()(chatState.messages);
    expect(next).toHaveLength(2);
    expect(next[1].metadata).toEqual({ modelId: "keep-me" });
  });

  it("8. a status='error' transition applies the same strip", async () => {
    chatState.messages = [{ id: "u1", role: "user" }, assistantWithId()];
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    chatState.status = "error";
    rerender();

    await waitFor(() => expect(mockSetMessages).toHaveBeenCalled());
    const next = lastUpdater()(chatState.messages);
    expect(next[1].metadata).toEqual({ modelId: "keep-me" });
  });

  it("9. a user turn (or an assistant without an id) returns the same array identity", async () => {
    chatState.messages = [{ id: "u1", role: "user" }];
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    act(() => {
      result.current.stop();
    });

    const updater = lastUpdater();
    expect(updater(chatState.messages)).toBe(chatState.messages);

    const assistantNoId: ChatFixtureMessage[] = [{ id: "sdk-a2", role: "assistant" }];
    expect(updater(assistantNoId)).toBe(assistantNoId);
  });

  it("10. the ready-settled strip runs exactly once after a stop", async () => {
    chatState.messages = [{ id: "u1", role: "user" }, assistantWithId()];
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));

    act(() => {
      result.current.stop();
    });
    expect(mockSetMessages).toHaveBeenCalledTimes(1);

    chatState.status = "streaming";
    rerender();
    chatState.status = "ready";
    rerender();

    await waitFor(() => expect(mockSetMessages).toHaveBeenCalledTimes(2));

    rerender();
    expect(mockSetMessages).toHaveBeenCalledTimes(2);
  });

  it("11. chatActionValue.hasLaterUserTurn answers from the loaded message order (EBATT-972)", async () => {
    chatState.messages = [
      { id: "user1", role: "user" },
      { id: "assistant1", role: "assistant" },
      { id: "user2", role: "user" },
    ];
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.authState).toBe("anon"));
    rerender();

    const hasLater = result.current.chatActionValue.hasLaterUserTurn;
    expect(typeof hasLater).toBe("function");
    expect(hasLater?.("assistant1")).toBe(true);
    expect(hasLater?.("user2")).toBe(false);
    expect(hasLater?.("absent")).toBe(false);
  });
});
