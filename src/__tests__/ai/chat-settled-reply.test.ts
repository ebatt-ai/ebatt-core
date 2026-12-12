/**
 * EBATT-792 Sprint 2 (amendment 1) — what the REAL AI SDK does with `streamText`'s stream-level
 * `onError` versus `toUIMessageStreamResponse`'s `onError` in the three ways a reply can end.
 *
 * Decision S1 hangs the pending-unit release off `streamText({ onError })`, never off the UI mapper,
 * because a tool whose `execute` throws is a `tool-error` part the reply survives. This suite is the
 * arbiter: no `vi.mock("ai")`, an SDK upgrade that changes the routing fails here.
 *
 * Proves: (1) a cancelled reader calls neither error callback nor `onFinish`; (2) a throwing
 * `doStream` calls both error callbacks once, and the stream-level one carries `statusCode: 401`;
 * (3) a throwing tool neither reaches streamText.onError nor the UI onError while the reply
 * continues (Amendment 1's observed fact) and `onFinish` still runs with two steps; (4) a cancel
 * after that tool-error frame runs nothing, so with the route wiring nothing releases the unit.
 *
 * If case 3 shows the SDK calling either callback for a tool error, the Builder stops and reports
 * (F-S1): the release mechanism, not the test, would be wrong.
 */
import { describe, expect, it, vi } from "vitest";
import { APICallError, streamText, stepCountIs, tool } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};

/** Gated deltas after "Hello": enough that the stream's internal buffers cannot absorb the tail. */
const TAIL_DELTAS = 200;
/** Timer turns `settle()` waits, so a flush that is going to run has run. */
const SETTLE_ROUNDS = 5;

const PROSE_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "b" },
  { type: "text-delta", id: "b", delta: "The tool failed, carrying on." },
  { type: "text-end", id: "b" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
];

/** Step 1: a call to the tool whose `execute` throws. */
const TOOL_CALL_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "tool-call", toolCallId: "call-792", toolName: "riskyTool", input: JSON.stringify({}) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
];

interface Deferred { promise: Promise<void>; release: () => void }
function deferred(): Deferred {
  let release!: () => void;
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

/** A model whose first step is the tool call and whose second step stalls until `release()`. */
function toolThenGatedModel(gate: Deferred): MockLanguageModelV3 {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      const index = call++;
      if (index === 0) return { stream: convertArrayToReadableStream(TOOL_CALL_STEP) };
      const head: StreamPart[] = [
        { type: "stream-start", warnings: [] },
        { type: "text-start", id: "b" },
        { type: "text-delta", id: "b", delta: "The tool failed, " },
      ];
      const tail: StreamPart[] = [
        ...Array.from({ length: TAIL_DELTAS }, (): StreamPart => ({ type: "text-delta", id: "b", delta: " w" })),
        { type: "text-end", id: "b" },
        { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
      ];
      const stream = new ReadableStream<StreamPart>({
        start(controller) { head.forEach((p) => controller.enqueue(p)); },
        async pull(controller) {
          await gate.promise;
          tail.forEach((p) => controller.enqueue(p));
          controller.close();
        },
      });
      return { stream };
    },
  });
}

/** A model whose stream sends "Hello" and then waits for `release()` before the tail and finish. */
function gatedModel(): { model: MockLanguageModelV3; release: () => void } {
  const gate = deferred();
  const head: StreamPart[] = [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id: "t" },
    { type: "text-delta", id: "t", delta: "Hello" },
  ];
  const tail: StreamPart[] = [
    ...Array.from({ length: TAIL_DELTAS }, (): StreamPart => ({ type: "text-delta", id: "t", delta: " w" })),
    { type: "text-end", id: "t" },
    { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
  ];
  const stream = new ReadableStream<StreamPart>({
    start(controller) { head.forEach((p) => controller.enqueue(p)); },
    async pull(controller) {
      await gate.promise;
      tail.forEach((p) => controller.enqueue(p));
      controller.close();
    },
  });
  return { model: new MockLanguageModelV3({ doStream: async () => ({ stream }) }), release: gate.release };
}

const riskyTool = tool({
  inputSchema: z.object({}),
  execute: async (): Promise<unknown> => {
    throw new Error("tool down");
  },
});

