/**
 * EBATT-924 Sprint 4: the reply-check transform proven against the REAL
 * ai streamText. This suite must NOT vi.mock("ai"): the premise that a
 * transform runs upstream of the SDK's eventProcessor (so onFinish's text,
 * collectTurnParts and the persisted row see the corrected reply) has to fail
 * loudly when an SDK upgrade breaks it. The repair call is injected, so no
 * model or network is used.
 */
import { describe, expect, it } from "vitest";
import { streamText, stepCountIs, tool, type StreamTextOnFinishCallback, type TextStreamPart } from "ai";
import { MockLanguageModelV3, convertArrayToReadableStream } from "ai/test";
import { z } from "zod";

import { collectTurnParts } from "@/lib/ai/chat-turn-parts";
import { checkReply } from "@/lib/ai/reply-check/check";
import {
  createReplyCheckTransform,
  lastUserText,
  repairReply,
  replaceOffendingParagraphs,
  type ReplyCheckTransformOptions,
} from "@/lib/ai/reply-check/transform";
import { FAST_MODEL } from "@/lib/ai/provider";
import { REPLY_FALLBACK_SENTENCES, type ReplyCheckRecord, type ReplyCheckToolResult, type ReplyViolation } from "@/lib/ai/reply-check/types";

type StreamPart = Awaited<ReturnType<MockLanguageModelV3["doStream"]>>["stream"] extends ReadableStream<infer P>
  ? P
  : never;

const USAGE = {
  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

const EXCLUDED_OUTPUT = { excluded: { modelNames: ["TS-LFP300AHA"] } };
const EXCLUDED_FALLBACK = "The selection engine did not qualify that battery; see the excluded list.";

function proseStep(id: string, text: string): StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id },
    { type: "text-delta", id, delta: text },
    { type: "text-end", id },
    { type: "finish", finishReason: { unified: "stop", raw: "end_turn" }, usage: USAGE },
  ];
}

function toolStep(id: string, toolName: string, input: unknown): StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "tool-call", toolCallId: id, toolName, input: JSON.stringify(input) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
  ];
}

function proseThenToolStep(id: string, text: string, toolCallId: string, toolName: string, input: unknown): StreamPart[] {
  return [
    { type: "stream-start", warnings: [] },
    { type: "text-start", id },
    { type: "text-delta", id, delta: text },
    { type: "text-end", id },
    { type: "tool-call", toolCallId, toolName, input: JSON.stringify(input) },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "tool_use" }, usage: USAGE },
  ];
}

function scriptedModel(steps: StreamPart[][]): MockLanguageModelV3 {
  let call = 0;
  // Function form ON PURPOSE: the array form records the call before indexing,
  // so it would start at steps[1] (ai/dist/test/index.mjs).
  return new MockLanguageModelV3({
    doStream: async () => ({ stream: convertArrayToReadableStream(steps[call++]) }),
  });
}

function projectTools(output: unknown) {
  return {
    lookupBatteries: tool({
      inputSchema: z.object({ query: z.string() }),
      execute: async () => output,
    }),
  };
}

type Tools = ReturnType<typeof projectTools>;
type FinishEvent = Parameters<StreamTextOnFinishCallback<Tools>>[0];
type ReleasedPart = TextStreamPart<Tools>;

interface RunOptions {
  steps: StreamPart[][];
  output?: unknown;
  repair?: (args: { text: string; violations: ReplyViolation[] }) => Promise<string>;
  check?: ReplyCheckTransformOptions["check"];
  record?: ReplyCheckRecord | null;
  seedToolResults?: ReadonlyArray<ReplyCheckToolResult>;
}

async function runTurn(options: RunOptions): Promise<{
  parts: ReleasedPart[];
  event: FinishEvent;
  logs: Record<string, unknown>[];
}> {
  const model = scriptedModel(options.steps);
  const logs: Record<string, unknown>[] = [];
  let resolve!: (event: FinishEvent) => void;
  const finished = new Promise<FinishEvent>((r) => (resolve = r));
  const result = streamText({
    model,
    prompt: "Recommend a battery.",
    tools: projectTools(options.output),
    stopWhen: stepCountIs(10),
    experimental_transform: createReplyCheckTransform({
      model,
      record: options.record ?? null,
      userText: "Recommend a battery.",
      threadId: "thread-1",
      messageId: "message-1",
      modelId: "mock-model",
      requestId: "request-1",
      seedToolResults: options.seedToolResults,
      repair: options.repair,
      check: options.check,
      log: (line) => logs.push(line),
    }),
    onFinish: (event) => resolve(event),
  });
  const parts: ReleasedPart[] = [];
  for await (const part of result.fullStream) parts.push(part);
  return { parts, event: await finished, logs };
}

