/**
 * Tests for POST /api/v1/ai/chat route.
 * Tests auth gating, validation, rate limiting, and tool injection.
 * Does NOT test actual LLM calls (that requires integration tests).
 */
import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { NoSuchToolError } from "ai";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import { assistantBasePrompt } from "@/lib/ai/persona";
import {
  buildUnregisteredToolNote,
  isAdvertisableTool,
  UNREGISTERED_TOOL_NOTE_HEADING,
} from "@/lib/ai/unregistered-tool-note";
import { UNAVAILABLE_TOOL_STUB } from "@/lib/ai/unregistered-tool-repair";
import { BASE_TOOLS, GATED_TOOLS } from "@/lib/ai/tool-manifest";
import { WORKFLOW_TIER_TOOL_NAMES } from "@/lib/ai/tools";
import { failureSentence } from "@/lib/project-documents/extraction-failure";
// EBATT-564 (#1278): load the chat route's module graph ONCE, while vitest
// collects this file, where no hook or case budget applies. Every case used to
// clear the module registry and load this graph again inside a 10 s hook. The
// vi.mock calls below are hoisted above these imports, so the route still sees
// every mock.
import * as providerMod from "@/lib/ai/provider";
import * as store from "@/lib/ai/chat-store";
import { calculateIEEE485BatterySize } from "@/lib/calculations/server/engine-ieee485";
import * as routeMod from "@/app/api/v1/ai/chat/route";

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

// Mock rate-limit rolling-window (passthrough — existing tests test authed path)
vi.mock("@/lib/rate-limit/rolling-window", () => ({
  checkRollingWindow: vi.fn(() => ({ allowed: true, retryAfterSec: 0 })),
  recordHit: vi.fn(),
}));

// Mock fingerprint
vi.mock("@/lib/auth/fingerprint", () => ({
  extractFingerprintInputs: vi.fn(() => ({ userAgent: null, ip: null, acceptLanguage: null })),
  computeFingerprint: vi.fn(async () => "fp-test"),
}));

// Mock AI provider
vi.mock("@/lib/ai/provider", () => ({
  createProvider: vi.fn(() => vi.fn()),
  getAIEnv: vi.fn(),
  DEFAULT_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-221 Sprint 2: chat-store (via model-router) imports FAST_MODEL; the
  // mock must export it or the route's import graph throws under vitest.
  FAST_MODEL: "claude-haiku-4-5-20251001",
  // EBATT-477 Sprint 1: the AI tools (via the route) import UTILITY_MODEL;
  // the mock must export it or the route's import graph throws under vitest.
  UTILITY_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-928 Sprint 1: provider-options imports all four lane ids; the mock must export
  // INTERVIEWER_MODEL too or the route's import graph throws under vitest.
  INTERVIEWER_MODEL: "claude-sonnet-4-5-20250514",
}));

// Mock streamText — capture args to verify tools are passed
const mockStreamText = vi.fn((_opts: unknown) => ({
  toTextStreamResponse: vi.fn(() => new Response("streamed", { status: 200 })),
  toUIMessageStreamResponse: vi.fn(() => new Response("streamed-ui", { status: 200 })),
}));
vi.mock("ai", async (importOriginal) => ({
  // #2300 attempt 4: the repair cases construct a real NoSuchToolError, so the mock
  // re-exports just that class from the real module; every other member is unchanged.
  NoSuchToolError: (await importOriginal<typeof import("ai")>()).NoSuchToolError,
  streamText: (opts: unknown) => mockStreamText(opts),
  stepCountIs: (n: number) => ({ type: "stepCount", count: n }),
  convertToModelMessages: async (msgs: unknown[]) => msgs.map((m: any) => ({
    role: m.role,
    content: m.parts?.filter((p: any) => p.type === "text").map((p: any) => ({ type: "text", text: p.text })) ?? m.content,
  })),
  tool: (t: unknown) => t,
}));

// EBATT-792 Sprint 2: VALID_ENV.DB is a bare `{ prepare: vi.fn() }` with no `.bind`, so the
// route's started-reply wiring would log one count error per projectId POST. Inert on purpose:
// the helper's own DB behaviour is covered by started-reply.test.ts and the persistence suite.
vi.mock("@/lib/ai/started-reply", () => ({
  beginStartedReply: async () => null,
  releaseStartedReply: async () => {},
  releaseOnStreamError: () => () => {},
}));

// Mock server-only (imported by calculation engine)
vi.mock("server-only", () => ({}));
// EBATT-683 Sprint 2: the route filters its tools by the site's owner-org access. The mock
// closes over a hoisted value rather than a queued mockResolvedValue, because beforeEach's
// vi.resetAllMocks() drops queued values but keeps the factory implementation. Default is
// operator (every manifest tool), so the 25/63/34 lane pins are today's; T2-13 swaps it.
const siteAccess = vi.hoisted(() => ({
  current: { kind: "operator" } as import("@/lib/ai/tool-manifest").SiteToolAccess,
}));
vi.mock("@/lib/ai/tool-manifest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tool-manifest")>()),
  siteToolAccessOrClosed: vi.fn(async () => siteAccess.current),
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

// Mock context pruner — passthrough
vi.mock("@/lib/ai/context-pruner", () => ({
  pruneMessages: (msgs: unknown[]) => msgs,
  pruneModelMessages: (msgs: unknown[]) => msgs,
}));

// EBATT-477 Sprint 5 (plan Phase 3 items 7 + 8a): the pcPreamble and chatContext
// fragments only reach streamText when a projectId resolves to a real project
// and to a persisted thread. Both modules are PARTIAL mocks (importOriginal is
// spread back in) so every other consumer — design-tools reads
// project-context/queries, project-context.ts reads chat-store's
// extractTextFromContent — keeps its real implementation, and the fragments are
// still built by the real builders rather than by a fixture string.
const mockGetProjectContext = vi.fn(async () => null as unknown);
vi.mock("@/lib/project-context/queries", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/project-context/queries")>()),
  getProjectContext: (...args: unknown[]) => mockGetProjectContext(...(args as [])),
}));

