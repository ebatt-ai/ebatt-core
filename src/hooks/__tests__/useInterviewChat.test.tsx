// @vitest-environment jsdom
/**
 * EBATT-732 Sprint 3, SPEC §5 Sprint 3 cases 1-14 plus amendments A2 (a malformed 200 is a failed
 * turn) and A5 (the respondent bubble goes only on a 400, 403 or 429); EBATT-859 Sprint 2 rewrites
 * the suite for the scripted JSON turn.
 *
 * The fetch stub is typed `vi.fn<typeof fetch>` and installed with `vi.stubGlobal` before
 * `renderHook`, as useInterview.test.tsx does. Every hook opens the conversation on mount, so the
 * suite's default handler answers that `{}` request with a valid reply first; a test then replaces
 * the send/tap handler. Every send, tap, mount and resolution runs inside `act`, so React 19 never
 * warns that an update landed outside it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { useInterviewChat, type UseInterviewChat, type UseInterviewChatOptions } from "@/hooks/useInterviewChat";
import {
  CHAT_FALLBACK_BANNERS,
  INTERVIEW_CHAT_PATH,
} from "@/lib/interviews/interview-chat-request";
import type {
  ChatOutcome,
  ChatReply,
} from "@/lib/interviews/interview-chat-request";
import { meRequest, sendInterviewRequest } from "@/lib/interviews/interview-api";

const CONNECTION_TEXT = "The connection failed. Check your connection and try again.";
const BUSY_TEXT = "Wait for the interviewer's reply before sending another message.";
const EMPTY_REPLY: ChatOutcome = {
  kind: "fallback",
  code: "ai_unavailable",
  banner: CHAT_FALLBACK_BANNERS.ai_unavailable,
};
const OPEN_REPLY: ChatReply = {
  reply: "Question 1 of 12.\n\nFrom first call to signed quote.",
  kind: "ask",
  questionId: "A4.01",
  buttons: ["declined", "not_applicable"],
};
const NEXT_REPLY: ChatReply = {
  reply: "Question 2 of 12.\n\nWhich tool do you use?",
  kind: "ask",
  questionId: "A4.02",
  buttons: ["declined", "not_applicable"],
};

interface RecordedCall {
  path: string;
  init: RequestInit | undefined;
  body: string | null;
}

function replyResponse(reply: ChatReply = OPEN_REPLY): Response {
  return new Response(JSON.stringify({
    success: true,
    result: reply,
    metadata: { standard: "EBATT-713" },
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function failResponse(
  status: number,
  code: string,
  details: Record<string, unknown> = {},
  message = "refused",
): Response {
  return new Response(JSON.stringify({
    success: false,
    error: { message, details: { code, ...details } },
  }), { status, headers: { "content-type": "application/json" } });
}

function malformedResponse(body: string): Response {
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => {};
  const promise = new Promise<T>((next) => {
    resolve = next;
  });
  return { promise, resolve };
}

let calls: RecordedCall[] = [];
let openHandler: (call: RecordedCall) => Promise<Response> = async () => replyResponse();
let sendHandler: (call: RecordedCall) => Promise<Response> =
  async () => failResponse(500, "unexpected", {}, "boom");

function installFetch(): void {
  calls = [];
  openHandler = async () => replyResponse();
  sendHandler = async () => failResponse(500, "unexpected", {}, "boom");
  const mock = vi.fn<typeof fetch>(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call: RecordedCall = {
      path: String(input),
      init,
      body: typeof init?.body === "string" ? init.body : null,
    };
    calls.push(call);
    return call.body === "{}" ? openHandler(call) : sendHandler(call);
  });
  vi.stubGlobal("fetch", mock);
}

interface Harness {
  result: { current: UseInterviewChat };
  unmount: () => void;
  order: string[];
  onTurnEnd: ReturnType<typeof vi.fn>;
  onLeave: ReturnType<typeof vi.fn>;
}

function setup(): Harness {
  const order: string[] = [];
  const onTurnEnd = vi.fn(async () => {
    order.push("turnEnd");
  });
  const onLeave = vi.fn((outcome: { kind: string }) => {
    order.push(`leave:${outcome.kind}`);
  });
  const options: UseInterviewChatOptions = { onTurnEnd, onLeave };
  const rendered = renderHook(() => useInterviewChat(options));
  return { ...rendered, order, onTurnEnd, onLeave };
}

/** Waits for the mount open to finish: one interviewer turn, nothing in flight. */
async function settleOpen(harness: Harness): Promise<void> {
  await waitFor(() => expect(harness.result.current.turns).toHaveLength(1));
  await waitFor(() => expect(harness.result.current.sending).toBe(false));
}