function releasedText(parts: ReleasedPart[]): string {
  return parts
    .filter((part): part is Extract<ReleasedPart, { type: "text-delta" }> => part.type === "text-delta")
    .map((part) => part.text)
    .join("");
}

describe("reply-check transform against the real streamText", () => {
  it("should release a clean text part byte-identically with no log line", async () => {
    const { parts, logs } = await runTurn({ steps: [proseStep("b", "Here is the analysis.")] });
    expect(releasedText(parts)).toBe("Here is the analysis.");
    expect(logs).toHaveLength(0);
  });

  it("should release injected repaired text and persist it", async () => {
    const repaired = "No catalogue battery qualifies; see the excluded list.";
    const { parts, event, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "lithium" }), proseStep("b", "I recommend the TS-LFP300AHA.")],
      output: EXCLUDED_OUTPUT,
      repair: async () => repaired,
    });
    expect(releasedText(parts)).toBe(repaired);
    expect(event.text).toBe(repaired);
    const turn = collectTurnParts(event.steps, event.text);
    expect(turn.content).toEqual(expect.arrayContaining([{ type: "text", text: repaired }]));
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check", repaired: true, replaced: false, repairMs: expect.any(Number) }));
  });

  it("should replace only the offending paragraph and keep the clean one", async () => {
    const original = "I recommend the TS-LFP300AHA.\n\nThis paragraph is clean.";
    const expected = `${EXCLUDED_FALLBACK}\n\nThis paragraph is clean.`;
    const { parts, event, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "lithium" }), proseStep("b", original)],
      output: EXCLUDED_OUTPUT,
      repair: async () => original,
    });
    expect(releasedText(parts)).toBe(expected);
    expect(event.text).toBe(expected);
    expect(collectTurnParts(event.steps, event.text).content).toEqual(expect.arrayContaining([{ type: "text", text: expected }]));
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check", repaired: false, replaced: true }));
  });

  it("should release the fallback, not the original, when the repair throws", async () => {
    const { parts, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "lithium" }), proseStep("b", "I recommend the TS-LFP300AHA.")],
      output: EXCLUDED_OUTPUT,
      repair: async () => {
        throw new Error("repair down");
      },
    });
    expect(releasedText(parts)).toBe(EXCLUDED_FALLBACK);
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check", replaced: true, repairMs: expect.any(Number) }));
  });

  it("should release the original text and log when the check throws", async () => {
    const { parts, event, logs } = await runTurn({
      steps: [proseStep("b", "Here is the analysis.")],
      check: () => {
        throw new Error("boom");
      },
    });
    expect(releasedText(parts)).toBe("Here is the analysis.");
    expect(event.text).toBe("Here is the analysis.");
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check_error", error: "boom" }));
  });

  it("should remove IEEE 485 from a lithium turn and leave a lead-acid turn unchanged", async () => {
    const lithium = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "lithium" }), proseStep("b", "IEEE 485 (LFP-1) Sizing Result")],
      output: { lithiumSizing: { methodVersion: "LFP-1" } },
      repair: async () => "LFP-1 (eBatt method, ADR-077) Sizing Result",
    });
    expect(releasedText(lithium.parts)).not.toContain("IEEE 485");
    expect(releasedText(lithium.parts)).toContain("LFP-1 (eBatt method, ADR-077)");

    const leadAcid = await runTurn({
      steps: [toolStep("call-2", "lookupBatteries", { query: "lead" }), proseStep("b", "IEEE 485 (LFP-1) Sizing Result")],
      output: { requiredCapacityAh: 227 },
    });
    expect(releasedText(leadAcid.parts)).toBe("IEEE 485 (LFP-1) Sizing Result");
  });

  it("should treat a 2.5 kW figure as unsourced against 2000 W and leave 2000 W unchanged", async () => {
    const hit = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "load" }), proseStep("b", "The load is 2.5 kW.")],
      output: { totalLoadWatts: 2000 },
      repair: async () => "The load is 2000 W.",
    });
    expect(releasedText(hit.parts)).toBe("The load is 2000 W.");

    const clean = await runTurn({
      steps: [toolStep("call-2", "lookupBatteries", { query: "load" }), proseStep("b", "The load is 2000 W.")],
      output: { totalLoadWatts: 2000 },
    });
    expect(releasedText(clean.parts)).toBe("The load is 2000 W.");
    expect(clean.logs).toHaveLength(0);
  });

  it("should drop only the unsourced sentence from a mixed paragraph (EBATT-957)", async () => {
    const original = "The bank is 319 Ah. The room is 15 °C.";
    const expected = "The room is 15 °C.";
    const { parts, event, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "project" }), proseStep("b", original)],
      output: { temperature: 15 },
      repair: async () => original,
    });
    expect(releasedText(parts)).toBe(expected);
    expect(event.text).toBe(expected);
    expect(collectTurnParts(event.steps, event.text).content).toEqual(expect.arrayContaining([{ type: "text", text: expected }]));
    expect(releasedText(parts)).not.toContain(REPLY_FALLBACK_SENTENCES.unsourced_number);
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check", repaired: false, replaced: true }));
  });

  it("should leave a no-tool reply unchanged", async () => {
    const { parts, logs } = await runTurn({ steps: [proseStep("b", "The standard uses 1.85 V/cell")] });
    expect(releasedText(parts)).toBe("The standard uses 1.85 V/cell");
    expect(logs).toHaveLength(0);
  });

  it("should release text before a following tool call and keep tool order", async () => {
    const { parts } = await runTurn({
      steps: [
        proseThenToolStep("a", "Reading the spec.", "call-1", "lookupBatteries", { query: "x" }),
        proseStep("b", "Here is the analysis."),
      ],
      output: { ok: true },
    });
    const textIndex = parts.findIndex((part) => part.type === "text-delta" && part.text === "Reading the spec.");
    const toolIndex = parts.findIndex((part) => part.type === "tool-call");
    expect(textIndex).toBeGreaterThanOrEqual(0);
    expect(toolIndex).toBeGreaterThan(textIndex);
  });
});

