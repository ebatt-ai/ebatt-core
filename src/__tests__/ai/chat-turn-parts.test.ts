/**
 * EBATT-536 Sprint 1 (#1123): the write-side turn shape, proven against the
 * REAL ai@6.0.69 streamText. This suite must NOT vi.mock("ai"): an SDK upgrade
 * that changes the onFinish premise (final-step toolCalls + all `steps`) has
 * to fail here loudly, not pass against a stub.
 * Sprint 3: the resume read side (assistantRowParts / indexToolResults) is
 * proven equal to the parts the live UI stream produced.
 */
import { describe, expect, it } from "vitest";
import {
  convertToModelMessages, readUIMessageStream, streamText, stepCountIs, tool,
  type StreamTextOnFinishCallback, type UIMessage,
} from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";

import {
  assistantRowParts,
  collectTurnParts,
  indexToolResults,
  persistAssistantTurn,
  type AppendTurn,
  type PersistableTurn,
} from "@/lib/ai/chat-turn-parts";
import type { AiMessageRow, AiThreadRow } from "@/lib/ai/chat-store";

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P : never;

/** The route's tool, stubbed: only `execute` varies per case. Return type is
 *  inferred on purpose — FinishEvent derives the typed tool set from it. */
function projectTools(execute: () => Promise<unknown>) {
  return { interpretProjectDocument: tool({ inputSchema: z.object({ uploadId: z.string() }), execute }) };
}
type FinishEvent = Parameters<StreamTextOnFinishCallback<ReturnType<typeof projectTools>>>[0];
type StepContent = Parameters<typeof collectTurnParts>[0][number]["content"];

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

/** Minimal interpretProjectDocument output the card keys off (Sprint 3 parity reuses it). */
const EXTRACTION = { status: "review", gapAnalysis: { canStartWorkflow: true } };

const PROSE_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "b" },
  { type: "text-delta", id: "b", delta: "Here is the analysis." },
  { type: "text-end", id: "b" },
  { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
];

