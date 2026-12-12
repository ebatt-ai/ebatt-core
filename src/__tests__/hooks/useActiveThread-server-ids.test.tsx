// @vitest-environment jsdom
/**
 * Tests for EBATT-481 Sprint 3 — spec §4.5: `useActiveThread` stamps the
 * persisted `ai_messages.id` onto rehydrated ASSISTANT messages only.
 *
 * `toUIMessages` is module-private, so every case is driven through
 * `renderHook(useActiveThread)` with a stubbed `fetch` returning the envelope
 * the hook actually parses: `{success, result:{thread, messages, checkpoint, cap}}`.
 *
 * Cases (plan §5 Phase 1):
 *  1. Assistant rows carry `metadata.serverMessageId === row.id`.
 *  2. User rows carry NO `metadata` key at all.
 *  3. A `role:'tool'` row is filtered out of `messages` entirely.
 *  4. `readServerMessageId` over the produced messages closes the
 *     two-producer/one-accessor contract of spec §2.3.
 *  5. EBATT-536 (#1123): a tool row's outcome is joined onto the assistant
 *     message that called it as a `tool-<name>` part, and the serverMessageId
 *     stamp survives the parts rebuild.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { renderHook, waitFor, cleanup } from "@testing-library/react";

import { useActiveThread } from "@/hooks/useActiveThread";
import { readServerMessageId } from "@/lib/ai/assistant-message-metadata";
import type { AiMessageRow } from "@/lib/ai/chat-store";

/** All nine `AiMessageRow` fields, so the fixture typechecks (plan F14). */
function row(
  over: Partial<AiMessageRow> & Pick<AiMessageRow, "id" | "role">,
): AiMessageRow {
  return {
    thread_id: "t1",
    turn_index: 0,
    content_json: JSON.stringify("hello"),
    tool_calls_json: null,
    tool_results_json: null,
    model_id: null,
    created_at: 0,
    ...over,
  };
}

function stubThreadFetch(rows: AiMessageRow[]): void {
  vi.spyOn(globalThis, "fetch").mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      success: true,
      result: {
        thread: { id: "t1" },
        messages: rows,
        checkpoint: null,
        cap: null,
      },
    }),
  } as unknown as Response);
}

