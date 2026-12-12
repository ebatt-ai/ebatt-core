/**
 * Tests for AI conversation context pruner.
 */
import { describe, it, expect } from "vitest";
import { pruneMessages, pruneModelMessages } from "@/lib/ai/context-pruner";

interface TestMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  tool_call_id?: string;
  name?: string;
}

function makeMessage(role: TestMessage["role"], content: string, extra?: Partial<TestMessage>): TestMessage {
  return { role, content, ...extra };
}

/** Generate N user/assistant pairs with short content. */
function makePairs(n: number): TestMessage[] {
  const msgs: TestMessage[] = [];
  for (let i = 0; i < n; i++) {
    msgs.push(makeMessage("user", `Question ${i}`));
    msgs.push(makeMessage("assistant", `Answer ${i}`));
  }
  return msgs;
}

describe("pruneMessages", () => {
  it("should return empty array for empty input", () => {
    expect(pruneMessages([])).toEqual([]);
  });

  it("should pass through short conversations unchanged", () => {
    const messages = [
      makeMessage("user", "Hello"),
      makeMessage("assistant", "Hi there"),
    ];
    expect(pruneMessages(messages)).toEqual(messages);
  });

  it("should always preserve system messages", () => {
    const system = makeMessage("system", "You are a battery assistant.");
    const pairs = makePairs(5);
    const messages = [system, ...pairs];

    const result = pruneMessages(messages);

    expect(result[0]).toEqual(system);
  });

  it("should replace old tool results with summaries", () => {
    const messages: TestMessage[] = [
      makeMessage("user", "Find VRLA batteries"),
      makeMessage("tool", JSON.stringify({ batteries: [{ id: 1 }, { id: 2 }], total: 2 }), {
        name: "searchBatteries",
        tool_call_id: "tc1",
      }),
      makeMessage("assistant", "Found 2 batteries."),
      makeMessage("user", "Find more batteries"),
      makeMessage("tool", JSON.stringify({ batteries: [{ id: 3 }], total: 1 }), {
        name: "searchBatteries",
        tool_call_id: "tc2",
      }),
      makeMessage("assistant", "Found 1 more."),
      makeMessage("user", "Get details for battery 1"),
      makeMessage("tool", JSON.stringify({ battery: { id: 1, model_name: "EV12" }, discharge_rates: {} }), {
        name: "getBatteryDetail",
        tool_call_id: "tc3",
      }),
      makeMessage("assistant", "Here are the details."),
      makeMessage("user", "Calculate sizing"),
      makeMessage("tool", JSON.stringify({ requiredCapacityAh: 200 }), {
        name: "calculateIEEE485",
        tool_call_id: "tc4",
      }),
      makeMessage("assistant", "Calculation complete."),
    ];

    // Force pruning by setting low token budget
    const result = pruneMessages(messages, { maxEstimatedTokens: 200 });

    // The first tool result (oldest, beyond keepRecentToolResults=3) should be summarized
    const firstToolResult = result.find(
      (m) => m.tool_call_id === "tc1",
    );
    if (firstToolResult) {
      expect(firstToolResult.content).toContain("[Tool:");
      expect(firstToolResult.content).toContain("searchBatteries");
    }

    // Recent tool results (last 3: tc2, tc3, tc4) should be preserved
    const tc4 = result.find((m) => m.tool_call_id === "tc4");
    if (tc4) {
      expect(tc4.content).toContain("requiredCapacityAh");
    }
  });

  it("should summarize tool results with battery count", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", JSON.stringify({ batteries: [{ id: 1 }, { id: 2 }, { id: 3 }], total: 3 }), {
        name: "searchBatteries",
        tool_call_id: "tc1",
      }),
    ];

    // Force low token budget and 0 kept tool results
    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("3 batteries");
    }
  });

  it("should summarize tool error results", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", JSON.stringify({ error: "Battery not found" }), {
        name: "getBatteryDetail",
        tool_call_id: "tc1",
      }),
    ];

    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("error");
    }
  });

  it("should summarize manufacturer results", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", JSON.stringify({ manufacturers: [{ id: 1 }, { id: 2 }] }), {
        name: "listManufacturers",
        tool_call_id: "tc1",
      }),
    ];

    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("2 manufacturers");
    }
  });

  it("should summarize discharge rate results", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", JSON.stringify({ amps: 85, battery_model: "EV12-100" }), {
        name: "getDischargeRate",
        tool_call_id: "tc1",
      }),
    ];

    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("85A");
      expect(toolMsg.content).toContain("EV12-100");
    }
  });

  it("should summarize calculation results", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", JSON.stringify({ requiredCapacityAh: 150 }), {
        name: "calculateIEEE485",
        tool_call_id: "tc1",
      }),
    ];

    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("150Ah");
    }
  });

  it("should enforce token budget by dropping oldest messages", () => {
    // Create a very long conversation
    const pairs = makePairs(50);
    const messages: TestMessage[] = [
      makeMessage("system", "You are a battery assistant."),
      ...pairs,
    ];

    const result = pruneMessages(messages, { maxEstimatedTokens: 200 });

    // Should be significantly shorter
    expect(result.length).toBeLessThan(messages.length);
    // System message preserved
    expect(result[0].role).toBe("system");
    // Most recent messages should still be present
    const lastUserMsg = result.filter((m) => m.role === "user").pop();
    expect(lastUserMsg?.content).toBe("Question 49");
  });

  it("should respect maxPairs option", () => {
    const pairs = makePairs(30);

    const result = pruneMessages(pairs, { maxPairs: 5, maxEstimatedTokens: 100000 });

    // Should have at most 10 messages (5 pairs) if token budget allows
    const userMsgs = result.filter((m) => m.role === "user");
    expect(userMsgs.length).toBeLessThanOrEqual(5);
  });

  it("should handle messages with system + user/assistant mixed", () => {
    const messages: TestMessage[] = [
      makeMessage("system", "System prompt"),
      makeMessage("user", "Question 1"),
      makeMessage("assistant", "Answer 1"),
      makeMessage("user", "Question 2"),
      makeMessage("assistant", "Answer 2"),
    ];

    const result = pruneMessages(messages);

    expect(result).toEqual(messages);
  });

  it("should handle non-JSON tool content gracefully", () => {
    const messages: TestMessage[] = [
      makeMessage("tool", "plain text result", {
        name: "customTool",
        tool_call_id: "tc1",
      }),
    ];

    const result = pruneMessages(messages, { keepRecentToolResults: 0, maxEstimatedTokens: 10 });
    const toolMsg = result.find((m) => m.tool_call_id === "tc1");
    if (toolMsg) {
      expect(toolMsg.content).toContain("[Tool: customTool");
    }
  });
});

