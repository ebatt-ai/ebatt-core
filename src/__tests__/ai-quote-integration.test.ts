/**
 * AI + Quote integration tests (EBATT-040 Sprint 13).
 * Tests system prompt content, quote status tool creation, and tool merge safety.
 */
import { describe, it, expect, vi } from "vitest";
import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import { createQuoteStatusTools } from "../lib/ai/tools/quote-status-tools";
import { createQuoteTools } from "../lib/ai/tools/quote-tools";
import type { AIEnv } from "../lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import { TOOL_DATA_FAILURE_SENTENCE } from "@/lib/ai/tool-failure";

// Mock D1 database
function createMockDb(overrides?: {
  firstResult?: unknown;
  allResult?: unknown;
  runResult?: unknown;
}): AIEnv["DB"] {
  const mockStmt = {
    bind: vi.fn().mockReturnThis(),
    first: vi.fn().mockResolvedValue(overrides?.firstResult ?? null),
    all: vi.fn().mockResolvedValue({
      results: overrides?.allResult ?? [],
      success: true,
    }),
    run: vi.fn().mockResolvedValue(overrides?.runResult ?? { success: true }),
  };
  return {
    prepare: vi.fn().mockReturnValue(mockStmt),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  } as unknown as AIEnv["DB"];
}

/** EBATT-983: a data layer that throws an APICallError-shaped object on first use. */
function createThrowingDb(): AIEnv["DB"] {
  const throwOnPrepare = (): never => {
    throw Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
  };
  return {
    prepare: vi.fn(throwOnPrepare),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  } as unknown as AIEnv["DB"];
}

function createMockEnv(dbOverrides?: Parameters<typeof createMockDb>[0]): AIEnv {
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: createMockDb(dbOverrides),
  };
}

// --- System prompt tests ---

describe("BATTERY_ASSISTANT_PROMPT quote guidance", () => {
  it("should mention generateQuoteRequest tool", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("generateQuoteRequest");
  });

  it("should mention matchManufacturers tool", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("matchManufacturers");
  });

  it("should mention getQuoteStatus tool", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("getQuoteStatus");
  });

  it("should mention H2 venting quote pathway", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("h2_venting");
  });

  it("should describe quote lifecycle stages", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("draft");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("submitted");
  });

  it("should mention RFQ terminology", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("RFQ");
  });
});

// --- Quote status tool tests ---

describe("createQuoteStatusTools", () => {
  it("should return getQuoteStatus tool", () => {
    const env = createMockEnv();
    const tools = createQuoteStatusTools(env, "user-1");
    expect(tools).toHaveProperty("getQuoteStatus");
    expect(tools.getQuoteStatus).toBeDefined();
  });

  it("should return quote detail when quoteId provided", async () => {
    const mockRow = {
      id: "abc-123",
      user_id: "user-1",
      title: "Test Quote",
      source_type: "ieee485_calculator",
      source_data_json: '{"big":"data"}',
      chemistry: "VRLA",
      system_voltage: 125,
      min_capacity_ah: 200,
      quantity: 1,
      cells_per_string: null,
      application_type: null,
      delivery_region: null,
      delivery_country: null,
      delivery_city: null,
      required_by_date: null,
      urgency: "standard",
      requirements_text: null,
      design_constraints_json: null,
      status: "submitted",
      sent_at: null,
      expires_at: null,
      response_count: 2,
      created_at: 1709600000,
      updated_at: 1709600000,
    };
    const env = createMockEnv({ firstResult: mockRow });
    const tools = createQuoteStatusTools(env, "user-1");
    const execute = tools.getQuoteStatus.execute!;
    const result = await execute(
      { quoteId: "abc-123" },
      { toolCallId: "tc1", messages: [], abortSignal: new AbortController().signal },
    );

    expect(result).toHaveProperty("quote");
    const detail = result as unknown as { quote: Record<string, unknown>; message: string };
    expect(detail.quote.id).toBe("abc-123");
    expect(detail.quote.status).toBe("submitted");
    expect(detail.quote.responseCount).toBe(2);
    expect(detail.quote.chemistry).toBe("VRLA");
  });

  it("should omit sourceDataJson from response (token efficiency)", async () => {
    const mockRow = {
      id: "abc-123",
      user_id: "user-1",
      title: "Test Quote",
      source_type: "manual",
      source_data_json: '{"very":"large","json":"data"}',
      chemistry: null,
      system_voltage: null,
      min_capacity_ah: null,
      quantity: 1,
      cells_per_string: null,
      application_type: null,
      delivery_region: null,
      delivery_country: null,
      delivery_city: null,
      required_by_date: null,
      urgency: "standard",
      requirements_text: null,
      design_constraints_json: null,
      status: "draft",
      sent_at: null,
      expires_at: null,
      response_count: 0,
      created_at: 1709600000,
      updated_at: 1709600000,
    };
    const env = createMockEnv({ firstResult: mockRow });
    const tools = createQuoteStatusTools(env, "user-1");
    const execute = tools.getQuoteStatus.execute!;
    const result = await execute(
      { quoteId: "abc-123" },
      { toolCallId: "tc1", messages: [], abortSignal: new AbortController().signal },
    );

    const detail = result as unknown as { quote: Record<string, unknown> };
    expect(detail.quote).not.toHaveProperty("sourceDataJson");
    expect(JSON.stringify(detail.quote)).not.toContain("sourceDataJson");
  });

  it("should return error for non-existent quote", async () => {
    const env = createMockEnv({ firstResult: null });
    const tools = createQuoteStatusTools(env, "user-1");
    const execute = tools.getQuoteStatus.execute!;
    const result = await execute(
      { quoteId: "nonexistent-id" },
      { toolCallId: "tc1", messages: [], abortSignal: new AbortController().signal },
    );

    expect(result).toHaveProperty("error");
  });

  it("should return quote list when no quoteId provided", async () => {
    const env = createMockEnv({
      firstResult: { count: 0 },
      allResult: [],
    });
    const tools = createQuoteStatusTools(env, "user-1");
    const execute = tools.getQuoteStatus.execute!;
    const result = await execute(
      {},
      { toolCallId: "tc1", messages: [], abortSignal: new AbortController().signal },
    );

    expect(result).toHaveProperty("quotes");
    expect(result).toHaveProperty("message");
  });
});

