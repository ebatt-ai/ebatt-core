/**
 * EBATT-949 Sprint 2: the refusal transform proven against the REAL `ai`
 * streamText. This suite must NOT vi.mock("ai"): the premise that a transform
 * runs upstream of the SDK's event processor (so the UI stream and `onFinish`'s
 * `event.text` see the injected line) has to fail loudly when an SDK upgrade
 * breaks it. The route does not persist a refusal (amendment 2).
 */
import { describe, expect, it } from "vitest";
import { streamText, type StreamTextOnFinishCallback, type TextStreamPart, type ToolSet } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";

import { REFUSAL_LINE, createRefusalTransform } from "@/lib/ai/refusal";

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P
  : never;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

function proseStep(id: string, text: string, finish: StreamPart[] = []): StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id },
    { type: "text-delta", id, delta: text },
    { type: "text-end", id },
    ...finish,
  ];
}

/** A finish that a provider reports as a refusal, optionally with a classifier category. */
function refusalFinish(category?: string): StreamPart[] {
  return [
    {
      type: "finish",
      finishReason: { unified: "content-filter", raw: "refusal" },
      usage: USAGE,
      providerMetadata: {
        anthropic: { stopDetails: { type: "refusal", ...(category ? { category } : {}) } },
      },
    },
  ];
}

function stopFinish(): StreamPart[] {
  return [{ type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE }];
}

function scriptedModel(steps: StreamPart[][]): MockLanguageModelV3 {
  let call = 0;
  // Function form ON PURPOSE: the array form records the call before indexing,
  // so it would start at steps[1] (ai/dist/test/index.mjs).
  return new MockLanguageModelV3({
    doStream: async () => ({ stream: convertArrayToReadableStream(steps[call++]) }),
  });
}

type FinishEvent = Parameters<StreamTextOnFinishCallback<ToolSet>>[0];

async function runTurn(steps: StreamPart[][]): Promise<{
  parts: TextStreamPart<ToolSet>[];
  event: FinishEvent;
  logs: Record<string, unknown>[];
}> {
  const model = scriptedModel(steps);
  const logs: Record<string, unknown>[] = [];
  let resolve!: (event: FinishEvent) => void;
  const finished = new Promise<FinishEvent>((r) => (resolve = r));
  const result = streamText({
    model,
    prompt: "Hello.",
    experimental_transform: createRefusalTransform({
      requestId: "request-1",
      threadId: "thread-1",
      modelId: "mock-model",
      log: (line) => logs.push(line),
    }),
    onFinish: (event) => resolve(event),
  });
  const parts: TextStreamPart<ToolSet>[] = [];
  for await (const part of result.fullStream) parts.push(part);
  return { parts, event: await finished, logs };
}

function releasedText(parts: TextStreamPart<ToolSet>[]): string {
  return parts
    .filter((part): part is Extract<TextStreamPart<ToolSet>, { type: "text-delta" }> => part.type === "text-delta")
    .map((part) => part.text)
    .join("");
}

describe("refusal transform against the real streamText", () => {
  it("should inject the refusal line as text and reach onFinish when a content-filter produced no text", async () => {
    const { parts, event, logs } = await runTurn([refusalFinish("refusal")]);

    expect(releasedText(parts)).toBe(REFUSAL_LINE);
    expect(event.text).toBe(REFUSAL_LINE);
    expect(logs).toHaveLength(1);
    expect(logs[0]).toEqual({
      event: "ai_chat_refusal",
      requestId: "request-1",
      threadId: "thread-1",
      modelId: "mock-model",
      category: "refusal",
      rawFinishReason: "refusal",
    });
  });

  it("should log a null category and the raw reason when the refusal carries no stop details", async () => {
    const { logs } = await runTurn([[{ type: "stream-start", warnings: [] }, ...refusalFinish()]]);

    expect(logs).toEqual([
      {
        event: "ai_chat_refusal",
        requestId: "request-1",
        threadId: "thread-1",
        modelId: "mock-model",
        category: null,
        rawFinishReason: "refusal",
      },
    ]);
  });

  it("should inject nothing on a stop finish with no text", async () => {
    const { parts, event, logs } = await runTurn([[{ type: "stream-start", warnings: [] }, ...stopFinish()]]);

    expect(releasedText(parts)).toBe("");
    expect(event.text).toBe("");
    expect(logs).toHaveLength(0);
  });

  it("should inject nothing when a content-filter follows real text", async () => {
    const { parts, event, logs } = await runTurn([
      proseStep("a", "Here is the answer.", refusalFinish("cyber")),
    ]);

    expect(releasedText(parts)).toBe("Here is the answer.");
    expect(event.text).toBe("Here is the answer.");
    expect(logs).toHaveLength(0);
  });

  it("should emit text-start, text-delta, text-end before the unchanged finish-step", async () => {
    const { parts } = await runTurn([refusalFinish("refusal")]);

    const startIndex = parts.findIndex((part) => part.type === "text-start" && part.id === "refusal-1");
    const deltaIndex = parts.findIndex((part) => part.type === "text-delta" && part.text === REFUSAL_LINE);
    const endIndex = parts.findIndex((part) => part.type === "text-end" && part.id === "refusal-1");
    const finishIndex = parts.findIndex((part) => part.type === "finish-step");

    expect(startIndex).toBeGreaterThanOrEqual(0);
    expect(deltaIndex).toBe(startIndex + 1);
    expect(endIndex).toBe(deltaIndex + 1);
    expect(finishIndex).toBeGreaterThan(endIndex);
    const finish = parts[finishIndex] as Extract<TextStreamPart<ToolSet>, { type: "finish-step" }>;
    expect(finish.finishReason).toBe("content-filter");
    expect(finish.rawFinishReason).toBe("refusal");
  });
});