/** Step 1: prose + a tool call. Step 2: prose only — the shape of every audited tool turn. */
const TOOL_STEP: StreamPart[] = [
  { type: "stream-start", warnings: [] },
  { type: "text-start", id: "a" },
  { type: "text-delta", id: "a", delta: "Reading the spec." },
  { type: "text-end", id: "a" },
  { type: "tool-call", toolCallId: "call-1", toolName: "interpretProjectDocument",
    input: JSON.stringify({ uploadId: "up-1" }) },
  { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
];

function scriptedModel(steps: StreamPart[][]): MockLanguageModelV3 {
  let call = 0;
  // Function form ON PURPOSE: the array form returns doStream[calls.length]
  // AFTER recording the call (ai/dist/test/index.mjs:82-90), so it starts at [1].
  return new MockLanguageModelV3({
    doStream: async () => ({ stream: convertArrayToReadableStream(steps[call++]) }),
  });
}

async function runTurn(
  execute: () => Promise<unknown>,
  steps: StreamPart[][] = [TOOL_STEP, PROSE_STEP],
): Promise<FinishEvent> {
  let resolve!: (e: FinishEvent) => void;
  const finished = new Promise<FinishEvent>((r) => (resolve = r));
  const result = streamText({
    model: scriptedModel(steps),
    prompt: "Analyse the uploaded spec.",
    stopWhen: stepCountIs(10),
    tools: projectTools(execute),
    onFinish: (e) => resolve(e),
  });
  await result.consumeStream();
  return finished;
}

describe("collectTurnParts against the real ai streamText", () => {
  it("should see an empty final-step toolCalls but both steps (SDK onFinish premise changed? re-check collectTurnParts)", async () => {
    const event = await runTurn(async () => EXTRACTION);
    expect(event.toolCalls).toHaveLength(0);
    expect(event.steps).toHaveLength(2);
  });

  it("should keep prose from every step, the tool call, and its result", async () => {
    const event = await runTurn(async () => EXTRACTION);
    const turn = collectTurnParts(event.steps, event.text);
    expect(turn.content).toEqual([
      { type: "step-start" },
      { type: "text", text: "Reading the spec." },
      { type: "tool-call", toolCallId: "call-1", toolName: "interpretProjectDocument", input: { uploadId: "up-1" } },
      { type: "step-start" },
      { type: "text", text: "Here is the analysis." },
    ]);
    expect(turn.toolCalls).toHaveLength(1);
    expect(turn.toolResults).toHaveLength(1);
    expect(turn.toolResults[0]).toMatchObject({ type: "tool-result", toolCallId: "call-1" });
    expect(turn.toolResults[0]).toHaveProperty("output", EXTRACTION);
  });

  it("should record a throwing tool as tool-error with the Error message", async () => {
    const event = await runTurn(async () => {
      throw new Error("R2 unavailable");
    });
    const turn = collectTurnParts(event.steps, event.text);
    expect(turn.toolResults).toHaveLength(1);
    expect(turn.toolResults[0]).toMatchObject({ type: "tool-error", toolCallId: "call-1", errorText: "R2 unavailable" });
    expect(turn.toolResults[0]).not.toHaveProperty("output");
    expect(turn.content).toContainEqual(expect.objectContaining({ type: "tool-call", toolCallId: "call-1" }));
  });

  it("should store a prose-only turn as the plain string equal to event.text", async () => {
    const event = await runTurn(async () => EXTRACTION, [PROSE_STEP]);
    const turn = collectTurnParts(event.steps, event.text);
    expect(turn).toEqual({ content: event.text, toolCalls: [], toolResults: [] });
    expect(turn.content).toBe("Here is the analysis.");
  });

  it("should fall back to the given text when there are no steps", () => {
    expect(collectTurnParts([], "reply")).toEqual({ content: "reply", toolCalls: [], toolResults: [] });
  });

  it("should skip preliminary tool results and keep the final one", () => {
    const content: StepContent = [
      { type: "tool-call", toolCallId: "c1", toolName: "t", input: {} },
      { type: "tool-result", toolCallId: "c1", toolName: "t", input: {}, output: "partial", preliminary: true },
      { type: "tool-result", toolCallId: "c1", toolName: "t", input: {}, output: "final" },
    ];
    const turn = collectTurnParts([{ content }], "");
    expect(turn.toolResults).toEqual([
      { type: "tool-result", toolCallId: "c1", toolName: "t", input: {}, output: "final" },
    ]);
  });
});

describe("persistAssistantTurn", () => {
  const THREAD = { id: "th1", total_turns: 4 } as AiThreadRow;

  function capturingAppend(): { append: AppendTurn; calls: Parameters<AppendTurn>[] } {
    const calls: Parameters<AppendTurn>[] = [];
    const append: AppendTurn = async (thread, message, options) => {
      calls.push([thread, message, options]);
      return { id: `row-${calls.length}`, turn_index: thread.total_turns + 1 } as AiMessageRow;
    };
    return { append, calls };
  }

  it("should write the assistant row with the id, then one tool row per result carrying turn_index forward", async () => {
    const turn: PersistableTurn = {
      content: [{ type: "step-start" }],
      toolCalls: [
        { type: "tool-call", toolCallId: "c1", toolName: "t", input: {} },
        { type: "tool-call", toolCallId: "c2", toolName: "t", input: {} },
      ],
      toolResults: [
        { type: "tool-result", toolCallId: "c1", toolName: "t", input: {}, output: EXTRACTION },
        { type: "tool-error", toolCallId: "c2", toolName: "t", input: {}, errorText: "boom" },
      ],
    };
    const { append, calls } = capturingAppend();
    await persistAssistantTurn(append, THREAD, turn, "model-x", "a1");

    expect(calls.map(([, , o]) => o.role)).toEqual(["assistant", "tool", "tool"]);
    expect(calls[0][2]).toMatchObject({ id: "a1", modelId: "model-x" });
    expect(JSON.parse(calls[0][2].toolCallsJson ?? "null")).toEqual(turn.toolCalls);
    expect(calls[1][2]).not.toHaveProperty("id");
    expect(calls[2][2]).not.toHaveProperty("id");
    expect(calls.map(([t]) => t.total_turns)).toEqual([4, 5, 6]);
    expect(JSON.parse(calls[1][2].toolResultsJson ?? "null")).toEqual(turn.toolResults[0]);
    expect(JSON.parse(calls[2][2].toolResultsJson ?? "null")).toEqual(turn.toolResults[1]);
    expect(calls[1][1]).toEqual({ role: "tool", content: [turn.toolResults[0]] });
  });

  it("should leave toolCallsJson undefined and pass no id for a no-tool turn with a null message id", async () => {
    const { append, calls } = capturingAppend();
    await persistAssistantTurn(append, THREAD, { content: "hi", toolCalls: [], toolResults: [] }, "model-x", null);
    expect(calls).toHaveLength(1);
    expect(calls[0][2].toolCallsJson).toBeUndefined();
    expect(calls[0][2]).not.toHaveProperty("id");
    expect(calls[0][1]).toEqual({ role: "assistant", content: "hi" });
  });
});

describe("assistantRowParts / indexToolResults (resume rebuild)", () => {
  const RESUME_THREAD = { id: "th1", total_turns: 0 } as AiThreadRow;
  const CALL = { type: "tool-call", toolCallId: "c1", toolName: "interpretProjectDocument", input: { uploadId: "u" } };

  /** Mirrors appendTurn's binds (chat-store.ts:114-119). */
  function captureAppend(rows: AiMessageRow[]): AppendTurn {
    return async (thread, message, options) => {
      const row: AiMessageRow = {
        id: options.id ?? `row-${rows.length + 1}`, thread_id: thread.id, turn_index: thread.total_turns + 1,
        role: options.role, content_json: JSON.stringify(message.content),
        tool_calls_json: options.toolCallsJson ?? null, tool_results_json: options.toolResultsJson ?? null,
        model_id: options.modelId ?? null, created_at: 0,
      };
      rows.push(row);
      return row;
    };
  }

  function row(over: Partial<AiMessageRow>): AiMessageRow {
    return { id: "r", thread_id: "th1", turn_index: 1, role: "tool", content_json: "[]",
      tool_calls_json: null, tool_results_json: null, model_id: null, created_at: 0, ...over };
  }

  it("should rebuild the parts the live UI stream produced, and the same model history", async () => {
    let resolve!: (e: FinishEvent) => void;
    const finished = new Promise<FinishEvent>((r) => (resolve = r));
    const result = streamText({
      model: scriptedModel([TOOL_STEP, PROSE_STEP]),
      prompt: "Analyse the uploaded spec.",
      stopWhen: stepCountIs(10),
      tools: projectTools(async () => EXTRACTION),
      onFinish: (e) => resolve(e),
    });
    let live: UIMessage | undefined;
    for await (const m of readUIMessageStream({ stream: result.toUIMessageStream() })) live = m;
    const event = await finished;

    const rows: AiMessageRow[] = [];
    await persistAssistantTurn(captureAppend(rows), RESUME_THREAD, collectTurnParts(event.steps, event.text), "m", "a1");
    const rebuilt = assistantRowParts(rows[0].content_json, indexToolResults(rows));

    // Projection: live parts carry undefined title/rawInput/providerExecuted and a text `state`.
    const view = (p: Record<string, unknown>): Record<string, unknown> =>
      p.type === "text" ? { type: p.type, text: p.text }
      : p.type === "step-start" ? { type: p.type }
      : { type: p.type, toolCallId: p.toolCallId, state: p.state, input: p.input, output: p.output };
    const rebuiltView = rebuilt.map((p) => view(p as Record<string, unknown>));
    expect(rebuiltView).toEqual(live!.parts.map((p) => view(p as Record<string, unknown>)));
    expect(rebuiltView).toEqual([
      { type: "step-start" },
      { type: "text", text: "Reading the spec." },
      { type: "tool-interpretProjectDocument", toolCallId: "call-1", state: "output-available",
        input: { uploadId: "up-1" }, output: EXTRACTION },
      { type: "step-start" },
      { type: "text", text: "Here is the analysis." },
    ]);

    // Same options as chat/route.ts:241-243 (no `tools`): the next request's history after a reload.
    const history = await convertToModelMessages([{ role: "assistant", parts: rebuilt }],
      { ignoreIncompleteToolCalls: true });
    expect(history.map((m) => m.role)).toEqual(["assistant", "tool", "assistant"]);
    expect(history[1].content).toContainEqual(expect.objectContaining({ toolCallId: "call-1" }));
  });

  it("should rebuild a legacy string row as exactly the pre-EBATT-536 text part", () => {
    expect(assistantRowParts('"hello"', new Map())).toEqual([{ type: "text", text: "hello" }]);
  });

  it("should drop a tool call with no persisted outcome and keep the prose around it", () => {
    const content = JSON.stringify([{ type: "step-start" }, { type: "text", text: "A" }, CALL, { type: "text", text: "B" }]);
    const parts = assistantRowParts(content, new Map());
    expect(parts).toEqual([{ type: "step-start" }, { type: "text", text: "A" }, { type: "text", text: "B" }]);
    expect(parts.some((p) => p.type.startsWith("tool-"))).toBe(false);
  });

  it("should rebuild a tool-error outcome as output-error with its errorText and no output", () => {
    const results = new Map([["c1", { type: "tool-error" as const, toolCallId: "c1",
      toolName: "interpretProjectDocument", input: { uploadId: "u" }, errorText: "R2 unavailable" }]]);
    const tool = assistantRowParts(JSON.stringify([CALL]), results)[0];
    expect(tool).toMatchObject({ type: "tool-interpretProjectDocument", state: "output-error", errorText: "R2 unavailable" });
    expect(tool).not.toHaveProperty("output");
  });

  it("should never return [] when only step-start parts survive", () => {
    expect(assistantRowParts('[{"type":"step-start"}]', new Map())).toEqual([{ type: "text", text: "" }]);
  });

  it("should drop only the malformed tool_results_json entry, without throwing", () => {
    const good = { type: "tool-result", toolCallId: "c2", toolName: "interpretProjectDocument", input: {}, output: EXTRACTION };
    const results = indexToolResults([
      row({ tool_results_json: "{not json" }),
      row({ tool_results_json: JSON.stringify(good) }),
    ]);
    expect([...results.keys()]).toEqual(["c2"]);
    const parts = assistantRowParts(JSON.stringify([CALL, { ...CALL, toolCallId: "c2" }]), results);
    expect(parts).toHaveLength(1);
    expect(parts[0]).toMatchObject({ toolCallId: "c2", state: "output-available" });
  });
});