describe("seeded earlier tool results (EBATT-957 Sprint 2)", () => {
  const PREVIOUS = "The previous result was 319 Ah.";
  const SEED: ReplyCheckToolResult[] = [
    { toolName: "calculateIEEE485", input: {}, output: { requiredCapacityAh: 319 } },
  ];

  it("should release a figure sourced only by a seeded earlier result without a repair", async () => {
    let repairs = 0;
    const { parts, event, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "project" }), proseStep("b", PREVIOUS)],
      output: { temperature: 20 },
      seedToolResults: SEED,
      repair: async () => {
        repairs += 1;
        return PREVIOUS;
      },
    });
    expect(releasedText(parts)).toBe(PREVIOUS);
    expect(event.text).toBe(PREVIOUS);
    expect(repairs).toBe(0);
    expect(logs).toHaveLength(0);
  });

  it("should repair and drop the seed-only sentence when no seed is passed", async () => {
    const { parts, event, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "project" }), proseStep("b", PREVIOUS)],
      output: { temperature: 20 },
      repair: async () => PREVIOUS,
    });
    const fallback = REPLY_FALLBACK_SENTENCES.unsourced_number;
    expect(releasedText(parts)).toBe(fallback);
    expect(event.text).toBe(fallback);
    expect(collectTurnParts(event.steps, event.text).content).toEqual(
      expect.arrayContaining([{ type: "text", text: fallback }]),
    );
    expect(logs).toContainEqual(expect.objectContaining({ event: "assistant_reply_check", repaired: false, replaced: true }));
  });

  it("should source a previous figure from a record quantity the transform folds in", async () => {
    const { parts, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "project" }), proseStep("b", PREVIOUS)],
      output: { temperature: 20 },
      record: { quantities: [{ value: 319, unit: "Ah" }], requiredCapacityAh: null },
    });
    expect(releasedText(parts)).toBe(PREVIOUS);
    expect(logs).toHaveLength(0);
  });

  it("should source 319 Ah only when a record quantity carries it (pure control)", () => {
    const toolResults: ReplyCheckToolResult[] = [
      { toolName: "calculateIEEE485", input: {}, output: { temperature: 20 } },
    ];
    expect(checkReply({ text: PREVIOUS, toolResults }).violations.map((v) => v.kind)).toEqual(["unsourced_number"]);
    expect(
      checkReply({
        text: PREVIOUS,
        toolResults,
        record: { quantities: [{ value: 319, unit: "Ah" }], requiredCapacityAh: null },
      }).violations,
    ).toHaveLength(0);
  });

  it("should not let a seeded excluded name fire excluded_recommended on a later turn", async () => {
    const text = "I recommend the TS-LFP300AHA.";
    const { parts, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "x" }), proseStep("b", text)],
      output: { ok: true },
      seedToolResults: [{ toolName: "lookupBatteries", input: {}, output: { excluded: { modelNames: ["TS-LFP300AHA"] } } }],
    });
    expect(releasedText(parts)).toBe(text);
    expect(logs).toHaveLength(0);
  });

  it("should fire excluded_recommended when the current turn carries the excluded name", async () => {
    const text = "I recommend the TS-LFP300AHA.";
    const { parts } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "x" }), proseStep("b", text)],
      output: { excluded: { modelNames: ["TS-LFP300AHA"] } },
      repair: async () => text,
    });
    expect(releasedText(parts)).toBe(REPLY_FALLBACK_SENTENCES.excluded_recommended);
  });

  it("should not let a seeded lithium output fire method_misnamed on a later turn", async () => {
    const text = "IEEE 485 result";
    const { parts, logs } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "x" }), proseStep("b", text)],
      output: { ok: true },
      seedToolResults: [{ toolName: "calculateIEEE485", input: {}, output: { lithiumSizing: { methodVersion: "LFP-1" } } }],
    });
    expect(releasedText(parts)).toBe(text);
    expect(logs).toHaveLength(0);
  });

  it("should fire method_misnamed when the current turn is a lithium turn", async () => {
    const text = "IEEE 485 result";
    const { parts } = await runTurn({
      steps: [toolStep("call-1", "lookupBatteries", { query: "x" }), proseStep("b", text)],
      output: { lithiumSizing: { methodVersion: "LFP-1" } },
      repair: async () => text,
    });
    expect(releasedText(parts)).toBe(REPLY_FALLBACK_SENTENCES.method_misnamed);
  });
});