async function loadMessages(rows: AiMessageRow[], expectedLength: number) {
  stubThreadFetch(rows);
  const { result } = renderHook(() =>
    useActiveThread({ projectId: "p1", enabled: true }),
  );
  await waitFor(() =>
    expect(result.current.messages).toHaveLength(expectedLength),
  );
  return result.current.messages;
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useActiveThread — persisted server message ids (EBATT-481 §4.5)", () => {
  it("1. stamps metadata.serverMessageId with the exact row id on assistant messages", async () => {
    const messages = await loadMessages(
      [row({ id: "srv-assistant-1", role: "assistant" })],
      1,
    );

    expect(messages[0].metadata).toEqual({
      serverMessageId: "srv-assistant-1",
    });
  });

  it("2. omits the metadata key entirely on user messages", async () => {
    const messages = await loadMessages([row({ id: "u1", role: "user" })], 1);

    // `toBeUndefined()` would also pass if the key existed holding undefined;
    // the shipped spread omits the key, and that is the contract.
    expect("metadata" in messages[0]).toBe(false);
  });

  it("3. filters tool rows out of the rehydrated message list", async () => {
    const messages = await loadMessages(
      [
        row({ id: "u1", role: "user", turn_index: 0 }),
        row({ id: "a1", role: "assistant", turn_index: 1 }),
        row({ id: "tool-1", role: "tool", turn_index: 2 }),
      ],
      2,
    );

    // `UIMessage.role` is narrowed by `toUIMessages`, so the id list is the
    // assertion that the tool row was dropped — comparing role to "tool" here
    // is a type error, not a check.
    expect(messages.map((m) => m.id)).toEqual(["u1", "a1"]);
    expect(messages.map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("4. readServerMessageId resolves the row id for assistants and null for users", async () => {
    const messages = await loadMessages(
      [
        row({ id: "u1", role: "user", turn_index: 0 }),
        row({ id: "a1", role: "assistant", turn_index: 1 }),
      ],
      2,
    );

    expect(readServerMessageId(messages[0])).toBeNull();
    expect(readServerMessageId(messages[1])).toBe("a1");
  });

  it("5. joins a tool row's outcome onto the assistant message as an output-available tool part", async () => {
    const call = {
      type: "tool-call",
      toolCallId: "call-1",
      toolName: "interpretProjectDocument",
      input: { uploadId: "up-1" },
    };
    const messages = await loadMessages(
      [
        row({ id: "u1", role: "user", turn_index: 1 }),
        row({
          id: "a1",
          role: "assistant",
          turn_index: 2,
          content_json: JSON.stringify([
            { type: "step-start" },
            { type: "text", text: "Reading the spec." },
            call,
          ]),
          tool_calls_json: JSON.stringify([call]),
        }),
        row({
          id: "t1",
          role: "tool",
          turn_index: 3,
          tool_results_json: JSON.stringify({
            ...call,
            type: "tool-result",
            output: { status: "review", gapAnalysis: { canStartWorkflow: true } },
          }),
        }),
      ],
      2,
    );

    expect(messages.map((m) => m.id)).toEqual(["u1", "a1"]);
    const tool = messages[1].parts.find((p) => p.type === "tool-interpretProjectDocument");
    expect(tool).toMatchObject({ state: "output-available", toolCallId: "call-1" });
    expect(tool).toHaveProperty("output.gapAnalysis.canStartWorkflow", true);
    expect(messages[1].metadata).toEqual({ serverMessageId: "a1" });
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * EBATT-972: paged raw-row union. The hook keeps AiMessageRow[] and rebuilds
 * every page against the union, so tool outcomes pair across pages.
 * ──────────────────────────────────────────────────────────────────────── */
import { act } from "@testing-library/react";

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function pageEnvelope(result: Record<string, unknown>): Response {
  return jsonResponse({ success: true, result });
}

function mockFetchPages(
  handler: (url: string) => Response | Promise<Response>,
): ReturnType<typeof vi.spyOn> {
  return vi
    .spyOn(globalThis, "fetch")
    .mockImplementation(((input: RequestInfo | URL) =>
      Promise.resolve(handler(String(input)))) as typeof fetch);
}

describe("useActiveThread — EBATT-972 paged raw-row union", () => {
  it("6. initial load exposes hasOlder and conversationTurns from the response", async () => {
    mockFetchPages(() =>
      pageEnvelope({
        thread: { id: "t1" },
        messages: [row({ id: "a2", role: "assistant", turn_index: 2 })],
        checkpoint: null,
        cap: null,
        hasOlder: true,
        conversationTurns: 42,
      }),
    );
    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current.hasOlder).toBe(true);
    expect(result.current.conversationTurns).toBe(42);
  });

  it("6b. a pre-972 response falls back to the first page's user+assistant count", async () => {
    mockFetchPages(() =>
      pageEnvelope({
        thread: { id: "t1" },
        messages: [
          row({ id: "u1", role: "user", turn_index: 1 }),
          row({ id: "a2", role: "assistant", turn_index: 2 }),
          row({ id: "t3", role: "tool", turn_index: 3 }),
        ],
        checkpoint: null,
        cap: null,
      }),
    );
    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.conversationTurns).toBe(2);
  });

  it("7. loadOlder fetches before=<oldest turn_index> and returns the union in turn order", async () => {
    const urls: string[] = [];
    mockFetchPages((url) => {
      urls.push(url);
      if (!url.includes("before=")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [
            row({ id: "t3", role: "tool", turn_index: 3 }),
            row({ id: "u4", role: "user", turn_index: 4 }),
            row({ id: "a5", role: "assistant", turn_index: 5 }),
          ],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 5,
        });
      }
      return pageEnvelope({
        thread: { id: "t1" },
        messages: [
          row({ id: "u1", role: "user", turn_index: 1 }),
          row({ id: "a2", role: "assistant", turn_index: 2 }),
        ],
        checkpoint: null,
        cap: null,
        hasOlder: false,
        conversationTurns: 5,
      });
    });

    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));

    let merged: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    await act(async () => {
      merged = await result.current.loadOlder();
    });

    expect(urls[1]).toContain("before=3");
    expect(merged!.map((m) => m.id)).toEqual(["u1", "a2", "u4", "a5"]);
    expect(result.current.messages.map((m) => m.id)).toEqual(["u1", "a2", "u4", "a5"]);
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.isLoadingOlder).toBe(false);
  });

  it("8. pairs a tool result in the newer page with its assistant call in the older page", async () => {
    const call = {
      type: "tool-call",
      toolCallId: "call-972",
      toolName: "interpretProjectDocument",
      input: { uploadId: "up-1" },
    };
    mockFetchPages((url) => {
      if (!url.includes("before=")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [
            row({
              id: "tool-1",
              role: "tool",
              turn_index: 3,
              tool_results_json: JSON.stringify({
                ...call,
                type: "tool-result",
                output: { status: "review" },
              }),
            }),
            row({ id: "u4", role: "user", turn_index: 4 }),
          ],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 4,
        });
      }
      return pageEnvelope({
        thread: { id: "t1" },
        messages: [
          row({
            id: "a2",
            role: "assistant",
            turn_index: 2,
            content_json: JSON.stringify([{ type: "step-start" }, call]),
            tool_calls_json: JSON.stringify([call]),
          }),
        ],
        checkpoint: null,
        cap: null,
        hasOlder: false,
        conversationTurns: 4,
      });
    });

    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      await result.current.loadOlder();
    });

    const assistant = result.current.messages.find((m) => m.id === "a2");
    expect(assistant).toBeDefined();
    const tool = assistant!.parts.find((p) => p.type === "tool-interpretProjectDocument");
    expect(tool).toMatchObject({ state: "output-available", toolCallId: "call-972" });
  });

  it("9. an empty older page flips hasOlder false and returns null; a concurrent call does not refetch", async () => {
    let resolveOlder: ((res: Response) => void) | undefined;
    let fetchCount = 0;
    mockFetchPages((url) => {
      fetchCount += 1;
      if (!url.includes("before=")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "u1", role: "user", turn_index: 1 })],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 1,
        });
      }
      return new Promise<Response>((resolve) => {
        resolveOlder = resolve;
      });
    });

    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    let first: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    let second: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    await act(async () => {
      const pending = result.current.loadOlder();
      second = await result.current.loadOlder();
      resolveOlder!(
        pageEnvelope({
          thread: { id: "t1" },
          messages: [],
          checkpoint: null,
          cap: null,
          hasOlder: false,
          conversationTurns: 1,
        }),
      );
      first = await pending;
    });

    expect(second).toBeNull();
    expect(first).toBeNull();
    expect(fetchCount).toBe(2);
    expect(result.current.hasOlder).toBe(false);
  });

  it("10. a failed older page sets the A5 error and a retry clears it", async () => {
    let olderAttempt = 0;
    mockFetchPages((url) => {
      if (!url.includes("before=")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "u3", role: "user", turn_index: 3 })],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 3,
        });
      }
      olderAttempt += 1;
      if (olderAttempt === 1) {
        return jsonResponse({ success: false, error: { type: "internal_error" } }, 500);
      }
      return pageEnvelope({
        thread: { id: "t1" },
        messages: [
          row({ id: "u1", role: "user", turn_index: 1 }),
          row({ id: "a2", role: "assistant", turn_index: 2 }),
        ],
        checkpoint: null,
        cap: null,
        hasOlder: false,
        conversationTurns: 3,
      });
    });

    const { result } = renderHook(() => useActiveThread({ projectId: "p1", enabled: true }));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));

    await act(async () => {
      expect(await result.current.loadOlder()).toBeNull();
    });
    expect(result.current.error).toBe("Could not load older turns");
    expect(result.current.olderError).toBe("Could not load older turns");
    expect(result.current.hasOlder).toBe(true);

    await act(async () => {
      expect(await result.current.loadOlder()).not.toBeNull();
    });
    expect(result.current.error).toBeNull();
    expect(result.current.olderError).toBeNull();
    expect(result.current.messages).toHaveLength(3);
  });

  it("11. an initial-fetch failure leaves olderError null (EBATT-972 A5)", async () => {
    mockFetchPages(() => jsonResponse({ success: false }, 500));

    const { result } = renderHook(() =>
      useActiveThread({ projectId: "p1", enabled: true }),
    );
    await waitFor(() =>
      expect(result.current.error).toBe("Failed to load thread (500)"),
    );

    expect(result.current.olderError).toBeNull();
  });
});