const MOCK_THREAD = {
  id: "thread-1",
  tenant_id: "ebatt",
  user_id: "user-1",
  project_context_id: "proj-1",
  status: "active" as const,
  total_turns: 2,
  last_compacted_at: null,
  last_message_at: null,
  created_at: 0,
  archived_at: null,
  deleted_at: null,
};

const mockLoadActiveThreadForUser = vi.fn(async () => ({
  thread: MOCK_THREAD,
  messages: [],
  checkpoint: null,
}) as unknown);
vi.mock("@/lib/ai/chat-store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/chat-store")>()),
  getOrCreateActiveThread: vi.fn(async () => MOCK_THREAD),
  getThreadCapStatus: vi.fn(async () => ({ exceeded: false, warning: false })),
  loadActiveThreadForUser: (...args: unknown[]) => mockLoadActiveThreadForUser(...(args as [])),
  appendTurn: vi.fn(async () => ({ turn_index: 3 })),
  maybeCompactThread: vi.fn(async () => undefined),
}));

// EBATT-518: the route gates its lanes through these primitives before any other
// read. Since EBATT-552 (PRD D1) the route passes only the project lane, so
// verifyProjectWorkflowOwnership must never be called here; the workflow lane is
// unit-tested in the gate module's own tests. Default-allow keeps every projectId
// case on the path it was written for; refusal cases opt in with
// mockResolvedValueOnce(false). PARTIAL: the tool factories keep this module's
// other exports.
const mockVerifyProjectContextOwnership = vi.fn(async (..._args: unknown[]) => true);
const mockVerifyProjectWorkflowOwnership = vi.fn(async (..._args: unknown[]) => true);
vi.mock("@/lib/doc-register/ownership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/doc-register/ownership")>()),
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyProjectContextOwnership(...args),
  verifyProjectWorkflowOwnership: (...args: unknown[]) => mockVerifyProjectWorkflowOwnership(...args),
}));

function createMockRequest(body: unknown): any {
  return {
    headers: new Headers({ "Content-Type": "application/json" }),
    json: () => Promise.resolve(body),
    url: "https://ebatt.ai/api/v1/ai/chat",
  };
}

