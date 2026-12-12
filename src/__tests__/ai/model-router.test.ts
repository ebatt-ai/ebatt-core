/**
 * Unit tests for the AI turn classifier.
 *
 * Pins (OD-57.3):
 *
 * - Every branch returns the chat lane (`DEFAULT_MODEL`); the fast lane is never
 *   selected for a chat turn, including a short greeting.
 * - The reason labels are the `chat_*` names and every decision includes signals
 *   so the route's log line can be parsed for future tuning.
 * - Edge cases (empty messages, multimodal content, tool history) keep their
 *   labels and the 120-character / 2-user-turn boundaries.
 */

import { describe, expect, it } from "vitest";
import type { ModelMessage } from "ai";

import { DEFAULT_MODEL, FAST_MODEL } from "@/lib/ai/provider";
import { selectModel } from "@/lib/ai/model-router";

function userMsg(text: string): ModelMessage {
  return { role: "user", content: text };
}

function assistantMsg(text: string): ModelMessage {
  return { role: "assistant", content: text };
}

describe("selectModel", () => {
  it("routes a short greeting to the chat lane, never the fast lane", () => {
    const result = selectModel([userMsg("hello")]);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.model).not.toBe(FAST_MODEL);
    expect(result.reason).toBe("chat_short");
    expect(result.signals.lastUserChars).toBe(5);
    expect(result.signals.hasToolHistory).toBe(false);
  });

  it("routes a short conversational opener to the chat lane", () => {
    const result = selectModel([userMsg("What can you help me with?")]);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_short");
  });

  it("labels a long user message (above 120 chars) chat_long_message", () => {
    const longText =
      "I need to size a battery for a 48V telecom site with a 12A load running for 8 hours backup time. Can you tell me what capacity?";
    expect(longText.length).toBeGreaterThan(120);
    const result = selectModel([userMsg(longText)]);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_long_message");
  });

  it("labels tool history (role:tool message) chat_tool_history", () => {
    const messages: ModelMessage[] = [
      userMsg("hi"),
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "tc-1",
            toolName: "lookupBattery",
            output: { type: "json", value: { battery: "test" } },
          },
        ],
      },
      userMsg("ok"),
    ];
    const result = selectModel(messages);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_tool_history");
    expect(result.signals.hasToolHistory).toBe(true);
  });

  it("labels assistant tool-call content parts chat_tool_history", () => {
    const messages: ModelMessage[] = [
      userMsg("show me the batteries"),
      {
        role: "assistant",
        content: [
          { type: "text", text: "Let me look that up." },
          {
            type: "tool-call",
            toolCallId: "tc-1",
            toolName: "listBatteries",
            input: {},
          },
        ],
      },
      userMsg("ok"),
    ];
    const result = selectModel(messages);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_tool_history");
  });

  it("labels more than 2 user turns chat_multi_turn", () => {
    const messages: ModelMessage[] = [
      userMsg("hi"),
      assistantMsg("hi"),
      userMsg("ok"),
      assistantMsg("yes"),
      userMsg("good"),
    ];
    const result = selectModel(messages);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_multi_turn");
    expect(result.signals.userTurnCount).toBe(3);
  });

  it("labels empty messages chat_no_messages (defensive default)", () => {
    const result = selectModel([]);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_no_messages");
    expect(result.signals.lastUserChars).toBe(0);
  });

  it("labels non-text content (image) chat_long_message", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [
          { type: "text", text: "what's in this?" },
          {
            type: "image",
            image: new Uint8Array([0, 1, 2, 3]),
            mediaType: "image/png",
          },
        ],
      },
    ];
    const result = selectModel(messages);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_long_message");
  });

  it("routes a UIMessage-shape user message with a single text part to the chat lane", () => {
    const messages: ModelMessage[] = [
      {
        role: "user",
        content: [{ type: "text", text: "thanks" }],
      },
    ];
    const result = selectModel(messages);
    expect(result.model).toBe(DEFAULT_MODEL);
    expect(result.reason).toBe("chat_short");
    expect(result.signals.lastUserChars).toBe(6);
  });

  it("signal field is populated for every routing decision", () => {
    const cases: ModelMessage[][] = [
      [userMsg("hi")],
      [userMsg("a".repeat(200))],
      [userMsg("hi"), assistantMsg("ok"), userMsg("again"), assistantMsg("yes"), userMsg("more")],
      [],
    ];
    for (const msgs of cases) {
      const result = selectModel(msgs);
      expect(result.signals).toBeDefined();
      expect(typeof result.signals.lastUserChars).toBe("number");
      expect(typeof result.signals.userTurnCount).toBe("number");
      expect(typeof result.signals.hasToolHistory).toBe("boolean");
    }
  });

  it("at the 120-char boundary: exactly 120 chars is chat_short, 121 is chat_long_message", () => {
    const at120 = selectModel([userMsg("a".repeat(120))]);
    const at121 = selectModel([userMsg("a".repeat(121))]);
    expect(at120.model).toBe(DEFAULT_MODEL);
    expect(at120.reason).toBe("chat_short");
    expect(at121.model).toBe(DEFAULT_MODEL);
    expect(at121.reason).toBe("chat_long_message");
  });
});
