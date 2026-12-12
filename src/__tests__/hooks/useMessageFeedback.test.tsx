// @vitest-environment jsdom
/**
 * Tests for EBATT-481 Sprint 3 — spec §4.3: `useMessageFeedback`, the single
 * owner of every call to the EBATT-479 feedback API.
 *
 * `useToast` is module-mocked rather than wrapped in a real `<ToastProvider>`
 * (plan D3): the real provider drags in `next/navigation`, and clause 5 needs
 * the toast ARGUMENTS (title vs. body), which rendered DOM text cannot
 * distinguish. `failureCopy` is module-private and is deliberately pinned
 * THROUGH the hook via the fault spy rather than exported (plan D2).
 *
 * Cases (plan §5 Phase 2, one per §4.3 clause):
 *  1. no thread → disabled, no network        7. failed re-vote reverts to the prior vote
 *  2. one seed GET, keyed by messageId        8. 429 copy carries ceil'd minutes
 *  3. failed seed GET does not disable        9. retract 404 is success (no toast)
 *  4. optimistic paint precedes the POST     10. retract 500 reverts and toasts
 *  5. POST 200 replaces with server truth    11. duplicate in-flight vote is dropped
 *  6. POST 500 reverts and toasts once
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act, waitFor, cleanup } from "@testing-library/react";

import type { PublicFeedback } from "@/lib/ai/feedback-projection";

const { faultSpy } = vi.hoisted(() => ({ faultSpy: vi.fn() }));

vi.mock("@/components/ui/ToastProvider", () => ({
  useToast: () => ({
    ok: vi.fn(),
    warn: vi.fn(),
    info: vi.fn(),
    dismiss: vi.fn(),
    fault: faultSpy,
  }),
}));

// Imported after the mock declaration; `vi.mock` is hoisted above both.
import { useMessageFeedback } from "@/hooks/useMessageFeedback";

function jsonResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

function fb(over: Partial<PublicFeedback> = {}): PublicFeedback {
  return {
    messageId: "m1",
    vote: 1,
    qualifier: null,
    comment: null,
    createdAt: 1,
    updatedAt: 1,
    ...over,
  };
}

const voteOk = (feedback: PublicFeedback): Response =>
  jsonResponse(200, { success: true, result: { feedback } });

const seedOk = (feedback: PublicFeedback[]): Response =>
  jsonResponse(200, { success: true, result: { feedback } });

/** Stub `fetch`; the FIRST call of a mounted hook is always the seed GET. */
function stubFetch(): ReturnType<typeof vi.spyOn> {
  return vi.spyOn(globalThis, "fetch") as ReturnType<typeof vi.spyOn>;
}

/** Mount with a seed GET already resolved, so later calls are writes only. */
async function mountSeeded(
  fetchSpy: ReturnType<typeof vi.fn>,
  seeded: PublicFeedback[] = [],
) {
  fetchSpy.mockResolvedValueOnce(seedOk(seeded));
  const { result } = renderHook(() => useMessageFeedback("t1"));
  await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
  if (seeded.length > 0) {
    await waitFor(() =>
      expect(result.current.byMessageId[seeded[0].messageId]).toBeTruthy(),
    );
  }
  return result;
}