function createBadJsonRequest(): any {
  return {
    headers: new Headers({ "Content-Type": "application/json" }),
    json: () => Promise.reject(new Error("Invalid JSON")),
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

// Per-case isolation without re-importing. vi.resetAllMocks() returns every
// vi.fn to the implementation it was created with and drops queued Once values,
// which is what re-running the vi.mock factories used to give each case. The
// mocked-clock step empties route.ts's module-level per-user window
// (10 requests / 60 s, route.ts:66-90), which now lives as long as this file.
// 125 s, not 61 s: "should reset after window expires" advances its own clock
// 61 s, leaving a window that closes 121 s after that case starts.
let clockMs = Date.now();
beforeEach(() => {
  vi.resetAllMocks();
  clockMs += 125_000;
  vi.setSystemTime(clockMs);
});
afterAll(() => {
  vi.useRealTimers();
});

describe("POST /api/v1/ai/chat", () => {
  const { POST } = routeMod;
  const getAIEnv: any = vi.mocked(providerMod.getAIEnv);

  it("should return 503 when AI env is not configured", async () => {
    getAIEnv.mockReturnValue(null);
    const req = createMockRequest({ messages: [{ role: "user", content: "hi" }] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.status).toBe(503);
  });

  it("should return 401 when not authenticated", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue({ success: false, error: "Not authenticated", status: 401 });

    const req = createMockRequest({ messages: [{ role: "user", content: "hi" }] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.status).toBe(401);
  });

  it("should return 400 when messages key is missing", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({});
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 when messages array is empty", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({ messages: [] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 when message has invalid role", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({ messages: [{ role: "invalid", content: "hi" }] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 when message content is empty string", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({ messages: [{ role: "user", content: "" }] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 when message is missing content field", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({ messages: [{ role: "user" }] });
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should return 400 when request body is not valid JSON", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createBadJsonRequest();
    const res = (await POST(req)) as any;
    expect(res.body.success).toBe(false);
    expect(res.body.error.type).toBe("validation_error");
  });

  it("should stream a response for valid authenticated request", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({
      messages: [{ role: "user", content: "What VRLA batteries do you have?" }],
    });
    const res = await POST(req);
    expect(res.status).toBe(200);
  });

  it("should pass tools and stopWhen to streamText", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({
      messages: [{ role: "user", content: "Search for VRLA batteries" }],
    });
    await POST(req);

    expect(mockStreamText).toHaveBeenCalledTimes(1);
    const callArgs = mockStreamText.mock.calls[0] as any[];
    const opts = callArgs[0];
    expect(opts.tools).toBeDefined();
    expect(opts.stopWhen).toBeDefined();
    expect(opts.tools.searchBatteries).toBeDefined();
    expect(opts.tools.getBatteryDetail).toBeDefined();
    expect(opts.tools.compareBatteries).toBeDefined();
    expect(opts.tools.listManufacturers).toBeDefined();
    expect(opts.tools.calculateIEEE485).toBeDefined();
    expect(opts.tools.getDischargeRate).toBeDefined();
  });

  // EBATT-949 Sprint 3: raised 8192 -> 16000; thinking at medium shares the budget.
  it("should pass maxOutputTokens: 16000 to streamText", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({
      messages: [{ role: "user", content: "hi" }],
    });
    await POST(req);

    const opts = (mockStreamText.mock.calls[0] as any[])[0];
    expect(opts.maxOutputTokens).toBe(16000);
  });

  // EBATT-949 Sprint 2: the reply check runs first, then the refusal transform,
  // so the injected refusal line is not itself reply-checked.
  it("should pass a two-element experimental_transform array", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));

    const opts = (mockStreamText.mock.calls[0] as any[])[0];
    expect(Array.isArray(opts.experimental_transform)).toBe(true);
    expect(opts.experimental_transform).toHaveLength(2);
    expect(opts.experimental_transform.every((transform: unknown) => typeof transform === "function")).toBe(true);
  });

  // EBATT-477 Sprint 3 — providerOptions, moved to OD-57.1 values in Sprint 3.
  // This suite mocks `@/lib/ai/provider` with a fake DEFAULT_MODEL; model-router
  // and provider-options both read it through that same mock, so it stays
  // self-consistent. Assert on the SHAPE of providerOptions, never on a model
  // literal.
  describe("providerOptions (EBATT-477 Sprint 3)", () => {
    /** A long turn; every router branch is the chat lane after OD-57.3. */
    const SUBSTANTIVE_PROMPT =
      "Please size a 125 VDC substation battery for a four-hour duty cycle with " +
      "a 30 A continuous load and a 200 A one-minute inrush, and explain how the " +
      "IEEE 485 aging and temperature correction factors apply to the result.";

    it("should pass adaptive thinking at medium effort with the default fallback", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      await POST(createMockRequest({ messages: [{ role: "user", content: SUBSTANTIVE_PROMPT }] }));

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.providerOptions?.anthropic?.thinking?.type).toBe("adaptive");
      expect(opts.providerOptions?.anthropic?.effort).toBe("medium");
      expect(opts.providerOptions?.anthropic?.fallbacks).toBe("default");
    });

    it("should not half-ship Sprint 5 — no cacheControl in providerOptions", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      await POST(createMockRequest({ messages: [{ role: "user", content: SUBSTANTIVE_PROMPT }] }));

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.providerOptions?.anthropic).not.toHaveProperty("cacheControl");
    });
  });

  // EBATT-477 Sprint 5 — the cache-partitioned system prompt. The pre-Sprint-5
  // route PREPENDED every per-request fragment onto the base, so the prefix
  // differed on every turn and cacheReadTokens measured 0 in production.
  describe("cache-partitioned system prompt (EBATT-477 Sprint 5)", () => {
    const ADDENDUM = "STARTER INTENT: help the user size a UPS battery bank.";

    async function systemOf(body: Record<string, unknown>): Promise<any[]> {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      await POST(createMockRequest(body));
      return (mockStreamText.mock.calls[0] as any[])[0].system;
    }

    it("should pass `system` as an ARRAY, not a string", async () => {
      // Load-bearing: ai@6 drops providerOptions entirely when `system` is a
      // string, so a string system can never carry a cache breakpoint.
      const system = await systemOf({ messages: [{ role: "user", content: "hi" }] });
      expect(Array.isArray(system)).toBe(true);
      expect(system[0].role).toBe("system");
    });

    it("should make block 0 exactly the static base prompt with the breakpoint", async () => {
      const system = await systemOf({ messages: [{ role: "user", content: "hi" }] });
      expect(system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      expect(system[0].providerOptions).toEqual({
        anthropic: { cacheControl: { type: "ephemeral" } },
      });
    });

    // EBATT-683 T1-8: a branded Site gets its own persona in block 0; eBatt's stays the constant.
    it("should start block 0 with the Site persona when the tenant has a product name", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        tenant: {
          ...VALID_AUTH.tenant,
          id: "kereru",
          displayName: "Kereru Power",
          productName: "Kereru Power Standby DC Power System Configurator",
        },
      });
      await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));
      const system = (mockStreamText.mock.calls[0] as any[])[0].system;
      expect(system[0].content.startsWith("You are the Kereru Power Standby DC Power System Configurator assistant.")).toBe(true);
      expect(system[0].content).not.toContain("eBatt.ai's battery engineering assistant");
      expect(system[0].providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    });

    // #2300 (A1): this lane registers fewer tools than the base prompt names, so
    // it now gets exactly one volatile block: the unregistered-tool note.
    it("should add only the unregistered-tool note for a signed-in chat with no project", async () => {
      const system = await systemOf({ messages: [{ role: "user", content: "hi" }] });
      expect(system).toHaveLength(2);
      expect(system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      expect(system[0].providerOptions).toEqual({
        anthropic: { cacheControl: { type: "ephemeral" } },
      });
      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(system[1].content).toBe(
        buildUnregisteredToolNote(BATTERY_ASSISTANT_PROMPT, Object.keys(opts.tools), "signedIn"),
      );
      expect(system[1].content).toContain("`assessDesignRisk`");
      expect(system[1].providerOptions).toBeUndefined();
    });

    it("should emit only the cached block when the lane registers every advertised tool", async () => {
      const system = await systemOf({
        messages: [{ role: "user", content: "hi" }],
        projectId: "proj-1",
      });
      expect(system).toHaveLength(1);
    });

    it("should name project-tier tools in the volatile block for an anonymous request", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });
      await POST(
        createMockRequest({
          messages: [{ role: "user", content: "Assess the design risk of my system" }],
        }),
      );
      const system = (mockStreamText.mock.calls[0] as any[])[0].system;
      expect(system).toHaveLength(2);
      expect(system[0].content).toBe(assistantBasePrompt(VALID_AUTH.tenant));
      expect(system[0].providerOptions).toEqual({
        anthropic: { cacheControl: { type: "ephemeral" } },
      });
      expect(system[1].content).toContain(UNREGISTERED_TOOL_NOTE_HEADING);
      expect(system[1].content).toContain("`assessDesignRisk`");
      expect(system[1].content).toContain("sign in");
    });

    it("should keep per-request text OUT of the cached block and in block 1", async () => {
      const system = await systemOf({
        messages: [{ role: "user", content: "hi" }],
        intentSystemAddendum: ADDENDUM,
      });
      expect(system).toHaveLength(2);
      // Content preserved (the reorder must not drop a fragment) ...
      expect(system[1].content).toContain(ADDENDUM);
      // ... and the cached prefix stays byte-identical regardless of it.
      expect(system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      expect(system[0].content).not.toContain(ADDENDUM);
      expect(system[1].providerOptions).toBeUndefined();
    });

    it("should append the autoInvokeTool hint last, inside the volatile block", async () => {
      const system = await systemOf({
        messages: [{ role: "user", content: "hi" }],
        intentSystemAddendum: ADDENDUM,
        autoInvokeTool: "calculateIEEE485",
      });
      expect(system[1].content).toContain(ADDENDUM);
      expect(system[1].content.trimEnd()).toMatch(
        /invoke the `calculateIEEE485` tool before replying in prose\.$/,
      );
    });

    it("should keep the cached prefix stable across two differing turns", async () => {
      // The property that actually makes the cache hit: turn-to-turn prefix
      // identity. Asserted directly rather than inferred from the fragments.
      const a = await systemOf({ messages: [{ role: "user", content: "hi" }] });
      mockStreamText.mockClear();
      const b = await systemOf({
        messages: [{ role: "user", content: "a completely different question" }],
        intentSystemAddendum: ADDENDUM,
      });
      expect(b[0].content).toBe(a[0].content);
      expect(b[0].providerOptions).toEqual(a[0].providerOptions);
    });

    // Plan Phase 3 item 7. route.ts pushes `pcPreamble` onto the volatile tail
    // instead of prepending it onto the base; plan §"Definition of Failure"
    // makes a dropped fragment a failure, so the branch needs a live guard.
    it("should keep the EBATT-208 project-context preamble in block 1, never in block 0", async () => {
      mockGetProjectContext.mockResolvedValueOnce({
        id: "proj-1",
        stage: 1,
        name: "Riverbend Substation",
        application: "substation switchgear DC supply",
      });

      const system = await systemOf({
        messages: [{ role: "user", content: "hi" }],
        projectId: "proj-1",
      });

      expect(system).toHaveLength(2);
      expect(system[1].content).toContain("ACTIVE PROJECT CONTEXT (id=proj-1, stage=1)");
      expect(system[1].content).toContain("Riverbend Substation");
      // The cached prefix must stay byte-identical to the build-time constant.
      expect(system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      expect(system[0].content).not.toContain("Riverbend Substation");
    });

    // Plan Phase 3 item 8a. Same class as the above for the EBATT-221
    // conversation-memory fragment — the one whose prepend caused the original
    // cache miss. Losing it silently degrades every authenticated multi-turn
    // chat with no test failure and no log line.
    it("should keep the EBATT-221 chat-memory context in block 1, never in block 0", async () => {
      const RECALLED = "Design a 48 V telecom string for 8 hours of autonomy.";
      mockLoadActiveThreadForUser.mockResolvedValueOnce({
        thread: MOCK_THREAD,
        checkpoint: null,
        messages: [
          {
            id: "msg-1",
            thread_id: "thread-1",
            turn_index: 0,
            role: "user",
            content_json: JSON.stringify(RECALLED),
            tool_calls_json: null,
            tool_results_json: null,
            created_at: 0,
          },
        ],
      });

      const system = await systemOf({
        messages: [{ role: "user", content: "carry on" }],
        projectId: "proj-1",
      });

      expect(system).toHaveLength(2);
      expect(system[1].content).toContain("## Recent conversation turns");
      expect(system[1].content).toContain(RECALLED);
      expect(system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      expect(system[0].content).not.toContain(RECALLED);
    });

    it("should define onFinish for an unpersisted turn and tolerate a missing totalUsage", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.onFinish).toBeDefined();
      await expect(
        opts.onFinish({ text: "ok", toolCalls: [], toolResults: [] }),
      ).resolves.toBeUndefined();
    });

    // OD-57 amendment 5: the usage line records the model the provider answered
    // with, not just the routed id. Claim ↔ effect: the field is on the line.
    it("should record responseModelId on the ai_chat_usage line", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const originalLog = console.log;
      const lines: string[] = [];
      console.log = ((...args: unknown[]) => {
        lines.push(String(args[0]));
      }) as typeof console.log;
      try {
        await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));

        const opts = (mockStreamText.mock.calls[0] as any[])[0];
        await opts.onFinish({
          text: "ok",
          toolCalls: [],
          toolResults: [],
          totalUsage: undefined,
          response: { modelId: "claude-opus-5-5" },
        });
      } finally {
        console.log = originalLog;
      }

      const usageLine = lines.find((line) => line.includes('"event":"ai_chat_usage"'));
      expect(usageLine).toBeDefined();
      expect(JSON.parse(usageLine as string)).toMatchObject({
        event: "ai_chat_usage",
        responseModelId: "claude-opus-5-5",
      });
    });
  });

  it("should include X-Build-Version in response headers", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    const req = createMockRequest({
      messages: [{ role: "user", content: "hi" }],
    });
    await POST(req);

    const streamResult = mockStreamText.mock.results[0].value;
    expect(streamResult.toUIMessageStreamResponse).toHaveBeenCalledWith(
      expect.objectContaining({
        headers: expect.objectContaining({ "X-Build-Version": "test-version" }),
      }),
    );
  });

  // EBATT-777 Sprint 3 (A1): the mocked toUIMessageStreamResponse ignores its options, so the
  // request id is read from the options' headers, not from the mocked response.
  it("should pass an onError that answers with eBatt's sentence and the request id, and keep tool errors unredacted", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    try {
      await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));

      const streamResult = mockStreamText.mock.results[0].value;
      const opts = streamResult.toUIMessageStreamResponse.mock.calls[0][0] as {
        headers: Record<string, string>;
        onError: (error: unknown) => string;
        redactToolErrors?: boolean;
      };
      expect(opts.redactToolErrors).toBe(false);
      const rid = opts.headers["X-Request-Id"];
      expect(rid).toHaveLength(16);
      expect(opts.onError({ statusCode: 401 })).toBe(`${failureSentence("provider_auth")} Reference: ${rid}.`);
    } finally {
      errorSpy.mockRestore();
    }
  });

  // EBATT-792 Sprint 2 (amendment 1, Decision S1): the release hangs off streamText's stream-level
  // onError; the UI mapper keeps chatStreamErrorText and `redactToolErrors: false` untouched.
  it("should pass a streamText onError while the UI options stay redacted-as-today", async () => {
    getAIEnv.mockReturnValue(VALID_ENV);
    mockAuth.mockResolvedValue(VALID_AUTH);

    await POST(createMockRequest({ messages: [{ role: "user", content: "hi" }] }));

    const streamOpts = (mockStreamText.mock.calls[0] as any[])[0];
    expect(typeof streamOpts.onError).toBe("function");
    const uiOpts = mockStreamText.mock.results[0].value
      .toUIMessageStreamResponse.mock.calls[0][0];
    expect(uiOpts.redactToolErrors).toBe(false);
    expect(typeof uiOpts.onError).toBe("function");
  });

  // EBATT-258: applyExtractedLoads tool-lane gating. The propose-only load-
  // extraction tool must be reachable whenever an authenticated project is
  // active (projectId), independent of workflowId — and must NOT be reachable
  // without a project, nor for anonymous callers (who never receive project
  // tools; route.ts drops projectId for anon). Mirrors the searchBatteries
  // capture pattern: opts = mockStreamText.mock.calls[0][0].
  describe("applyExtractedLoads tool-lane (EBATT-258)", () => {
    it("registers applyExtractedLoads for an authed request with projectId and no workflowId", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const req = createMockRequest({
        messages: [{ role: "user", content: "Apply this load schedule: Inverter, continuous, 4kW, 60min" }],
        projectId: "proj-1",
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.applyExtractedLoads).toBeDefined();
    });

    it("does NOT register applyExtractedLoads for an authed request with neither projectId nor workflowId", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const req = createMockRequest({
        messages: [{ role: "user", content: "What VRLA batteries do you have?" }],
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.applyExtractedLoads).toBeUndefined();
    });

    it("does NOT register applyExtractedLoads for an anonymous request even with projectId in the body", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      // Anon success shape: the route reads auth.anon and auth.context.tenantId
      // (createAllTools is invoked with userId "" for anon). projectId is
      // dropped for anon at route.ts (`!isAnon && typeof body.projectId ...`).
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });

      const req = createMockRequest({
        messages: [{ role: "user", content: "Apply this load schedule: Inverter, continuous, 4kW, 60min" }],
        projectId: "proj-1",
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.applyExtractedLoads).toBeUndefined();
    });

    it("registers applyExtractedLoads exactly once as a propose-only tool with an execute function", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const req = createMockRequest({
        messages: [{ role: "user", content: "Apply this load schedule: Inverter, continuous, 4kW, 60min" }],
        projectId: "proj-1",
      });
      await POST(req);

      expect(mockStreamText).toHaveBeenCalledTimes(1);
      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.applyExtractedLoads).toBeDefined();
      expect(typeof opts.tools.applyExtractedLoads.execute).toBe("function");
    });
  });

  // EBATT-497 Sprint 1: `includeProject` defaults to TRUE in createAllTools, so
  // the anon branch must pass `includeProject: false` explicitly or anonymous
  // callers silently gain the whole project tier. This is a permanent guard —
  // Sprint 2's T6 asserts the same property from the other direction.
  describe("anon lane carries no project tier (EBATT-497)", () => {
    it("does NOT register project-tier tools for an anonymous request", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });

      const req = createMockRequest({
        messages: [{ role: "user", content: "What did you extract from my spec?" }],
        projectId: "proj-1",
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.interpretProjectDocument).toBeUndefined();
      expect(opts.tools.listProjectDocuments).toBeUndefined();
      expect(opts.tools.estimateSystemCost).toBeUndefined();
      expect(opts.tools.readExpertAdvice).toBeUndefined();
      // Sanity: the anon lane still gets the core tools, so the assertions
      // above are about the tier gate and not about an empty tool map.
      expect(opts.tools.searchBatteries).toBeDefined();
    });

    // T6 (EBATT-497 Sprint 2): the absence assertions above name four tools;
    // this pins the whole map so a widening that adds a tool they do not name
    // still fails. 23 core tools + the EBATT-277 checkActiveWorkflow stub +
    // the #2300 explainUnavailableTool repair stub.
    it("registers exactly 25 tools for an anonymous request (23 core + the checkActiveWorkflow and explainUnavailableTool stubs)", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });

      const req = createMockRequest({
        messages: [{ role: "user", content: "What did you extract from my spec?" }],
        projectId: "proj-1",
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(Object.keys(opts.tools)).toHaveLength(25);
      expect(Object.keys(opts.tools)).toContain(UNAVAILABLE_TOOL_STUB);
    });
  });

  // EBATT-497 Sprint 2 (#961): the chat route used to gate the project tool
  // tier on `workflowId`, but the production transport
  // (useBatteryAssistantState) only ever sends `projectId` — so every real
  // project-scoped chat ran with the project tier unregistered while the
  // system prompt still advertised it. These tests pin the three lanes the
  // gate produces. T3 is the red-before/green-after case.
  describe("project tool tier is gated on projectId (EBATT-497 Sprint 2)", () => {
    it("T3: registers the project tier for an authed request with projectId and no workflowId", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const req = createMockRequest({
        messages: [{ role: "user", content: "What did you extract from my spec?" }],
        projectId: "proj-1",
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      // The tool the owner's walkthrough could not reach (#961), plus the rest
      // of the flag-gated project tier and the project-scoped route-level tools.
      expect(opts.tools.interpretProjectDocument).toBeDefined();
      expect(opts.tools.listProjectDocuments).toBeDefined();
      expect(opts.tools.analyzeProjectSpec).toBeDefined();
      expect(opts.tools.getProjectSummary).toBeDefined();
      expect(opts.tools.checkActiveWorkflow).toBeDefined();
      // EBATT-551 (D4): compileDesignPackage is withdrawn; generateProjectPackage stays.
      expect(opts.tools.compileDesignPackage).toBeUndefined();
      expect(opts.tools.generateProjectPackage).toBeDefined();
      // 23 core + 17 project tier + 10 route-level always-on + 13 route-level
      // project-gated (workflowResume 1, package 1, design 9, deliverable 2).
      expect(Object.keys(opts.tools)).toHaveLength(63);
    });

    it("T4: does NOT register the workflow tier for a project-scoped request, with or without workflowId", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      const messages = [{ role: "user", content: "What did you extract from my spec?" }];

      await POST(createMockRequest({ messages, projectId: "proj-1" }));
      await POST(createMockRequest({ messages, projectId: "proj-1", workflowId: "wf-1" }));

      // The fix moves the project tier onto projectId; it does not collapse the
      // gates into "register everything". EBATT-552: a workflowId opens nothing.
      expect(mockStreamText).toHaveBeenCalledTimes(2);
      for (const call of mockStreamText.mock.calls) {
        const opts = (call as any[])[0];
        expect(opts.tools.requestPhaseApproval).toBeUndefined();
        expect(opts.tools.runProjectWorkflow).toBeUndefined();
      }
    });

    it("T5: does NOT widen the authed lane that has neither projectId nor workflowId", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);

      const req = createMockRequest({
        messages: [{ role: "user", content: "What VRLA batteries do you have?" }],
      });
      await POST(req);

      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.interpretProjectDocument).toBeUndefined();
      // 23 core + 10 route-level always-on + the #2300 explainUnavailableTool stub.
      // Regression guard only: this lane is already 34 before the gate change, so a
      // green T5 is NOT evidence that the #961 fix works — T3 is the only test that
      // carries that weight.
      expect(Object.keys(opts.tools)).toHaveLength(34);
      expect(Object.keys(opts.tools)).toContain(UNAVAILABLE_TOOL_STUB);
    });

    // EBATT-683 T2-13: estimateSystemCost is in the project tier, so the project lane is where
    // the site filter is observable. Kereru Power's owner org holds C1-C3, C5, C6 and not C4.
    it("T2-13: drops estimateSystemCost on a site whose owner org lacks C4, keeps it for the operator", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      const messages = [{ role: "user", content: "What will this system cost?" }];
      try {
        siteAccess.current = { kind: "org", capabilities: ["C1", "C2", "C3", "C5", "C6"] };
        await POST(createMockRequest({ messages, projectId: "proj-1" }));
        siteAccess.current = { kind: "operator" };
        await POST(createMockRequest({ messages, projectId: "proj-1" }));
      } finally {
        siteAccess.current = { kind: "operator" };
      }

      expect(mockStreamText).toHaveBeenCalledTimes(2);
      const orgTools = (mockStreamText.mock.calls[0] as any[])[0].tools;
      const operatorTools = (mockStreamText.mock.calls[1] as any[])[0].tools;
      expect(orgTools.estimateSystemCost).toBeUndefined();
      expect(orgTools.searchBatteries).toBeDefined();
      expect(Object.keys(orgTools)).toHaveLength(62);
      expect(operatorTools.estimateSystemCost).toBeDefined();
      expect(operatorTools.searchBatteries).toBeDefined();
      expect(Object.keys(operatorTools)).toHaveLength(63);
    });
  });

  // EBATT-542 Sprint 3 (#1137): in a project chat, calculateIEEE485 takes the held
  // scalars from the saved project. getProjectContext is read twice per turn (the
  // preamble, then the tool's execute), so the fixture is an implementation, reset
  // in `finally` as well as by the file-level vi.resetAllMocks().
  describe("project-lane held inputs (EBATT-542 Sprint 3)", () => {
    const ZR108_PC = {
      id: "proj-1", stage: 9, name: "ZR-108", systemVoltageV: 108, chemistryPreference: "VRLA",
      backupTimeMinutes: 480, temperatureRangeC: { min: 15, max: 30 },
      sizingInputs: { sizingTemperatureC: 15, designMarginFactor: 1.15, agingFactor: 1.25, endOfDischargeVpc: null, designLifeYears: null },
    };
    const MODEL_INPUT = { totalLoadWatts: 2500, autonomyMinutes: 480 };

    it("should reach the IEEE 485 engine with the project's chemistry, temperature, margin, voltage and aging", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      mockGetProjectContext.mockImplementation(async () => ZR108_PC);
      try {
        await POST(createMockRequest({ messages: [{ role: "user", content: "Size it" }], projectId: "proj-1" }));
        const opts = (mockStreamText.mock.calls[0] as any[])[0];
        await opts.tools.calculateIEEE485.execute(MODEL_INPUT, { toolCallId: "t1", messages: [] });
        const calls = vi.mocked(calculateIEEE485BatterySize).mock.calls as unknown[][];
        expect(calls[0].slice(1, 6)).toEqual(["vrla", 15, 1.15, 108, 1.25]);
      } finally {
        mockGetProjectContext.mockImplementation(async () => null);
      }
    });

    it("should leave the project-less authed lane unwrapped", async () => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      await POST(createMockRequest({ messages: [{ role: "user", content: "Size it" }] }));
      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(opts.tools.calculateIEEE485.inputSchema.safeParse(MODEL_INPUT).success).toBe(false);
      expect(Object.keys(opts.tools)).toHaveLength(34);
      expect(Object.keys(opts.tools)).toContain(UNAVAILABLE_TOOL_STUB);
    });
  });

  // EBATT-518 Sprint 2: the route gates both lanes (gateChatLanes) after the
  // rate limit and before the preamble read, the ai_threads write and tool
  // assembly. The ownership primitives are the module-scope default-allow mocks
  // above; each refusal case opts in with mockResolvedValueOnce(false).
  describe("route-lane refusal (EBATT-518)", () => {
    const REFUSAL = { type: "validation_error", message: "Project not found" };
    const MESSAGES = [{ role: "user", content: "hi" }];

    beforeEach(() => {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
    });

    it("T14: refuses an unowned projectId with 404 before any thread write or model call", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      mockVerifyProjectContextOwnership.mockResolvedValueOnce(false);

      const res = (await POST(createMockRequest({ messages: MESSAGES, projectId: "p-unowned" }))) as any;

      expect(res.status).toBe(404);
      expect(res.body.error).toStrictEqual(REFUSAL);
      expect(mockStreamText).not.toHaveBeenCalled();
      expect(mockGetProjectContext).not.toHaveBeenCalled();
      expect(vi.mocked(store.getOrCreateActiveThread)).not.toHaveBeenCalled();
      // The lane is logged, never the id.
      const logged = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("chat_lane_refused"));
      expect(logged).toBeDefined();
      expect(JSON.parse(logged as string)).toMatchObject({ event: "chat_lane_refused", lane: "projectId" });
      expect(logged).not.toContain("p-unowned");
      warn.mockRestore();
    });

    it("T15: answers 'not yours' and 'does not exist' with the same error and echoes neither id", async () => {
      mockVerifyProjectContextOwnership.mockResolvedValueOnce(false).mockResolvedValueOnce(false);

      const res1 = (await POST(createMockRequest({ messages: MESSAGES, projectId: "p-unowned" }))) as any;
      const res2 = (await POST(createMockRequest({ messages: MESSAGES, projectId: "p-missing" }))) as any;

      expect(res1.status).toBe(404);
      expect(res2.status).toBe(404);
      expect(res1.body.error).toStrictEqual(REFUSAL);
      expect(res1.body.error).toStrictEqual(res2.body.error);
      for (const res of [res1, res2]) {
        const text = JSON.stringify(res.body);
        expect(text).not.toContain("p-unowned");
        expect(text).not.toContain("p-missing");
      }
    });

    // EBATT-552 (PRD D1, decision D): the route no longer reads workflowId. T16'–T19'
    // replace EBATT-518's workflow-lane cases: the id is ignored, never refused.
    const workflowTierKeys = (tools: Record<string, unknown>): string[] =>
      Object.keys(tools).filter((n) => (WORKFLOW_TIER_TOOL_NAMES as readonly string[]).includes(n));
    const workflowSql = (): unknown[][] =>
      VALID_ENV.DB.prepare.mock.calls.filter((c) => /project_workflows/.test(String(c[0])));

    it("T16': ignores an unowned workflowId: streams, never consults project_workflows ownership", async () => {
      // An implementation, not a queued Once: the primitive is never called, so a
      // queued value would stay queued until the next reset.
      mockVerifyProjectWorkflowOwnership.mockImplementation(async () => false);
      try {
        const res = (await POST(createMockRequest({ messages: MESSAGES, workflowId: "wf-unowned" }))) as any;

        expect(res.status).not.toBe(404);
        expect(mockStreamText).toHaveBeenCalledTimes(1);
        expect(mockVerifyProjectWorkflowOwnership).not.toHaveBeenCalled();
        const opts = (mockStreamText.mock.calls[0] as any[])[0];
        expect(workflowTierKeys(opts.tools)).toEqual([]);
        // Non-vacuity: the authed no-project lane (T5's 34) was actually assembled.
        expect(Object.keys(opts.tools)).toHaveLength(34);
        expect(Object.keys(opts.tools)).toContain(UNAVAILABLE_TOOL_STUB);
      } finally {
        mockVerifyProjectWorkflowOwnership.mockImplementation(async () => true);
      }
    });

    it("T17': a workflowId changes neither the tool map nor the system prompt of a project chat", async () => {
      await POST(createMockRequest({ messages: MESSAGES, projectId: "proj-1" }));
      const without = Object.keys((mockStreamText.mock.calls[0] as any[])[0].tools).sort();
      mockStreamText.mockClear();

      await POST(createMockRequest({ messages: MESSAGES, projectId: "proj-1", workflowId: "wf-1" }));

      expect(mockStreamText).toHaveBeenCalledTimes(1);
      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(Object.keys(opts.tools).sort()).toEqual(without);
      expect(without).toHaveLength(63);
      expect(workflowTierKeys(opts.tools)).toEqual([]);
      expect(opts.system[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
      // No legacy header: nothing read project_workflows (assembleProjectContext's table).
      expect(workflowSql()).toEqual([]);
    });

    it("T18': an unowned projectId is refused by the project lane even with a workflowId", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      mockVerifyProjectContextOwnership.mockResolvedValueOnce(false);

      const res = (await POST(
        createMockRequest({ messages: MESSAGES, projectId: "proj-unowned", workflowId: "wf-1" }),
      )) as any;

      expect(res.status).toBe(404);
      expect(res.body.error).toStrictEqual(REFUSAL);
      expect(vi.mocked(store.getOrCreateActiveThread)).not.toHaveBeenCalled();
      expect(mockVerifyProjectWorkflowOwnership).not.toHaveBeenCalled();
      const logged = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes("chat_lane_refused"));
      expect(JSON.parse(logged as string)).toMatchObject({ event: "chat_lane_refused", lane: "projectId" });
      warn.mockRestore();
    });

    it("T19': checks only the project lane, with the caller's tenant and user", async () => {
      await POST(createMockRequest({ messages: MESSAGES, projectId: "proj-1", workflowId: "wf-1" }));

      expect(mockStreamText).toHaveBeenCalledTimes(1);
      expect(mockVerifyProjectContextOwnership).toHaveBeenCalledTimes(1);
      expect(mockVerifyProjectContextOwnership).toHaveBeenCalledWith(VALID_ENV.DB, "ebatt", "proj-1", "user-1");
      expect(mockVerifyProjectWorkflowOwnership).toHaveBeenCalledTimes(0);
    });

    it("T20: a gate that throws fails closed as a 500, never a skip", async () => {
      mockVerifyProjectContextOwnership.mockRejectedValueOnce(new Error("D1 down"));

      const res = (await POST(createMockRequest({ messages: MESSAGES, projectId: "proj-1" }))) as any;

      expect(res.status).toBe(500);
      expect(res.body.error.type).toBe("internal_error");
      expect(mockStreamText).not.toHaveBeenCalled();
      expect(vi.mocked(store.getOrCreateActiveThread)).not.toHaveBeenCalled();
    });

    it("T21: refused requests count against the per-user rate limit", async () => {
      // Exactly 10 Once values: the 11th request is rate-limited before the
      // gate, so none is left queued for a later test.
      for (let i = 0; i < 10; i++) {
        mockVerifyProjectContextOwnership.mockResolvedValueOnce(false);
      }
      const req = createMockRequest({ messages: MESSAGES, projectId: "proj-1" });

      for (let i = 0; i < 10; i++) {
        const res = (await POST(req)) as any;
        expect(res.status).toBe(404);
      }
      const res11 = (await POST(req)) as any;

      expect(res11.status).toBe(429);
      expect(res11.body.error.type).toBe("rate_limit_exceeded");
      expect(mockVerifyProjectContextOwnership).toHaveBeenCalledTimes(10);
      expect(mockStreamText).not.toHaveBeenCalled();
    });

    it("T22a: an anonymous request carrying both lanes calls neither primitive and streams", async () => {
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });

      await POST(createMockRequest({ messages: MESSAGES, projectId: "proj-1", workflowId: "wf-1" }));

      expect(mockVerifyProjectContextOwnership).not.toHaveBeenCalled();
      expect(mockVerifyProjectWorkflowOwnership).not.toHaveBeenCalled();
      expect(mockStreamText).toHaveBeenCalledTimes(1);
    });

    it("T22b: an authed request with an empty projectId calls neither primitive and keeps the 34-tool lane", async () => {
      await POST(createMockRequest({ messages: MESSAGES, projectId: "" }));

      expect(mockVerifyProjectContextOwnership).not.toHaveBeenCalled();
      expect(mockVerifyProjectWorkflowOwnership).not.toHaveBeenCalled();
      expect(mockStreamText).toHaveBeenCalledTimes(1);
      const opts = (mockStreamText.mock.calls[0] as any[])[0];
      expect(Object.keys(opts.tools)).toHaveLength(34);
      expect(Object.keys(opts.tools)).toContain(UNAVAILABLE_TOOL_STUB);
    });
  });

  // #2300 attempt 4 (B1/B2, C1): a model call to a real manifest tool this lane did not
  // register is repaired onto one stub whose result is the honest sign-in / project answer,
  // never a raw "unavailable tool" error card.
  describe("#2300 attempt 4 — unregistered tool calls repair to one stub", () => {
    const REPAIR_CALL = (opts: any, toolName: string): Promise<any> =>
      opts.experimental_repairToolCall({
        toolCall: { type: "tool-call", toolCallId: "c1", toolName, input: "{}" },
        tools: opts.tools,
        error: new NoSuchToolError({ toolName }),
        system: undefined,
        messages: [],
        inputSchema: async () => ({}),
      });

    async function anonOpts(): Promise<any> {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue({
        ...VALID_AUTH,
        anon: true,
        context: { ...VALID_AUTH.context, userId: "" },
      });
      await POST(createMockRequest({ messages: [{ role: "user", content: "Assess the design risk." }] }));
      return (mockStreamText.mock.calls[0] as any[])[0];
    }

    async function signedInNoProjectOpts(): Promise<any> {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      await POST(createMockRequest({ messages: [{ role: "user", content: "Assess the design risk." }] }));
      return (mockStreamText.mock.calls[0] as any[])[0];
    }

    async function projectOpts(): Promise<any> {
      getAIEnv.mockReturnValue(VALID_ENV);
      mockAuth.mockResolvedValue(VALID_AUTH);
      await POST(
        createMockRequest({
          messages: [{ role: "user", content: "Assess the design risk." }],
          projectId: "proj-1",
        }),
      );
      return (mockStreamText.mock.calls[0] as any[])[0];
    }

    it("(a1) anonymous: assessDesignRisk repairs to the stub and yields the sign-in result", async () => {
      const opts = await anonOpts();
      const repaired = await REPAIR_CALL(opts, "assessDesignRisk");
      expect(repaired.toolName).toBe(UNAVAILABLE_TOOL_STUB);
      expect(JSON.parse(repaired.input)).toEqual({ toolName: "assessDesignRisk" });
      expect(repaired.toolCallId).toBe("c1");

      const result = await opts.tools[repaired.toolName].execute(JSON.parse(repaired.input), {
        toolCallId: "c1",
        messages: [],
      });
      expect(result).toMatchObject({ authRequired: true, signInUrl: "/auth/login" });
      expect(result.message).toContain("assessDesignRisk");
    });

    it("(a2) signed in with no project: same repair, project-required NOT DONE result", async () => {
      const opts = await signedInNoProjectOpts();
      const repaired = await REPAIR_CALL(opts, "assessDesignRisk");
      expect(repaired.toolName).toBe(UNAVAILABLE_TOOL_STUB);

      const result = await opts.tools[repaired.toolName].execute(JSON.parse(repaired.input), {
        toolCallId: "c1",
        messages: [],
      });
      expect(result).toMatchObject({ projectRequired: true, success: false });
      expect(result.message).toContain("assessDesignRisk");
      expect(result).not.toHaveProperty("error");
    });

    it("(b) anonymous: a tool name outside the manifest vocabulary is not repaired", async () => {
      const opts = await anonOpts();
      await expect(REPAIR_CALL(opts, "notARealTool")).resolves.toBeNull();
    });

    it("(c) project lane does not register the stub and repairs nothing", async () => {
      const opts = await projectOpts();
      expect(opts.tools[UNAVAILABLE_TOOL_STUB]).toBeUndefined();
      expect(opts.tools.assessDesignRisk).toBeDefined();
      await expect(REPAIR_CALL(opts, "assessDesignRisk")).resolves.toBeNull();
    });

    it("(d) the project lane registers every advertisable manifest tool (Claim ↔ Effect)", async () => {
      const opts = await projectOpts();
      const missing = [...BASE_TOOLS, ...Object.keys(GATED_TOOLS)]
        .filter(isAdvertisableTool)
        .filter((name) => !(name in opts.tools));
      expect(missing).toEqual([]);
    });
  });
});

