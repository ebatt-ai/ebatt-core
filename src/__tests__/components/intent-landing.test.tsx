// @vitest-environment jsdom
/**
 * EBATT-222 Sprint 2 — synthetic intent opener (client side).
 *
 * Covers (6 cases):
 *  1. Opener renders for `?intent=pick-battery` when no prior thread exists —
 *     the shared hook surfaces a non-null `intentOpener` and
 *     <IntentLandingMessage> shows the opener text + a follow-up affordance.
 *  2. Opener absent for `?intent=resume` (ResumeBanner owns that surface).
 *  3. Opener absent when a prior thread exists (FR-wiz-3 — continuity wins).
 *  4. The first follow-up request body carries `intentSystemAddendum`
 *     (+ `autoInvokeTool` for pick-battery) — field names matching the
 *     Sprint-1 server contract.
 *  5. After a real user turn the body omits both intent fields.
 *  6. `?intent=design-package` (withdrawn, EBATT-551) parses to `resume`: no opener, no intent fields.
 *
 * The chat transport is exercised by capturing the DefaultChatTransport options
 * the hook constructs and invoking `prepareSendMessagesRequest` directly — the
 * same inspection style as the Sprint-1 intent-addendum.test.ts. Per plan R-4 we
 * assert the request body carries the hint, NOT that any tool actually fires.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, renderHook, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import "@testing-library/jest-dom/vitest";
import { getStarterPrompt } from "@/lib/ai/intents";

// --- ?intent= param (drives both useSearchParams calls in the hook) ---
let mockIntentParam: string | null = null;
vi.mock("next/navigation", () => ({
  useSearchParams: () =>
    new URLSearchParams(mockIntentParam ? `intent=${mockIntentParam}` : ""),
}));

// --- capture the transport options so we can call prepareSendMessagesRequest ---
let capturedTransportOpts: any = null;
vi.mock("ai", () => ({
  DefaultChatTransport: class {
    constructor(opts: any) {
      capturedTransportOpts = opts;
    }
  },
}));

// --- controllable useChat surface ---
const chatState: { messages: any[]; status: string } = { messages: [], status: "ready" };
const setMessagesSpy = vi.fn();
vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: chatState.messages,
    sendMessage: vi.fn(),
    status: chatState.status,
    error: null,
    stop: vi.fn(),
    setMessages: setMessagesSpy,
  }),
}));

// --- controllable active-thread (EBATT-221) ---
let activeThreadState: any = {
  thread: null,
  messages: [],
  checkpoint: null,
  isLoading: false,
  archive: vi.fn(),
  refresh: vi.fn(),
};
vi.mock("@/hooks/useActiveThread", () => ({
  useActiveThread: () => activeThreadState,
}));

vi.mock("@/hooks/useProjectContext", () => ({
  useProjectContext: () => ({ project: null, patchContext: vi.fn() }),
}));

vi.mock("@/hooks/useChatDraft", () => ({
  setDraft: vi.fn(),
  restoreDraft: vi.fn(() => null),
  clearDraft: vi.fn(),
}));

// Stub the chat-bubble flag-router so this test exercises IntentLandingMessage's
// own logic (synthetic-message construction + affordance) without dragging the
// full Legacy/Cosmic chrome tree into jsdom.
vi.mock("@/components/ai/ChatMessage", () => ({
  default: ({ message }: any) => (
    <div data-testid="chat-message">
      {message.parts.map((p: any, i: number) => (
        <span key={i}>{p.text}</span>
      ))}
    </div>
  ),
}));

import { useBatteryAssistantState } from "@/hooks/useBatteryAssistantState";
import IntentLandingMessage from "@/components/ai/IntentLandingMessage";

const PICK = getStarterPrompt("pick-battery");

beforeEach(() => {
  mockIntentParam = null;
  chatState.messages = [];
  chatState.status = "ready";
  activeThreadState = {
    thread: null,
    messages: [],
    checkpoint: null,
    isLoading: false,
    archive: vi.fn(),
    refresh: vi.fn(),
  };
  capturedTransportOpts = null;
  setMessagesSpy.mockClear();
  // Authed by default — the opener is gated on `authState === 'authed'`.
  global.fetch = vi.fn(async () => ({
    ok: true,
    json: async () => ({ authenticated: true }),
  })) as any;
});

describe("EBATT-222 intent opener", () => {
  it("case 1: surfaces the opener for ?intent=pick-battery with no prior thread, and renders it", async () => {
    mockIntentParam = "pick-battery";
    const { result } = renderHook(() => useBatteryAssistantState());

    await waitFor(() => expect(result.current.intentOpener).not.toBeNull());
    expect(result.current.intentOpener?.assistant_opener).toBe(PICK.assistant_opener);

    const onFollowup = vi.fn();
    render(
      <IntentLandingMessage opener={result.current.intentOpener!} onFollowup={onFollowup} ui="legacy" />,
    );
    expect(screen.getByText(PICK.assistant_opener)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /start typing or click to continue/i }));
    expect(onFollowup).toHaveBeenCalledOnce();
  });

  it("case 2: no opener for ?intent=resume", async () => {
    mockIntentParam = "resume";
    const { result } = renderHook(() => useBatteryAssistantState());
    // Let auth + active-thread effects settle.
    await waitFor(() => expect(capturedTransportOpts).not.toBeNull());
    await act(async () => {});
    expect(result.current.intentOpener).toBeNull();
  });

  it("case 3: no opener when a prior thread exists (FR-wiz-3)", async () => {
    mockIntentParam = "pick-battery";
    activeThreadState = {
      thread: { id: "t1", last_message_at: 1000 },
      messages: [{ id: "m1", role: "user", parts: [{ type: "text", text: "earlier" }] }],
      checkpoint: null,
      isLoading: false,
      archive: vi.fn(),
      refresh: vi.fn(),
    };
    const { result } = renderHook(() => useBatteryAssistantState());
    await waitFor(() => expect(capturedTransportOpts).not.toBeNull());
    await act(async () => {});
    expect(result.current.intentOpener).toBeNull();
  });

  it("case 4: first request body carries intentSystemAddendum + autoInvokeTool", async () => {
    mockIntentParam = "pick-battery";
    const { result } = renderHook(() => useBatteryAssistantState());
    await waitFor(() => expect(result.current.intentOpener).not.toBeNull());

    const { body } = capturedTransportOpts.prepareSendMessagesRequest({ messages: [] });
    expect(body.intentSystemAddendum).toBe(PICK.system_addendum);
    expect(body.autoInvokeTool).toBe("recommendBatteries");
  });

  it("case 5: body omits the intent fields after the first user turn", async () => {
    mockIntentParam = "pick-battery";
    const { result, rerender } = renderHook(() => useBatteryAssistantState());
    await waitFor(() => expect(result.current.intentOpener).not.toBeNull());

    // First user turn lands in the chat → drop effect fires.
    await act(async () => {
      chatState.messages = [
        { id: "u1", role: "user", parts: [{ type: "text", text: "yes go ahead" }] },
      ];
      rerender();
    });
    await waitFor(() => expect(result.current.intentOpener).toBeNull());

    const { body } = capturedTransportOpts.prepareSendMessagesRequest({ messages: chatState.messages });
    expect(body.intentSystemAddendum).toBeUndefined();
    expect(body.autoInvokeTool).toBeUndefined();
  });

  it("case 6 (EBATT-551): ?intent=design-package (withdrawn) arms no opener and sends no intent fields", async () => {
    // Case 1 arms an opener for a live intent under the same mocks (authed, no
    // thread), so the null here is caused by the withdrawal, not the harness.
    mockIntentParam = "design-package";
    const { result } = renderHook(() => useBatteryAssistantState());
    await waitFor(() => expect(capturedTransportOpts).not.toBeNull());
    await act(async () => {});
    expect(result.current.intentOpener).toBeNull();

    const { body } = capturedTransportOpts.prepareSendMessagesRequest({ messages: [] });
    expect(body.intentSystemAddendum).toBeUndefined();
    expect(body.autoInvokeTool).toBeUndefined();
  });
});
