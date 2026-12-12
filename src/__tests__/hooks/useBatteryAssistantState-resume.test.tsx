// @vitest-environment jsdom
/**
 * EBATT-957 Sprint 3 — mount-only resume gate (§4.5).
 *
 * `resume.thread` is non-null only when the active-thread fetch that ran when
 * the chat opened found a thread. A thread created later in the same session
 * must not surface the Resume banner.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor, cleanup, act } from "@testing-library/react";
import "@testing-library/jest-dom/vitest";

// ---- Module mocks --------------------------------------------------------

const {
  activeThreadState,
  mockRefresh,
  mockArchive,
  mockSetMessages,
  mockLoadOlder,
} = vi.hoisted(() => ({
  activeThreadState: {
    thread: null as unknown,
    messages: [] as unknown[],
    checkpoint: null as unknown,
    cap: null as unknown,
    isLoading: false,
    error: null as string | null,
    hasOlder: false,
    conversationTurns: 0,
    isLoadingOlder: false,
    olderError: null as string | null,
  },
  mockRefresh: vi.fn(),
  mockArchive: vi.fn(async () => {}),
  mockSetMessages: vi.fn(),
  mockLoadOlder: vi.fn(async () => null as unknown),
}));

vi.mock("@/hooks/useActiveThread", () => ({
  useActiveThread: () => ({
    ...activeThreadState,
    refresh: mockRefresh,
    archive: mockArchive,
    loadOlder: mockLoadOlder,
  }),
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

vi.mock("@/hooks/useChatDraft", () => ({
  setDraft: vi.fn(),
  restoreDraft: () => null,
  clearDraft: vi.fn(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage: vi.fn(async () => {}),
    status: "ready",
    error: null,
    stop: vi.fn(),
    setMessages: mockSetMessages,
    regenerate: vi.fn(async () => {}),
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
    project: { id: "proj-1" },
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

globalThis.fetch = vi.fn().mockResolvedValue({
  ok: true,
  json: async () => ({ authenticated: true }),
} as Response);

import { useBatteryAssistantState } from "@/hooks/useBatteryAssistantState";

const THREAD = { id: "thread-1", last_message_at: 1_700_000_000 };
const USER_MESSAGE = { id: "m1", role: "user" };

function resetActiveThread(): void {
  activeThreadState.thread = null;
  activeThreadState.messages = [];
  activeThreadState.checkpoint = null;
  activeThreadState.cap = null;
  activeThreadState.isLoading = true;
  activeThreadState.error = null;
  activeThreadState.hasOlder = false;
  activeThreadState.conversationTurns = 0;
  activeThreadState.isLoadingOlder = false;
  activeThreadState.olderError = null;
}

beforeEach(() => {
  vi.clearAllMocks();
  resetActiveThread();
  globalThis.fetch = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ authenticated: true }),
  } as Response);
});

afterEach(() => {
  cleanup();
});

describe("useBatteryAssistantState — mount-only resume (EBATT-957)", () => {
  it("does not surface a thread the first turn creates after an empty mount", async () => {
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.authState).toBe("authed");
    });

    // The first fetch settles with no thread: captured as "not resumable".
    act(() => {
      activeThreadState.isLoading = false;
      activeThreadState.thread = null;
      activeThreadState.messages = [];
    });
    rerender();
    expect(result.current.resume.thread).toBeNull();

    // The first turn creates a thread and the refresh supplies it.
    act(() => {
      mockRefresh();
      activeThreadState.thread = THREAD;
      activeThreadState.messages = [USER_MESSAGE];
    });
    rerender();

    expect(result.current.resume.thread).toBeNull();
  });

  it("surfaces a thread that was present at the first settle", async () => {
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.authState).toBe("authed");
    });

    // The first fetch settles with a prior thread and its messages.
    act(() => {
      activeThreadState.isLoading = false;
      activeThreadState.thread = THREAD;
      activeThreadState.messages = [USER_MESSAGE];
    });
    rerender();

    expect(result.current.resume.thread).toBe(THREAD);
  });

  // --- EBATT-972: resume paging fields and loadOlder bridge ---

  it("mirrors the active-thread paging fields into resume (EBATT-972)", async () => {
    const { result, rerender } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.authState).toBe("authed");
    });

    act(() => {
      activeThreadState.isLoading = false;
      activeThreadState.thread = THREAD;
      activeThreadState.messages = [USER_MESSAGE, { id: "a1", role: "assistant" }];
      activeThreadState.conversationTurns = 42;
      activeThreadState.hasOlder = true;
      activeThreadState.isLoadingOlder = true;
      activeThreadState.olderError = "Could not load older turns";
    });
    rerender();

    expect(result.current.resume.shownTurns).toBe(2);
    expect(result.current.resume.conversationTurns).toBe(42);
    expect(result.current.resume.hasOlder).toBe(true);
    expect(result.current.resume.isLoadingOlder).toBe(true);
    expect(result.current.resume.olderError).toBe("Could not load older turns");
  });

  it("resume.loadOlder() merges the older union into setMessages and resolves true (EBATT-972)", async () => {
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.authState).toBe("authed");
    });

    const older = [
      { id: "m1", role: "user" },
      { id: "m0", role: "user" },
    ];
    mockLoadOlder.mockResolvedValueOnce(older);
    mockSetMessages.mockClear();

    await act(async () => {
      expect(await result.current.resume.loadOlder()).toBe(true);
    });

    expect(mockSetMessages).toHaveBeenCalledTimes(1);
    const updater = mockSetMessages.mock.calls[0][0] as (
      prev: unknown[],
    ) => unknown[];
    expect(typeof updater).toBe("function");
    const next = updater([{ id: "m1", role: "user" }, { id: "live", role: "user" }]);
    expect(next.map((m) => (m as { id: string }).id)).toEqual([
      "m1",
      "m0",
      "live",
    ]);
  });

  it("resume.loadOlder() resolves false and leaves setMessages untouched when nothing older exists (EBATT-972)", async () => {
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => {
      expect(result.current.authState).toBe("authed");
    });

    mockLoadOlder.mockResolvedValueOnce(null);
    mockSetMessages.mockClear();

    await act(async () => {
      expect(await result.current.resume.loadOlder()).toBe(false);
    });

    expect(mockSetMessages).not.toHaveBeenCalled();
  });
});