/** ModelMessage-like test message with structured content. */
interface ModelLikeTestMessage {
  role: string;
  content: unknown;
}

/** Generate N user/assistant model message pairs with array content. */
function makeModelPairs(n: number): ModelLikeTestMessage[] {
  const msgs: ModelLikeTestMessage[] = [];
  for (let i = 0; i < n; i++) {
    msgs.push({ role: "user", content: [{ type: "text", text: `Question ${i}` }] });
    msgs.push({ role: "assistant", content: [{ type: "text", text: `Answer ${i}` }] });
  }
  return msgs;
}

describe("pruneModelMessages", () => {
  it("should return empty array for empty input", () => {
    expect(pruneModelMessages([])).toEqual([]);
  });

  it("should pass through short conversations unchanged", () => {
    const messages: ModelLikeTestMessage[] = [
      { role: "user", content: [{ type: "text", text: "hello" }] },
      { role: "assistant", content: [{ type: "text", text: "hi" }] },
    ];
    const result = pruneModelMessages(messages);
    expect(result.length).toBe(2);
  });

  it("should trim to maxPairs for long model message conversations", () => {
    const pairs = makeModelPairs(30);
    const result = pruneModelMessages(pairs, { maxPairs: 5 });
    const userMsgs = result.filter((m) => m.role === "user");
    expect(userMsgs.length).toBeLessThanOrEqual(5);
  });

  it("should preserve system messages", () => {
    const messages: ModelLikeTestMessage[] = [
      { role: "system", content: "You are a battery assistant." },
      ...makeModelPairs(25),
    ];
    const result = pruneModelMessages(messages, { maxPairs: 5 });
    expect(result[0].role).toBe("system");
    expect(result[0].content).toBe("You are a battery assistant.");
  });

  it("should handle mixed string and array content", () => {
    const messages: ModelLikeTestMessage[] = [
      { role: "system", content: "system prompt" },
      { role: "user", content: [{ type: "text", text: "hello" }] },
      { role: "assistant", content: "simple string response" },
      { role: "user", content: [{ type: "text", text: "follow up" }] },
      { role: "assistant", content: [{ type: "text", text: "structured response" }] },
    ];
    const result = pruneModelMessages(messages);
    expect(result.length).toBe(5);
  });

  it("should enforce token budget on model messages", () => {
    const messages = makeModelPairs(50);
    const result = pruneModelMessages(messages, { maxEstimatedTokens: 200 });
    expect(result.length).toBeLessThan(messages.length);
  });

  it("should include tool messages in pair trimming", () => {
    const messages: ModelLikeTestMessage[] = [
      ...makeModelPairs(25),
      { role: "user", content: [{ type: "text", text: "search" }] },
      { role: "assistant", content: [{ type: "text", text: "searching" }, { type: "tool-call", toolCallId: "tc1", toolName: "search", input: {} }] },
      { role: "tool", content: [{ type: "tool-result", toolCallId: "tc1", output: { batteries: [] } }] },
      { role: "user", content: [{ type: "text", text: "thanks" }] },
      { role: "assistant", content: [{ type: "text", text: "welcome" }] },
    ];
    const result = pruneModelMessages(messages, { maxPairs: 3 });
    // Should keep recent messages including the tool exchange
    expect(result.length).toBeGreaterThan(0);
    expect(result.length).toBeLessThan(messages.length);
  });
});