// --- EBATT-983: data failures return eBatt's sentence ---

describe("quote tools data failures", () => {
  it("generateQuoteRequest returns the data sentence and logs data_operation", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const tools = createQuoteTools(
        { ANTHROPIC_API_KEY: "test-key", DB: createThrowingDb() },
        testActor("user-1"),
      );
      const result = await tools.generateQuoteRequest.execute!(
        { sourceType: "manual", sourceData: { calculationType: "manual" } },
        { toolCallId: "ra983f", messages: [], abortSignal: new AbortController().signal },
      );

      expect(result).toEqual({ error: TOOL_DATA_FAILURE_SENTENCE });
      expect(JSON.stringify(result)).not.toContain("x-api-key");
      const lines = spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(lines).toContainEqual({
        event: "ai_tool_error",
        tool: "generateQuoteRequest",
        kind: "data",
        code: "data_operation",
        detail: "invalid x-api-key",
      });
    } finally {
      spy.mockRestore();
    }
  });

  it("matchManufacturers returns the data sentence and logs data_operation", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const tools = createQuoteTools(
        { ANTHROPIC_API_KEY: "test-key", DB: createThrowingDb() },
        testActor("user-1"),
      );
      const result = await tools.matchManufacturers.execute!(
        { chemistry: "VRLA" },
        { toolCallId: "ra983g", messages: [], abortSignal: new AbortController().signal },
      );

      expect(result).toEqual({ error: TOOL_DATA_FAILURE_SENTENCE });
      expect(JSON.stringify(result)).not.toContain("x-api-key");
      const lines = spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(lines).toContainEqual({
        event: "ai_tool_error",
        tool: "matchManufacturers",
        kind: "data",
        code: "data_operation",
        detail: "invalid x-api-key",
      });
    } finally {
      spy.mockRestore();
    }
  });
});

// --- Tool merge safety ---

describe("Quote tools merge safety", () => {
  it("should have no name collision between quote tools and status tools", () => {
    const env = createMockEnv();
    const quoteTools = createQuoteTools(env, testActor("user-1"));
    const statusTools = createQuoteStatusTools(env, "user-1");

    const quoteToolNames = Object.keys(quoteTools);
    const statusToolNames = Object.keys(statusTools);

    for (const name of statusToolNames) {
      expect(quoteToolNames).not.toContain(name);
    }
  });

  it("should merge without overwriting", () => {
    const env = createMockEnv();
    const merged = {
      ...createQuoteTools(env, testActor("user-1")),
      ...createQuoteStatusTools(env, "user-1"),
    };

    expect(merged).toHaveProperty("generateQuoteRequest");
    expect(merged).toHaveProperty("matchManufacturers");
    expect(merged).toHaveProperty("getQuoteStatus");
  });
});