beforeEach(() => {
  faultSpy.mockClear();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("useMessageFeedback (EBATT-481 §4.3)", () => {
  it("1. with a null threadId reports disabled and fires no request", async () => {
    const fetchSpy = stubFetch();
    const { result } = renderHook(() => useMessageFeedback(null));

    expect(result.current.enabled).toBe(false);
    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", 1);
    });
    expect(confirmed).toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(result.current.byMessageId).toEqual({});
  });

  it("2. issues exactly one seed GET and keys the result by messageId", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy, [
      fb({ messageId: "m1", vote: 1 }),
      fb({ messageId: "m2", vote: -1 }),
    ]);

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe("/api/v1/ai/threads/t1/feedback");
    expect(result.current.enabled).toBe(true);
    expect(result.current.byMessageId.m1?.vote).toBe(1);
    expect(result.current.byMessageId.m2?.vote).toBe(-1);
  });

  it("3. keeps the hook enabled with an empty map when the seed GET fails", async () => {
    const fetchSpy = stubFetch();
    fetchSpy.mockResolvedValueOnce(jsonResponse(500, null));
    const { result } = renderHook(() => useMessageFeedback("t1"));

    await waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(1));
    expect(result.current.byMessageId).toEqual({});
    // A failed READ must never block voting.
    expect(result.current.enabled).toBe(true);
  });

  it("4. paints the optimistic entry before the POST resolves", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy);

    let release!: (r: Response) => void;
    fetchSpy.mockReturnValueOnce(
      new Promise<Response>((res) => {
        release = res;
      }),
    );

    let inFlight!: Promise<boolean>;
    act(() => {
      inFlight = result.current.submitVote("m1", 1);
    });

    // Observed WHILE the POST is unresolved — this is the optimistic paint.
    await waitFor(() => expect(result.current.byMessageId.m1?.vote).toBe(1));
    expect(result.current.pending.has("m1")).toBe(true);

    await act(async () => {
      release(voteOk(fb({ updatedAt: 99 })));
      await inFlight;
    });
    expect(await inFlight).toBe(true);
    expect(result.current.pending.has("m1")).toBe(false);
  });

  it("5. replaces the optimistic entry with the server's row on a 200", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy);
    fetchSpy.mockResolvedValueOnce(
      voteOk(fb({ vote: 1, comment: "server truth", updatedAt: 4242 })),
    );

    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", 1);
    });

    expect(confirmed).toBe(true);
    // The optimistic entry had comment:null and updatedAt:0.
    expect(result.current.byMessageId.m1).toEqual(
      fb({ vote: 1, comment: "server truth", updatedAt: 4242 }),
    );
    expect(faultSpy).not.toHaveBeenCalled();
  });

  it("6. reverts to the captured prior and toasts once when the POST 500s", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy);
    fetchSpy.mockResolvedValueOnce(jsonResponse(500, null));

    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", 1);
    });

    expect(confirmed).toBe(false);
    expect(result.current.byMessageId.m1).toBeNull();
    expect(faultSpy).toHaveBeenCalledTimes(1);
    expect(faultSpy).toHaveBeenCalledWith(
      "Couldn't save your feedback",
      "Please try again.",
    );
  });

  it("7. reverts a failed re-vote to the prior vote, not to absent", async () => {
    const fetchSpy = stubFetch();
    // Seeded with a real server-truth 👍.
    const result = await mountSeeded(fetchSpy, [fb({ vote: 1 })]);
    fetchSpy.mockResolvedValueOnce(jsonResponse(500, null));

    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", -1);
    });

    expect(confirmed).toBe(false);
    // Reverting to absent here would erase a real vote on a transient 500.
    expect(result.current.byMessageId.m1?.vote).toBe(1);
    expect(result.current.byMessageId.m1).not.toBeNull();
  });

  it("8. surfaces the 429 retry window as whole minutes in the toast body", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy);
    fetchSpy.mockResolvedValueOnce(
      jsonResponse(429, {
        success: false,
        error: { details: { retryAfterSec: 61 } },
      }),
    );

    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", 1);
    });

    expect(confirmed).toBe(false);
    // 61s → ceil(61/60) = 2 minutes, as the second (body) argument.
    expect(faultSpy).toHaveBeenCalledWith(
      "Too many feedback submissions",
      "Try again in 2 minutes.",
    );
  });

  it("9. treats a retract 404 as success — entry cleared, no toast", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy, [fb({ vote: 1 })]);
    fetchSpy.mockResolvedValueOnce(jsonResponse(404, null));

    await act(async () => {
      await result.current.retractVote("m1");
    });

    expect(result.current.byMessageId.m1).toBeNull();
    expect(faultSpy).not.toHaveBeenCalled();
  });

  it("10. reverts a retract to the prior entry and toasts on a 500", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy, [fb({ vote: -1 })]);
    fetchSpy.mockResolvedValueOnce(jsonResponse(500, null));

    await act(async () => {
      await result.current.retractVote("m1");
    });

    expect(result.current.byMessageId.m1?.vote).toBe(-1);
    expect(faultSpy).toHaveBeenCalledTimes(1);
  });

  it("11. drops a second vote issued while the first is still in flight", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy);

    let release!: (r: Response) => void;
    fetchSpy.mockReturnValueOnce(
      new Promise<Response>((res) => {
        release = res;
      }),
    );

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => {
      first = result.current.submitVote("m1", 1);
      // Issued WHILE the first POST is unresolved — a sequential await/call
      // pair would never reach the pendingRef guard.
      second = result.current.submitVote("m1", -1);
    });

    await act(async () => {
      await second;
      release(voteOk(fb()));
      await first;
    });

    expect(await second).toBe(false);
    expect(await first).toBe(true);
    // 1 seed GET + exactly 1 POST.
    expect(fetchSpy).toHaveBeenCalledTimes(2);
    expect(result.current.byMessageId.m1?.vote).toBe(1);
  });

  it("12. resolves false and rolls back when the POST throws (network failure)", async () => {
    const fetchSpy = stubFetch();
    const result = await mountSeeded(fetchSpy, [fb({ vote: 1 })]);
    fetchSpy.mockRejectedValueOnce(new Error("offline"));

    let confirmed: boolean | undefined;
    await act(async () => {
      confirmed = await result.current.submitVote("m1", -1);
    });

    expect(confirmed).toBe(false);
    expect(result.current.byMessageId.m1?.vote).toBe(1);
    expect(faultSpy).toHaveBeenCalledTimes(1);
  });
});