describe("lastUserText", () => {
  it("should read the last user message string and text parts", () => {
    expect(lastUserText([
      { role: "user", content: "first" },
      { role: "assistant", content: "reply" },
      { role: "user", content: [{ type: "text", text: "second" }, { type: "text", text: "message" }] },
    ])).toBe("second\nmessage");
  });

  it("should return an empty string when there is no user message", () => {
    expect(lastUserText([{ role: "system", content: "rules" }])).toBe("");
  });
});

describe("repairReply (EBATT-949 Sprint 2)", () => {
  function repairModel(text: string): MockLanguageModelV3 {
    return new MockLanguageModelV3({
      doGenerate: async () => ({
        content: [{ type: "text", text }],
        finishReason: { unified: "stop", raw: "end_turn" },
        usage: USAGE,
        warnings: [],
      }),
    });
  }

  it("should send the routed lane's options and an 8000-token ceiling", async () => {
    const model = repairModel("Corrected reply.");

    const repaired = await repairReply(model, "Original reply.", [], FAST_MODEL);

    expect(repaired).toBe("Corrected reply.");
    const call = model.doGenerateCalls[0];
    expect(call.maxOutputTokens).toBe(8000);
    expect(call.providerOptions).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "high" },
    });
  });

  it("should throw when the repair returns no text", async () => {
    const model = repairModel("   ");

    await expect(repairReply(model, "Original reply.", [], FAST_MODEL)).rejects.toThrow(
      "Repair returned no text.",
    );
  });
});

