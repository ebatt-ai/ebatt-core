/**
 * EBATT-789 (A3): what the real AI SDK does when the chat response is cancelled mid-stream (a
 * closed tab). A response whose only reader is cancelled mid-stream never runs `onFinish`: the SDK
 * keeps an unread tee branch, so the model stream is neither read nor cancelled and the pipeline
 * stalls. The chat route stores the assistant turn only in `onFinish`, so the stored thread ends on
 * the user's turn, which is why the Assistants mark an unanswered turn.
 *
 * No vi.mock("ai"): an SDK upgrade that changes this behaviour fails here.
 *
 * If this test fails (onFinish runs although nothing reads the stream to its end), the Builder
 * stops and reports; the test is not edited to pass.
 */
import { describe, expect, it, vi } from "vitest";
import { streamText } from "ai";
import { MockLanguageModelV3 } from "ai/test";

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;

/** Gated deltas after "Hello": enough that the stream's internal buffers cannot absorb the tail. */
const TAIL_DELTAS = 200;
/** Timer turns `settle()` waits, so a flush that is going to run has run. */
const SETTLE_ROUNDS = 5;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 2, text: 2, reasoning: 0 },
};

/** A model whose stream sends "Hello" and then waits for `release()` before the tail and finish. */
function gatedModel(): { model: MockLanguageModelV3; release: () => void } {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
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
      await gate;
      tail.forEach((p) => controller.enqueue(p));
      controller.close();
    },
  });
  return { model: new MockLanguageModelV3({ doStream: async () => ({ stream }) }), release };
}

/** Reads the UI response until its first text delta arrives, then cancels it (a closed tab). */
async function readUntilTextThenCancel(res: Response): Promise<void> {
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let seen = "";
  while (!seen.includes("Hello")) {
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

describe("chat reply after a disconnect (EBATT-789)", () => {
  it("should skip onFinish when the only reader of the stream is cancelled mid-stream", async () => {
    const { model, release } = gatedModel();
    const onFinish = vi.fn();
    const result = streamText({ model, prompt: "q", onFinish, onError: () => {} });
    await readUntilTextThenCancel(result.toUIMessageStreamResponse());
    release();
    await settle();
    expect(onFinish).not.toHaveBeenCalled();
  });
});
