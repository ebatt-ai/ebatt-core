import { describe, it, expect } from "vitest";
import { sanitizeToolMessages } from "../sanitize-tool-messages";

describe("sanitizeToolMessages", () => {
  it("should preserve valid tool_use/tool_result pairs", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "call-1", toolName: "searchBatteries", args: {} },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "call-1", result: { batteries: [] } },
        ],
      },
      { role: "assistant", content: "Here are the results." },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(4);
    expect(result[2].role).toBe("tool");
  });

  it("should strip orphaned tool_result blocks with no matching tool_use", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "orphan-1", result: {} },
        ],
      },
      { role: "assistant", content: "Something went wrong." },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(2);
    expect(result[0].role).toBe("user");
    expect(result[1].role).toBe("assistant");
  });

  it("should remove tool message entirely when all results are orphaned", () => {
    const messages = [
      { role: "user", content: "test" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "valid-1", toolName: "foo", args: {} },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "valid-1", result: "ok" },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "orphan-1", result: "bad" },
          { type: "tool-result", toolCallId: "orphan-2", result: "bad" },
        ],
      },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(3);
    expect(result.every((m) => m.role !== "tool" ||
      (Array.isArray(m.content) && (m.content as Array<{toolCallId: string}>).every((p) => p.toolCallId === "valid-1"))
    )).toBe(true);
  });

  it("should keep valid results and strip orphaned ones from the same tool message", () => {
    const messages = [
      { role: "user", content: "test" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "valid-1", toolName: "foo", args: {} },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "valid-1", result: "ok" },
          { type: "tool-result", toolCallId: "orphan-1", result: "bad" },
        ],
      },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(3);
    const toolMsg = result[2];
    expect(Array.isArray(toolMsg.content)).toBe(true);
    expect((toolMsg.content as Array<{toolCallId: string}>)).toHaveLength(1);
    expect((toolMsg.content as Array<{toolCallId: string}>)[0].toolCallId).toBe("valid-1");
  });

  it("should pass through messages without tool content unchanged", () => {
    const messages = [
      { role: "system", content: "You are a helpful assistant." },
      { role: "user", content: "hello" },
      { role: "assistant", content: "Hi there!" },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toEqual(messages);
  });

  it("should handle empty message array", () => {
    expect(sanitizeToolMessages([])).toEqual([]);
  });

  it("should handle assistant messages with string content", () => {
    const messages = [
      { role: "user", content: "hello" },
      { role: "assistant", content: "just text" },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "orphan-1", result: {} },
        ],
      },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(2);
  });

  // --- Bidirectional sanitizer tests (BUG-FIX-28) ---

  it("should strip orphaned tool-call from assistant message (no matching tool-result)", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "orphan-call-1", toolName: "sizeBattery", args: {} },
        ],
      },
      { role: "user", content: "Resume my project" },
    ];

    const result = sanitizeToolMessages(messages);
    // Assistant message with only orphaned tool-call should be dropped entirely
    expect(result).toHaveLength(2);
    expect(result[0].role).toBe("user");
    expect(result[1].role).toBe("user");
  });

  it("should keep tool-call when matching tool-result exists", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "paired-1", toolName: "sizeBattery", args: {} },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "paired-1", result: { capacity: 200 } },
        ],
      },
      { role: "assistant", content: "Here are your results." },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(4);
    expect(result[1].role).toBe("assistant");
    expect((result[1].content as Array<{ toolCallId: string }>)[0].toolCallId).toBe("paired-1");
  });

  it("should handle multi-step conversation with interrupted second tool call", () => {
    const messages = [
      { role: "user", content: "hello" },
      // First tool call — completed (has both call and result)
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "complete-1", toolName: "searchBatteries", args: {} },
        ],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "complete-1", result: { batteries: [] } },
        ],
      },
      // Second tool call — interrupted (has call but NO result)
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "interrupted-1", toolName: "sizeBattery", args: {} },
        ],
      },
      { role: "user", content: "Resume" },
    ];

    const result = sanitizeToolMessages(messages);
    // First pair kept, second assistant (orphaned call) dropped, last user kept
    expect(result).toHaveLength(4);
    expect(result[0].role).toBe("user");
    expect(result[1].role).toBe("assistant");
    expect((result[1].content as Array<{ toolCallId: string }>)[0].toolCallId).toBe("complete-1");
    expect(result[2].role).toBe("tool");
    expect(result[3].role).toBe("user");
  });

  it("should drop empty assistant message after stripping all orphaned tool-calls", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: [
          { type: "tool-call", toolCallId: "orphan-a", toolName: "foo", args: {} },
          { type: "tool-call", toolCallId: "orphan-b", toolName: "bar", args: {} },
        ],
      },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(1);
    expect(result[0].role).toBe("user");
  });

  it("should keep text parts and strip only orphaned tool-calls from mixed assistant message", () => {
    const messages = [
      { role: "user", content: "hello" },
      {
        role: "assistant",
        content: [
          { type: "text", text: "Let me search for batteries." },
          { type: "tool-call", toolCallId: "orphan-1", toolName: "searchBatteries", args: {} },
        ],
      },
      { role: "user", content: "what happened?" },
    ];

    const result = sanitizeToolMessages(messages);
    expect(result).toHaveLength(3);
    // Assistant message should keep the text part but lose the orphaned tool-call
    const assistantContent = result[1].content as Array<{ type: string }>;
    expect(assistantContent).toHaveLength(1);
    expect(assistantContent[0].type).toBe("text");
  });

  // --- Input field normalisation tests (BUG-FIX-149) ---

  describe("input field normalisation", () => {
    it("should normalise undefined tool-call.input to {} when paired with a tool-result", () => {
      const messages = [
        { role: "user", content: "list manufacturers" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call-empty-1",
              toolName: "listManufacturers",
              input: undefined,
            },
          ],
        },
        {
          role: "tool",
          content: [
            { type: "tool-result", toolCallId: "call-empty-1", result: { manufacturers: [] } },
          ],
        },
      ];

      const result = sanitizeToolMessages(messages);
      expect(result).toHaveLength(3);
      const toolCall = (result[1].content as Array<Record<string, unknown>>)[0];
      expect(toolCall.toolCallId).toBe("call-empty-1");
      expect(toolCall.input).toEqual({});
    });

    it("should normalise null tool-call.input to {}", () => {
      const messages = [
        { role: "user", content: "list user batteries" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call-empty-2",
              toolName: "listUserBatteries",
              input: null,
            },
          ],
        },
        {
          role: "tool",
          content: [
            { type: "tool-result", toolCallId: "call-empty-2", result: { batteries: [] } },
          ],
        },
      ];

      const result = sanitizeToolMessages(messages);
      const toolCall = (result[1].content as Array<Record<string, unknown>>)[0];
      expect(toolCall.input).toEqual({});
    });

    it("should leave a non-empty tool-call.input untouched", () => {
      const messages = [
        { role: "user", content: "search batteries" },
        {
          role: "assistant",
          content: [
            {
              type: "tool-call",
              toolCallId: "call-with-input",
              toolName: "searchBatteries",
              input: { voltage: 48 },
            },
          ],
        },
        {
          role: "tool",
          content: [
            { type: "tool-result", toolCallId: "call-with-input", result: { batteries: [] } },
          ],
        },
      ];

      const result = sanitizeToolMessages(messages);
      const toolCall = (result[1].content as Array<Record<string, unknown>>)[0];
      expect(toolCall.input).toEqual({ voltage: 48 });
    });
  });
});