/** Reads the UI response until `needle` appears, then cancels it. */
async function readUntilThenCancel(res: Response, needle: string): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes(needle)) {
    const { value, done } = await reader.read();
    if (done) break;
    seen += decoder.decode(value, { stream: true });
  }
  await reader.cancel();
}

/** Lets queued microtasks and timers run, so a flush that is going to run has run. */
async function settle(): Promise<void> {
  for (let i = 0; i < SETTLE_ROUNDS; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("EBATT-792 Sprint 2 — real SDK settle callbacks", () => {
  it("case 1: a cancelled reader runs neither streamText.onError nor the UI onError nor onFinish", async () => {
    const { model, release } = gatedModel();
    const onError = vi.fn();
    const uiOnError = vi.fn((error: unknown) => `ui: ${String((error as { message?: unknown }).message)}`);
    const onFinish = vi.fn();
    const result = streamText({ model, prompt: "q", onError, onFinish });

    await readUntilThenCancel(result.toUIMessageStreamResponse({ onError: uiOnError }), "Hello");
    release();
    await settle();

    expect(onError).not.toHaveBeenCalled();
    expect(uiOnError).not.toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
  });

  it("case 2: a throwing doStream calls both error callbacks once, stream-level with statusCode 401", async () => {
    const model = new MockLanguageModelV3({
      doStream: async () => {
        throw new APICallError({
          message: "unauthorized",
          url: "https://api.anthropic.com/v1/messages",
          requestBodyValues: {},
          statusCode: 401,
          isRetryable: false,
        });
      },
    });
    const onError = vi.fn();
    const uiOnError = vi.fn((error: unknown) => `ui: ${String((error as { message?: unknown }).message)}`);
    const result = streamText({ model, prompt: "q", onError });

    const body = await result.toUIMessageStreamResponse({ onError: uiOnError }).text();

    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0]).toMatchObject({ error: { statusCode: 401 } });
    expect(uiOnError).toHaveBeenCalledTimes(1);
    expect(body).toContain("ui: unauthorized");
  });

  it("case 3: a throwing tool neither reaches streamText.onError nor the UI onError while the reply continues", async () => {
    const model = new MockLanguageModelV3({
      doStream: (() => {
        let call = 0;
        return async () => ({ stream: convertArrayToReadableStream([TOOL_CALL_STEP, PROSE_STEP][call++]) });
      })(),
    });
    const onError = vi.fn();
    const uiOnError = vi.fn(() => "ui-error");
    const onFinish = vi.fn();
    const result = streamText({
      model,
      prompt: "q",
      tools: { riskyTool },
      stopWhen: stepCountIs(2),
      onError,
      onFinish,
    });

    // `redactToolErrors: false` is the route's setting: a tool-error part then uses the SDK's own
    // text mapper, never the UI onError (the default, true, would route it to the UI onError).
    const body = await result
      .toUIMessageStreamResponse({ onError: uiOnError, redactToolErrors: false })
      .text();

    expect(body).toContain("tool-output-error");
    expect(onError).not.toHaveBeenCalled();
    expect(uiOnError).not.toHaveBeenCalled();
    expect(onFinish).toHaveBeenCalledTimes(1);
    expect(onFinish.mock.calls[0][0].steps).toHaveLength(2);
  });

  it("case 4: a cancel after the tool-error frame runs no callback, so nothing can release the unit", async () => {
    const gate = deferred();
    const model = toolThenGatedModel(gate);
    const onError = vi.fn();
    const uiOnError = vi.fn(() => "ui-error");
    const onFinish = vi.fn();
    const result = streamText({
      model,
      prompt: "q",
      tools: { riskyTool },
      stopWhen: stepCountIs(2),
      onError,
      onFinish,
    });

    await readUntilThenCancel(
      result.toUIMessageStreamResponse({ onError: uiOnError, redactToolErrors: false }),
      "tool-output-error",
    );
    gate.release();
    await settle();

    expect(onError).not.toHaveBeenCalled();
    expect(uiOnError).not.toHaveBeenCalled();
    expect(onFinish).not.toHaveBeenCalled();
  });
});
