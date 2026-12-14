/**
 * Tests for UIMessage format support in POST /api/v1/ai/chat.
 * Sprint 4: Route now accepts both CoreMessage and UIMessage formats.
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import type { ModelMessage } from "ai";
// EBATT-564 (#1278): load the chat route's module graph ONCE, during collection,
// instead of after a module-registry reset inside every case's 10 s hook. The vi.mock
// calls below are hoisted above these imports.
import * as providerMod from "@/lib/ai/provider";
import * as routeMod from "@/app/api/v1/ai/chat/route";
import { collectEarlierToolResults } from "@/lib/ai/reply-check/turn-history";

// Mock next/server
vi.mock("next/server", () => ({
  NextResponse: {
    json: (body: unknown, opts?: { status?: number; headers?: Headers }) => ({
      body,
      status: opts?.status ?? 200,
      headers: opts?.headers ?? new Headers(),
    }),
  },
  NextRequest: vi.fn(),
}));

// Mock build-version
vi.mock("@/lib/build-version", () => ({
  BUILD_VERSION: "test-version",
}));

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
  authenticateRequestAllowAnon: (...args: unknown[]) => mockAuth(...args),
}));

// Mock rate-limit + fingerprint (EBATT-216 Sprint 2) — passthrough for authed tests
vi.mock("@/lib/rate-limit/rolling-window", () => ({
  checkRollingWindow: vi.fn(() => ({ allowed: true, retryAfterSec: 0 })),
  recordHit: vi.fn(),
}));
vi.mock("@/lib/auth/fingerprint", () => ({
  extractFingerprintInputs: vi.fn(() => ({ userAgent: null, ip: null, acceptLanguage: null })),
  computeFingerprint: vi.fn(async () => "fp-test"),
}));

// Mock AI provider
vi.mock("@/lib/ai/provider", () => ({
  createProvider: vi.fn(() => vi.fn()),
  getAIEnv: vi.fn(),
  DEFAULT_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-221 Sprint 2: chat-store (via model-router) imports FAST_MODEL.
  FAST_MODEL: "claude-haiku-4-5-20251001",
  // EBATT-477 Sprint 1: the AI tools (via the route) import UTILITY_MODEL;
  // the mock must export it or the route's import graph throws under vitest.
  UTILITY_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-928 Sprint 1: provider-options imports all four lane ids; the mock must export
  // INTERVIEWER_MODEL too or the route's import graph throws under vitest.
  INTERVIEWER_MODEL: "claude-sonnet-4-5-20250514",
}));

// Mock streamText — capture args to verify both stream types work
const mockStreamText = vi.fn((_opts: unknown) => ({
  toTextStreamResponse: vi.fn(() => new Response("text-stream", { status: 200 })),
  toUIMessageStreamResponse: vi.fn(() => new Response("ui-stream", { status: 200 })),
}));
const convertToModelMessagesSpy = vi.fn(async (msgs: unknown, _opts?: unknown): Promise<unknown[]> =>
  (msgs as Array<{ role: string; parts?: Array<{ type: string; text?: string }> }>).map((m) => ({
    role: m.role,
    content: m.parts?.filter((p) => p.type === "text").map((p) => ({ type: "text" as const, text: p.text ?? "" })) ?? [],
  }))
);
vi.mock("ai", () => ({
  streamText: (opts: unknown) => mockStreamText(opts),
  stepCountIs: (n: number) => ({ type: "stepCount", count: n }),
  convertToModelMessages: (msgs: unknown, opts?: unknown) => convertToModelMessagesSpy(msgs, opts),
  tool: (t: unknown) => t,
}));

// Mock server-only
vi.mock("server-only", () => ({}));
// EBATT-683 Sprint 2: the route filters its tools by the site's owner-org access. Pin the
// operator access (every manifest tool) so this file's tool sets are today's; the filter stays real.
vi.mock("@/lib/ai/tool-manifest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tool-manifest")>()),
  siteToolAccessOrClosed: vi.fn(async () => ({ kind: "operator" })),
}));

// Mock calculation engine
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(() => null),
}));

// Mock battery queries
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(() => ({ batteries: [], pagination: { page: 1, limit: 10, total: 0, total_pages: 0 } })),
  getBatteryById: vi.fn(() => null),
  getManufacturers: vi.fn(() => []),
}));

// Mock cache — passthrough
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock context pruner — mutable delegate so the EBATT-3361 route tests can make it
// actually drop messages; reset to the identity in afterEach.
const pruner = vi.hoisted(() => ({
  pruneModelMessages: (msgs: unknown[]): unknown[] => msgs,
  pruneMessages: (msgs: unknown[]): unknown[] => msgs,
}));
vi.mock("@/lib/ai/context-pruner", () => ({
  pruneMessages: (msgs: unknown[]) => pruner.pruneMessages(msgs),
  pruneModelMessages: (msgs: unknown[]) => pruner.pruneModelMessages(msgs),
}));

// EBATT-3361: capture the history handed to the reply check without changing the
// rest of the transform module.
const replyCheckCapture = vi.hoisted(() => ({ messages: [] as unknown[] }));
vi.mock("@/lib/ai/reply-check/transform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/ai/reply-check/transform")>();
  return {
    ...actual,
    replyCheckHistory: (messages: unknown[]) => {
      replyCheckCapture.messages = messages;
      return actual.replyCheckHistory(messages as never);
    },
  };
});

function createMockRequest(body: unknown): any {
  return {
    headers: new Headers({ "Content-Type": "application/json" }),
    json: () => Promise.resolve(body),
    url: "https://ebatt.ai/api/v1/ai/chat",
  };
}

const VALID_AUTH = {
  success: true,
  anon: false,
  context: { userId: "user-1", email: "test@example.com", authMethod: "session", tenantId: "ebatt", rateLimitTier: "free" },
  tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt.ai", displayName: "eBatt.ai", fromEmail: "eBatt.ai <reports@ebatt.ai>", replyToEmail: "support@ebatt.ai", stripeProductPrefix: "eBatt.ai", sourceSite: "ebatt.ai" },
};

const VALID_ENV = {
  ANTHROPIC_API_KEY: "sk-ant-test",
  DB: { prepare: vi.fn() },
};

// Advanced 61 s per case (beyond the route's 60 s per-user window, route.ts:66-90),
// which now lives as long as this file.
let clockMs = Date.now();
afterAll(() => {
  vi.useRealTimers();
});

describe("POST /api/v1/ai/chat — UIMessage format", () => {
  const { POST } = routeMod;
  const getAIEnv: any = vi.mocked(providerMod.getAIEnv);

  // resetAllMocks returns every vi.fn to its creation-time implementation, as the
  // re-run vi.mock factories used to.
  beforeEach(() => {
    vi.resetAllMocks();
    clockMs += 61_000;
    vi.setSystemTime(clockMs);
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);
    replyCheckCapture.messages = [];
  });

  afterEach(() => {
    pruner.pruneModelMessages = (msgs) => msgs;
    pruner.pruneMessages = (msgs) => msgs;
    replyCheckCapture.messages = [];
  });

  it("should accept UIMessage format with parts array", async () => {
    const req = createMockRequest({
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "What VRLA batteries do you have?" }],
        },
      ],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  it("should still accept CoreMessage format (backward compat)", async () => {
    const req = createMockRequest({
      messages: [{ role: "user", content: "What VRLA batteries do you have?" }],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  it("should call toUIMessageStreamResponse (not toTextStreamResponse)", async () => {
    const req = createMockRequest({
      messages: [{ role: "user", content: "hello" }],
    });
    await POST(req);

    const callResult = mockStreamText.mock.results[0]?.value;
    expect(callResult.toUIMessageStreamResponse).toHaveBeenCalledTimes(1);
    expect(callResult.toTextStreamResponse).not.toHaveBeenCalled();
  });

  it("should return 400 for UIMessage with missing id", async () => {
    const req = createMockRequest({
      messages: [
        {
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
    });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 for UIMessage with empty parts", async () => {
    const req = createMockRequest({
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [],
        },
      ],
    });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should pass converted messages to streamText for UIMessage format", async () => {
    const req = createMockRequest({
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "Find 48V batteries" }],
        },
      ],
    });
    await POST(req);

    expect(mockStreamText).toHaveBeenCalledTimes(1);
    const opts = mockStreamText.mock.calls[0][0] as any;
    // Should have converted messages (from convertToModelMessages mock)
    expect(opts.messages).toBeDefined();
    expect(opts.messages[0].role).toBe("user");
  });

  it("should invoke convertToModelMessages with ignoreIncompleteToolCalls: true (BUG-FIX-34 regression)", async () => {
    const req = createMockRequest({
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "hello" }],
        },
      ],
    });
    await POST(req);

    expect(convertToModelMessagesSpy).toHaveBeenCalledTimes(1);
    expect(convertToModelMessagesSpy).toHaveBeenCalledWith(
      expect.any(Array),
      { ignoreIncompleteToolCalls: true }
    );
  });

  it("should pass a prepareStep callback that normalises empty tool-call inputs (BUG-FIX-149 regression)", async () => {
    const req = createMockRequest({
      messages: [{ role: "user", content: "What should I check before installing?" }],
    });
    await POST(req);

    expect(mockStreamText).toHaveBeenCalledTimes(1);
    const opts = mockStreamText.mock.calls[0][0] as any;
    expect(typeof opts.prepareStep).toBe("function");

    // Synthetic step-2 messages: assistant tool-call with input: undefined
    // (paired with tool-result so the sanitiser keeps it).
    const stepMessages = [
      { role: "user", content: "What should I check before installing?" },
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

    const prepared = await opts.prepareStep({ messages: stepMessages, stepNumber: 1, steps: [], model: {}, experimental_context: undefined });
    expect(prepared.messages).toBeDefined();
    const toolCall = (prepared.messages[1].content as Array<Record<string, unknown>>)[0];
    expect(toolCall.input).toEqual({});
  });

  it("should handle multi-turn UIMessage conversation", async () => {
    const req = createMockRequest({
      messages: [
        {
          id: "msg-1",
          role: "user",
          parts: [{ type: "text", text: "Find VRLA batteries" }],
        },
        {
          id: "msg-2",
          role: "assistant",
          parts: [{ type: "text", text: "I found several VRLA models." }],
        },
        {
          id: "msg-3",
          role: "user",
          parts: [{ type: "text", text: "Show me the 12V ones" }],
        },
      ],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  // EBATT-3361: a long UIMessage chat whose first tool result the pruner drops must still
  // seed the reply check with that result, while streamText keeps getting the pruned prompt.
  it("should seed the reply check with the pre-prune tool result while streamText gets the pruned prompt", async () => {
    const history = [
      {
        role: "assistant",
        content: [{ type: "tool-call", toolCallId: "c1", toolName: "calculateIEEE485", input: {} }],
      },
      {
        role: "tool",
        content: [
          { type: "tool-result", toolCallId: "c1", toolName: "calculateIEEE485", output: { backupDuration: 8 } },
        ],
      },
      { role: "user", content: "Backup time was 8 h before the change." },
    ];
    convertToModelMessagesSpy.mockResolvedValueOnce(history);
    pruner.pruneModelMessages = (msgs) => msgs.filter((m) => (m as { role?: string }).role !== "tool");

    const req = createMockRequest({
      messages: [{ id: "msg-1", role: "user", parts: [{ type: "text", text: "hello" }] }],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);

    const opts = mockStreamText.mock.calls[0][0] as { messages: Array<{ role: string }> };
    expect(opts.messages.some((m) => m.role === "tool")).toBe(false);

    expect(replyCheckCapture.messages).toContainEqual(expect.objectContaining({ role: "tool" }));
    expect(collectEarlierToolResults(replyCheckCapture.messages as ModelMessage[])).toContainEqual(
      expect.objectContaining({ output: { backupDuration: 8 } }),
    );
  });

  // EBATT-3361 guard: the CoreMessage lane passes the pre-prune history too.
  it("should pass the pre-prune CoreMessage history to the reply check", async () => {
    pruner.pruneMessages = (msgs) => msgs.slice(1);

    const req = createMockRequest({
      messages: [
        { role: "system", content: "system preamble" },
        { role: "user", content: "hello" },
      ],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);

    const opts = mockStreamText.mock.calls[0][0] as { messages: Array<{ role: string; content: unknown }> };
    expect(opts.messages).toEqual([{ role: "user", content: "hello" }]);
    expect(replyCheckCapture.messages).toHaveLength(2);
  });
});