/** One send or tap after the mount open, with the caller's response for it. */
async function resolveTurn(
  harness: Harness,
  run: (chat: UseInterviewChat) => Promise<ChatOutcome | null>,
): Promise<ChatOutcome | null> {
  let outcome: ChatOutcome | null = null;
  await act(async () => {
    outcome = await run(harness.result.current);
  });
  return outcome;
}

const respondents = (harness: Harness): number =>
  harness.result.current.turns.filter((turn) => turn.role === "respondent").length;
const interviewers = (harness: Harness): number =>
  harness.result.current.turns.filter((turn) => turn.role === "interviewer").length;

/** Every string a resolved outcome can carry. */
function outcomeText(outcome: ChatOutcome | null): string {
  if (outcome === null) return "";
  if (outcome.kind === "fallback") return `${outcome.code} ${outcome.banner}`;
  if (outcome.kind === "error" || outcome.kind === "retry") return outcome.message;
  return "";
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("EBATT-859 Sprint 2 — useInterviewChat", () => {
  it("case 1: the mount open sends one {} with same-origin/no-store and adds one interviewer turn", async () => {
    installFetch();
    const harness = setup();
    await settleOpen(harness);

    expect(calls).toHaveLength(1);
    expect(calls[0]?.path).toBe(INTERVIEW_CHAT_PATH);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(calls[0]?.body).toBe("{}");
    expect(calls[0]?.init).toMatchObject({ credentials: "same-origin", cache: "no-store" });
    expect(calls[0]?.init?.signal).toBeInstanceOf(AbortSignal);
    expect(harness.result.current.turns).toHaveLength(1);
    expect(harness.result.current.turns[0]).toMatchObject({
      role: "interviewer",
      text: OPEN_REPLY.reply,
      streaming: false,
      kind: "ask",
      buttons: ["declined", "not_applicable"],
    });
    expect(respondents(harness)).toBe(0);
    expect(harness.onTurnEnd).not.toHaveBeenCalled();
    expect(harness.onLeave).not.toHaveBeenCalled();
  });

  it("case 2: send posts the text, adds both turns and re-reads GET /me after the reply", async () => {
    installFetch();
    const harness = setup();
    await settleOpen(harness);
    sendHandler = async () => replyResponse(NEXT_REPLY);

    const outcome = await resolveTurn(harness, (chat) => chat.send("hello"));

    expect(outcome).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toBe('{"text":"hello"}');
    expect(respondents(harness)).toBe(1);
    expect(harness.result.current.turns[1]).toMatchObject({
      role: "respondent", text: "hello", streaming: false,
    });
    expect(interviewers(harness)).toBe(2);
    expect(harness.result.current.turns[2]).toMatchObject({
      role: "interviewer", text: NEXT_REPLY.reply, kind: "ask",
    });
    expect(harness.onTurnEnd).toHaveBeenCalledTimes(1);
    expect(harness.onLeave).not.toHaveBeenCalled();
  });

  it("case 3: tap posts the choice, adds no respondent bubble, and re-reads GET /me", async () => {
    installFetch();
    const harness = setup();
    await settleOpen(harness);
    sendHandler = async () => replyResponse(NEXT_REPLY);

    const outcome = await resolveTurn(harness, (chat) => chat.tap("declined"));

    expect(outcome).toBeNull();
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toBe('{"choice":"declined"}');
    expect(respondents(harness)).toBe(0);
    expect(interviewers(harness)).toBe(2);
    expect(harness.onTurnEnd).toHaveBeenCalledTimes(1);
  });

  it("case 4: each of the three choices reaches the body builder", async () => {
    for (const choice of ["declined", "not_applicable", "that_is_my_answer"] as const) {
      installFetch();
      const harness = setup();
      await settleOpen(harness);
      sendHandler = async () => replyResponse(NEXT_REPLY);
      await resolveTurn(harness, (chat) => chat.tap(choice));
      expect(calls[1]?.body, choice).toBe(JSON.stringify({ choice }));
      harness.unmount();
    }
  });

  it("case 5: a malformed 200 re-reads then leaves with the ai_unavailable fallback", async () => {
    const bodies = ["not json", JSON.stringify({ success: true }),
      JSON.stringify({ success: true, result: { ...OPEN_REPLY, kind: "shout" } })];
    for (const body of bodies) {
      installFetch();
      const harness = setup();
      await settleOpen(harness);
      sendHandler = async () => malformedResponse(body);
      const outcome = await resolveTurn(harness, (chat) => chat.send("hello"));
      expect(outcome, body).toEqual(EMPTY_REPLY);
      expect(respondents(harness), body).toBe(1);
      expect(harness.order, body).toEqual(["turnEnd", "leave:fallback"]);
      expect(harness.onLeave, body).toHaveBeenCalledWith(EMPTY_REPLY);
      harness.unmount();
    }
  });

  it("case 6: 503/500/thrown keep the bubble; 403/429/400 remove it", async () => {
    const fallback = (code: string) => ({ kind: "fallback", code, banner: CHAT_FALLBACK_BANNERS[code] });
    const cases: {
      status: number;
      code: string;
      details: Record<string, unknown>;
      message: string;
      removed: boolean;
      outcome: unknown;
    }[] = [
      { status: 503, code: "ai_unavailable", details: { fallback: "form" }, message: "boom", removed: false, outcome: fallback("ai_unavailable") },
      { status: 403, code: "ai_not_consented", details: { fallback: "form" }, message: "boom", removed: true, outcome: fallback("ai_not_consented") },
      { status: 429, code: "turn_budget_spent", details: { fallback: "form" }, message: "boom", removed: true, outcome: fallback("turn_budget_spent") },
      { status: 400, code: "message_too_long", details: {}, message: "Too long", removed: true, outcome: { kind: "error", message: "Too long" } },
      { status: 500, code: "server_error", details: {}, message: "boom", removed: false, outcome: { kind: "error", message: "boom" } },
    ];
    for (const entry of cases) {
      installFetch();
      const harness = setup();
      await settleOpen(harness);
      sendHandler = async () => failResponse(entry.status, entry.code, entry.details, entry.message);
      const outcome = await resolveTurn(harness, (chat) => chat.send("hello"));
      expect(outcome, entry.code).toEqual(entry.outcome);
      expect(respondents(harness), entry.code).toBe(entry.removed ? 0 : 1);
      if ((entry.outcome as { kind: string }).kind === "fallback") {
        expect(harness.onLeave, entry.code).toHaveBeenCalledTimes(1);
        expect(harness.onLeave, entry.code).toHaveBeenCalledWith(entry.outcome);
      } else {
        expect(harness.onLeave, entry.code).not.toHaveBeenCalled();
      }
      expect(harness.onTurnEnd, entry.code).not.toHaveBeenCalled();
      harness.unmount();
    }

    installFetch();
    const thrown = setup();
    await settleOpen(thrown);
    sendHandler = async () => {
      throw new TypeError("Failed to fetch");
    };
    const outcome = await resolveTurn(thrown, (chat) => chat.send("hello"));
    expect(outcome).toEqual({ kind: "error", message: CONNECTION_TEXT });
    expect(respondents(thrown)).toBe(1);
    expect(thrown.onLeave).not.toHaveBeenCalled();
    expect(thrown.onTurnEnd).not.toHaveBeenCalled();
  });

  it("case 7: 401 reloads, 409 leaves for the form, 429 turn_rate_exceeded is retry with its delay", async () => {
    installFetch();
    const reloaded = setup();
    await settleOpen(reloaded);
    sendHandler = async () => failResponse(401, "session_required");
    const reload = await resolveTurn(reloaded, (chat) => chat.send("hello"));
    expect(reload).toEqual({ kind: "reload", status: 401 });
    expect(reloaded.onTurnEnd).toHaveBeenCalledTimes(1);

    installFetch();
    const left = setup();
    await settleOpen(left);
    sendHandler = async () => failResponse(409, "nothing_remaining");
    const form = await resolveTurn(left, (chat) => chat.send("hello"));
    expect(form).toEqual({ kind: "form", code: "nothing_remaining" });
    expect(left.onLeave).toHaveBeenCalledWith({ kind: "form", code: "nothing_remaining" });

    installFetch();
    const limited = setup();
    await settleOpen(limited);
    sendHandler = async () => failResponse(
      429, "turn_rate_exceeded", { retryAfterSec: 12 }, "Too many messages; wait a moment",
    );
    const retry = await resolveTurn(limited, (chat) => chat.send("hello"));
    expect(retry).toEqual({
      kind: "retry", message: "Too many messages; wait a moment", retryAfterSec: 12,
    });
    expect(respondents(limited)).toBe(0);
  });

  it("case 8: a send while the mount open is pending is busy without a request, then recovers", async () => {
    installFetch();
    const gate = deferred<Response>();
    openHandler = () => gate.promise;
    const harness = setup();
    await waitFor(() => expect(calls).toHaveLength(1));

    const busy = await resolveTurn(harness, (chat) => chat.send("two"));
    expect(busy).toEqual({ kind: "error", message: BUSY_TEXT });
    expect(calls).toHaveLength(1);
    expect(harness.result.current.turns).toHaveLength(0);

    await act(async () => {
      gate.resolve(replyResponse());
    });
    await settleOpen(harness);

    sendHandler = async () => failResponse(400, "message_too_long", {}, "Too long");
    const third = await resolveTurn(harness, (chat) => chat.send("three"));
    expect(calls).toHaveLength(2);
    expect(calls[1]?.body).toBe('{"text":"three"}');
    expect(third).toEqual({ kind: "error", message: "Too long" });
  });

  it("case 9: unmounting during a request aborts it and sets no state", async () => {
    installFetch();
    const harness = setup();
    await settleOpen(harness);
    const gate = deferred<Response>();
    sendHandler = () => gate.promise;
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    let pending: Promise<ChatOutcome | null> = Promise.resolve(null);
    await act(async () => {
      pending = harness.result.current.send("hello");
    });
    expect(calls).toHaveLength(2);
    harness.unmount();
    expect(calls[1]?.init?.signal?.aborted).toBe(true);

    let outcome: ChatOutcome | null = { kind: "error", message: "not resolved" };
    await act(async () => {
      gate.resolve(replyResponse(NEXT_REPLY));
      outcome = await pending;
    });
    expect(outcome).toBeNull();
    expect(harness.onTurnEnd).not.toHaveBeenCalled();
    expect(harness.onLeave).not.toHaveBeenCalled();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it("case 10 (Claim <-> Effect): no outcome the hook resolves claims an answer was saved", async () => {
    const texts: string[] = [];

    installFetch();
    const failed = setup();
    await settleOpen(failed);
    sendHandler = async () => failResponse(400, "message_too_long", {}, "Too long");
    texts.push(outcomeText(await resolveTurn(failed, (chat) => chat.send("hello"))));

    installFetch();
    const offline = setup();
    await settleOpen(offline);
    sendHandler = async () => {
      throw new TypeError("Failed to fetch");
    };
    texts.push(outcomeText(await resolveTurn(offline, (chat) => chat.send("hello"))));

    installFetch();
    const malformed = setup();
    await settleOpen(malformed);
    sendHandler = async () => malformedResponse("nope");
    texts.push(outcomeText(await resolveTurn(malformed, (chat) => chat.send("hello"))));

    expect(texts).toEqual([
      "Too long",
      CONNECTION_TEXT,
      `${EMPTY_REPLY.code} ${EMPTY_REPLY.banner}`,
    ]);
    for (const text of texts) expect(text).not.toMatch(/saved|recorded your|stored/i);
  });

  it("case 11 (S3-D6): the connection message matches the request library's transport message", async () => {
    installFetch();
    const harness = setup();
    await settleOpen(harness);
    sendHandler = async () => {
      throw new TypeError("Failed to fetch");
    };

    const hookOutcome = await resolveTurn(harness, (chat) => chat.send("hello"));
    expect(hookOutcome).toEqual({ kind: "error", message: CONNECTION_TEXT });

    const libraryCall = await sendInterviewRequest(meRequest());
    expect(libraryCall.ok).toBe(false);
    if (!libraryCall.ok) expect(libraryCall.message).toBe(CONNECTION_TEXT);
  });
});