/* ────────────────────────────────────────────────────────────────────────
 * EBATT-972 amendment A7: a project change, `refresh()` or `archive()` closes
 * the paging state and discards any older page requested before that initial
 * fetch started. Each case fails on the pre-A7 hook (27b4ccb96).
 * ──────────────────────────────────────────────────────────────────────── */
describe("useActiveThread — EBATT-972 A7 paging state closes on a new initial fetch", () => {
  it("12. switching project while the new thread loads sends no older-page fetch", async () => {
    const urls: string[] = [];
    let resolveP2: ((res: Response) => void) | undefined;
    mockFetchPages((url) => {
      urls.push(url);
      if (url.includes("projectId=p1")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "p1-u10", role: "user", turn_index: 10 })],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 10,
        });
      }
      return new Promise<Response>((resolve) => {
        resolveP2 = resolve;
      });
    });

    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string }) =>
        useActiveThread({ projectId, enabled: true }),
      { initialProps: { projectId: "p1" } },
    );
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect(result.current.hasOlder).toBe(true);

    // The p2 first page is still in flight. A7 closes the old paging state
    // now, not when the new thread arrives.
    rerender({ projectId: "p2" });
    expect(result.current.hasOlder).toBe(false);
    expect(result.current.isLoadingOlder).toBe(false);

    let merged: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    await act(async () => {
      merged = await result.current.loadOlder();
    });

    expect(merged).toBeNull();
    expect(urls.filter((url) => url.includes("before="))).toHaveLength(0);

    await act(async () => {
      resolveP2!(
        pageEnvelope({
          thread: { id: "t2" },
          messages: [row({ id: "p2-u1", role: "user", turn_index: 1 })],
          checkpoint: null,
          cap: null,
          hasOlder: false,
          conversationTurns: 1,
        }),
      );
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual(["p2-u1"]),
    );
  });

  it("13. a page requested before a project switch is discarded and does not stop the new request", async () => {
    const urls: string[] = [];
    let resolveP1Older: ((res: Response) => void) | undefined;
    let resolveP2Older: ((res: Response) => void) | undefined;
    mockFetchPages((url) => {
      urls.push(url);
      if (url.includes("projectId=p1") && url.includes("before=")) {
        return new Promise<Response>((resolve) => {
          resolveP1Older = resolve;
        });
      }
      if (url.includes("projectId=p1")) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "p1-u10", role: "user", turn_index: 10 })],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 10,
        });
      }
      if (url.includes("before=")) {
        return new Promise<Response>((resolve) => {
          resolveP2Older = resolve;
        });
      }
      return pageEnvelope({
        thread: { id: "t2" },
        messages: [row({ id: "p2-u5", role: "user", turn_index: 5 })],
        checkpoint: null,
        cap: null,
        hasOlder: true,
        conversationTurns: 5,
      });
    });

    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string }) =>
        useActiveThread({ projectId, enabled: true }),
      { initialProps: { projectId: "p1" } },
    );
    await waitFor(() => expect(result.current.hasOlder).toBe(true));

    let stale: Promise<Awaited<ReturnType<typeof result.current.loadOlder>>> =
      Promise.resolve(null);
    act(() => {
      stale = result.current.loadOlder();
    });
    await waitFor(() => expect(result.current.isLoadingOlder).toBe(true));

    rerender({ projectId: "p2" });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual(["p2-u5"]),
    );

    // A newer page for the new project is now in flight. It must keep the
    // spinner when the stale p1 page resolves.
    let fresh: Promise<Awaited<ReturnType<typeof result.current.loadOlder>>> =
      Promise.resolve(null);
    act(() => {
      fresh = result.current.loadOlder();
    });
    await waitFor(() => expect(result.current.isLoadingOlder).toBe(true));
    expect(
      urls.filter((url) => url.includes("projectId=p2") && url.includes("before=")),
    ).toHaveLength(1);

    let staleResult: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    await act(async () => {
      resolveP1Older!(
        pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "p1-u1", role: "user", turn_index: 1 })],
          checkpoint: null,
          cap: null,
          hasOlder: false,
          conversationTurns: 10,
        }),
      );
      staleResult = await stale;
    });

    expect(staleResult).toBeNull();
    expect(result.current.messages.map((m) => m.id)).toEqual(["p2-u5"]);
    expect(result.current.error).toBeNull();
    expect(result.current.olderError).toBeNull();
    expect(result.current.isLoadingOlder).toBe(true);

    await act(async () => {
      resolveP2Older!(
        pageEnvelope({
          thread: { id: "t2" },
          messages: [row({ id: "p2-u1", role: "user", turn_index: 1 })],
          checkpoint: null,
          cap: null,
          hasOlder: false,
          conversationTurns: 5,
        }),
      );
      await fresh;
    });
    expect(result.current.messages.map((m) => m.id)).toEqual(["p2-u1", "p2-u5"]);
    expect(result.current.isLoadingOlder).toBe(false);
  });

  it("14. a page requested before refresh() is discarded instead of merged", async () => {
    let resolveOlder: ((res: Response) => void) | undefined;
    let initialCalls = 0;
    mockFetchPages((url) => {
      if (url.includes("before=")) {
        return new Promise<Response>((resolve) => {
          resolveOlder = resolve;
        });
      }
      initialCalls += 1;
      if (initialCalls === 1) {
        return pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "old-u10", role: "user", turn_index: 10 })],
          checkpoint: null,
          cap: null,
          hasOlder: true,
          conversationTurns: 10,
        });
      }
      return pageEnvelope({
        thread: { id: "t1" },
        messages: [row({ id: "fresh-u3", role: "user", turn_index: 3 })],
        checkpoint: null,
        cap: null,
        hasOlder: true,
        conversationTurns: 10,
      });
    });

    const { result } = renderHook(() =>
      useActiveThread({ projectId: "p1", enabled: true }),
    );
    await waitFor(() => expect(result.current.hasOlder).toBe(true));

    let stale: Promise<Awaited<ReturnType<typeof result.current.loadOlder>>> =
      Promise.resolve(null);
    act(() => {
      stale = result.current.loadOlder();
    });
    await waitFor(() => expect(result.current.isLoadingOlder).toBe(true));

    act(() => {
      result.current.refresh();
    });
    await waitFor(() =>
      expect(result.current.messages.map((m) => m.id)).toEqual(["fresh-u3"]),
    );

    let staleResult: Awaited<ReturnType<typeof result.current.loadOlder>> = null;
    await act(async () => {
      resolveOlder!(
        pageEnvelope({
          thread: { id: "t1" },
          messages: [row({ id: "old-u1", role: "user", turn_index: 1 })],
          checkpoint: null,
          cap: null,
          hasOlder: false,
          conversationTurns: 10,
        }),
      );
      staleResult = await stale;
    });

    expect(staleResult).toBeNull();
    expect(result.current.messages.map((m) => m.id)).toEqual(["fresh-u3"]);
    expect(result.current.error).toBeNull();
    expect(result.current.olderError).toBeNull();
    expect(result.current.isLoadingOlder).toBe(false);
  });
});