describe("rate limiting", () => {
  const { POST } = routeMod;

  beforeEach(() => {
    vi.mocked(providerMod.getAIEnv).mockReturnValue(VALID_ENV as any);
    mockAuth.mockResolvedValue(VALID_AUTH);
  });

  it("should return 429 on 11th request within window", async () => {
    const req = createMockRequest({
      messages: [{ role: "user", content: "hi" }],
    });

    for (let i = 0; i < 10; i++) {
      const res = await POST(req);
      expect(res.status).toBe(200);
    }

    const res = (await POST(req)) as any;
    expect(res.status).toBe(429);
    expect(res.body.error.type).toBe("rate_limit_exceeded");
  });

  it("should reset after window expires", async () => {
    vi.useFakeTimers();
    const req = createMockRequest({
      messages: [{ role: "user", content: "hi" }],
    });

    for (let i = 0; i < 10; i++) {
      await POST(req);
    }
    const res429 = (await POST(req)) as any;
    expect(res429.status).toBe(429);

    vi.advanceTimersByTime(61_000);

    const resAfterReset = await POST(req);
    expect(resAfterReset.status).toBe(200);
    vi.useRealTimers();
  });

  it("should track limits per user independently", async () => {
    const req = createMockRequest({
      messages: [{ role: "user", content: "hi" }],
    });

    for (let i = 0; i < 10; i++) {
      await POST(req);
    }
    const res429 = (await POST(req)) as any;
    expect(res429.status).toBe(429);

    mockAuth.mockResolvedValue({
      ...VALID_AUTH,
      context: { ...VALID_AUTH.context, userId: "user-2" },
    });
    const resUser2 = await POST(req);
    expect(resUser2.status).toBe(200);
  });
});
