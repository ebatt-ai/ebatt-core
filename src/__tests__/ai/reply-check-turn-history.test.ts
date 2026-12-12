/**
 * EBATT-957 Sprint 2: the earlier-turn tool-result collector reads the exact model
 * history the provider saw. Pure; no model, no SDK call.
 */
import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";

import { replyCheckHistory } from "@/lib/ai/reply-check/transform";
import { collectEarlierToolResults } from "@/lib/ai/reply-check/turn-history";

const messages = (value: unknown[]): ModelMessage[] => value as unknown as ModelMessage[];

describe("collectEarlierToolResults", () => {
  it("should match a tool result to its assistant call and unwrap the json output union", () => {
    const history = messages([
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "c1", toolName: "calculateIEEE485", input: { systemVoltage: 108 } },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "calculateIEEE485",
            output: { type: "json", value: { requiredCapacityAh: 319 } },
          },
        ],
      },
    ]);

    expect(collectEarlierToolResults(history)).toEqual([
      {
        toolName: "calculateIEEE485",
        input: { systemVoltage: 108 },
        output: { requiredCapacityAh: 319 },
      },
    ]);
  });

  it("should pass a plain output through and turn a text union into its string", () => {
    const plain = messages([
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "c1", toolName: "lookupBatteries", output: { ok: true } }],
      },
    ]);
    expect(collectEarlierToolResults(plain)[0].output).toEqual({ ok: true });

    const text = messages([
      {
        role: "tool",
        content: [{ type: "tool-result", toolCallId: "c1", toolName: "lookupBatteries", output: { type: "text", value: "done" } }],
      },
    ]);
    expect(collectEarlierToolResults(text)[0].output).toBe("done");
  });

  it("should yield null input for an unmatched call and skip tool-error and malformed parts", () => {
    const history = messages([
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "missing", toolName: "lookupBatteries", output: { ok: true } },
          { type: "tool-error", toolCallId: "c1", toolName: "lookupBatteries", errorText: "boom" },
          null,
          "not-a-part",
          { type: "tool-result" },
        ],
      },
    ]);

    const results = collectEarlierToolResults(history);
    expect(results).toHaveLength(1);
    expect(results[0]).toEqual({ toolName: "lookupBatteries", input: null, output: { ok: true } });
  });

  it("should ignore assistant content that is text and non-array parts", () => {
    const history = messages([
      { role: "assistant", content: "plain text" },
      { role: "user", content: [{ type: "text", text: "size it again" }] },
    ]);
    expect(collectEarlierToolResults(history)).toEqual([]);
  });
});

describe("replyCheckHistory", () => {
  it("should return the last user text and the earlier tool results together", () => {
    const history = messages([
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "c1", toolName: "calculateIEEE485", input: {} }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "c1", toolName: "calculateIEEE485", output: { type: "json", value: { requiredCapacityAh: 319 } } },
        ],
      },
      { role: "user", content: "size it again" },
    ]);

    expect(replyCheckHistory(history)).toEqual({
      userText: "size it again",
      seedToolResults: [{ toolName: "calculateIEEE485", input: {}, output: { requiredCapacityAh: 319 } }],
    });
  });
});