describe("replaceOffendingParagraphs", () => {
  it("should replace the whole text when no paragraph matches the violation", () => {
    const violation: ReplyViolation = { kind: "excluded_recommended", match: "X", sentence: "unmatched sentence" };
    expect(replaceOffendingParagraphs("A\n\nB", [violation])).toBe(EXCLUDED_FALLBACK);
  });

  it("should drop only the unsourced sentence and keep the sourced sentence and clean paragraph", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "The bank is 319 Ah." };
    expect(replaceOffendingParagraphs("The bank is 319 Ah. The room is 15 °C.\n\nSecond paragraph.", [violation]))
      .toBe("The room is 15 °C.\n\nSecond paragraph.");
  });

  it("should drop one unsourced table row and keep the remaining rows on separate lines", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "| Bank | 319 Ah |" };
    const table = "| Item | Value |\n|---|---|\n| Bank | 319 Ah |\n| Room | 15 °C |";
    expect(replaceOffendingParagraphs(table, [violation]))
      .toBe("| Item | Value |\n|---|---|\n| Room | 15 °C |");
  });

  it("should drop one unsourced bullet and keep the remaining bullets on separate lines", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "- Bank 319 Ah" };
    const list = "Key figures:\n- Bank 319 Ah\n- Room 15 °C\n- Load 23.15 A";
    expect(replaceOffendingParagraphs(list, [violation]))
      .toBe("Key figures:\n- Room 15 °C\n- Load 23.15 A");
  });

  it("should use the unsourced fallback when the paragraph consists only of the unsourced sentence", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "The bank is 319 Ah." };
    expect(replaceOffendingParagraphs("The bank is 319 Ah.", [violation]))
      .toBe(REPLY_FALLBACK_SENTENCES.unsourced_number);
  });

  it("should keep whole-paragraph replacement for excluded_recommended", () => {
    const violation: ReplyViolation = { kind: "excluded_recommended", match: "TS-LFP300AHA", sentence: "I recommend the TS-LFP300AHA." };
    expect(replaceOffendingParagraphs("I recommend the TS-LFP300AHA. It has data.", [violation]))
      .toBe(REPLY_FALLBACK_SENTENCES.excluded_recommended);
  });

  it("should prefer the paragraph-level fallback when a paragraph carries a non-numeric violation", () => {
    const unsourced: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "The bank is 319 Ah." };
    const excluded: ReplyViolation = { kind: "excluded_recommended", match: "TS-LFP300AHA", sentence: "It fits." };
    expect(replaceOffendingParagraphs("The bank is 319 Ah. It fits.", [unsourced, excluded]))
      .toBe(REPLY_FALLBACK_SENTENCES.excluded_recommended);
  });
});

/**
 * EBATT-973 (#3345) — removal must leave valid markdown (operator amendment A2).
 * The renderer can only draw a table whose header survived and a list whose
 * markers still hold content, so `removeSentences` removes the whole table when
 * its header is flagged, the header when every body row is gone, and a line left
 * holding only a list marker. The F-973-10 shape is the one stored in run 3.
 */
const F973_10 = `## Where things stand

| | 8 h (before) | 6 h (after) |
|---|---|---|
| Cells in series | 54 | 54 |

## To unblock

1. **Upload the revised spec.** If it exists.
2. **Raise a request.** Asks the owner.
3. **Go back to 8 h.** Restores the saved profile for 8 h.

I won't give you a battery yet.`;

const DELIMITER_ROW = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

describe("removeSentences leaves valid markdown (EBATT-973)", () => {
  it("should remove the flagged table and bare marker from the real run-3 shape (F-973-10)", () => {
    const result = checkReply({
      text: F973_10,
      toolResults: [{ toolName: "calculateIEEE485", input: {}, output: { backupTimeMinutes: 360 } }],
    });
    expect(result.violations.length).toBeGreaterThan(0);

    const out = replaceOffendingParagraphs(F973_10, result.violations);
    const lines = out.split("\n");

    expect(lines.some((line) => DELIMITER_ROW.test(line.trim()))).toBe(false);
    expect(lines.some((line) => line.trim() === "3.")).toBe(false);
    expect(out).not.toContain("8 h");
    expect(out).toContain("## Where things stand");
    expect(out).toContain("## To unblock");
    expect(out).toContain("**Upload the revised spec.**");
    expect(out).toContain("**Raise a request.**");
    expect(out).toContain("I won't give you a battery yet.");
  });

  it("should remove the header and delimiter when every body row is removed (rule 2)", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "| Bank | 319 Ah |" };
    const table = "| Item | Value |\n|---|---|\n| Bank | 319 Ah |";
    expect(replaceOffendingParagraphs(table, [violation])).toBe(REPLY_FALLBACK_SENTENCES.unsourced_number);
  });

  it("should keep a list line's leading whitespace (rule 4)", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "319 Ah", sentence: "- Bank 319 Ah" };
    const list = "Intro:\n  - Bank 319 Ah\n  - Room 15 °C";
    expect(replaceOffendingParagraphs(list, [violation])).toBe("Intro:\n  - Room 15 °C");
  });

  it("should keep the header and the surviving row when one body row is flagged", () => {
    const violation: ReplyViolation = { kind: "unsourced_number", match: "54", sentence: "| Cells in series | 54 | 54 |" };
    const table = "| | 8 h (before) | 6 h (after) |\n|---|---|---|\n| Cells in series | 54 | 54 |\n| Room | 15 °C | 20 °C |";
    expect(replaceOffendingParagraphs(table, [violation])).toBe(
      "| | 8 h (before) | 6 h (after) |\n|---|---|---|\n| Room | 15 °C | 20 °C |",
    );
  });
});
