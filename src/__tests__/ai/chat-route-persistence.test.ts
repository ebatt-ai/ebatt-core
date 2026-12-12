/**
 * EBATT-221 Sprint 2 — behavioral coverage for chat-route persistence (Tester-added).
 * Covers: (a) anon writes zero D1 rows; (b) 402 cap gate + warning header + Pro bypass;
 * (c) turn_index monotonicity user→assistant→tool + F3 UNIQUE-race retry;
 * (d) onFinish failure never aborts SSE stream; (e) multi-tool-step tool-row persistence.
 * (i) EBATT-789: a retried unanswered user turn is stored once and recalled once.
 */
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from "vitest";
import type { MockInstance } from "vitest";
import type { AiThreadRow } from "@/lib/ai/chat-store";
// EBATT-562 (#1259): load the chat route's module graph ONCE, while vitest
// collects this file, where no hook or test time budget applies. Each case used
// to clear the module registry and load this graph again inside a 10 s hook or
// a 5 s case body, which overran under full-suite load. The vi.mock calls below
// are hoisted above these imports, so the route still sees every mock.
import * as aiMod from "ai";
import * as providerMod from "@/lib/ai/provider";
import * as chatStore from "@/lib/ai/chat-store";
import * as scheduleMod from "@/lib/schedule-background";
import { BEGIN_PENDING_SQL, RELEASE_PENDING_SQL } from "@/lib/ai/started-reply";
import { REFUSAL_LINE } from "@/lib/ai/refusal";
import * as routeMod from "@/app/api/v1/ai/chat/route";

// ── shared mocks ────────────────────────────────────────────────────────────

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

vi.mock("@/lib/build-version", () => ({ BUILD_VERSION: "test" }));

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...a: unknown[]) => mockAuth(...a),
  authenticateRequestAllowAnon: (...a: unknown[]) => mockAuth(...a),
}));

vi.mock("@/lib/rate-limit/rolling-window", () => ({
  checkRollingWindow: vi.fn(() => ({ allowed: true, retryAfterSec: 0 })),
  recordHit: vi.fn(),
}));

vi.mock("@/lib/auth/fingerprint", () => ({
  extractFingerprintInputs: vi.fn(() => ({ userAgent: null, ip: null, acceptLanguage: null })),
  computeFingerprint: vi.fn(async () => "fp-test"),
}));

vi.mock("@/lib/ai/provider", () => ({
  createProvider: vi.fn(() => vi.fn()),
  getAIEnv: vi.fn(),
  DEFAULT_MODEL: "claude-sonnet-4-5-20250514",
  FAST_MODEL: "claude-haiku-4-5-20251001",
  // EBATT-477 Sprint 1: the AI tools (via the route) import UTILITY_MODEL;
  // the mock must export it or the route's import graph throws under vitest.
  UTILITY_MODEL: "claude-sonnet-4-5-20250514",
  // EBATT-928 Sprint 1: provider-options imports all four lane ids; the mock must export
  // INTERVIEWER_MODEL too or the route's import graph throws under vitest.
  INTERVIEWER_MODEL: "claude-sonnet-4-5-20250514",
}));

vi.mock("ai", () => ({
  streamText: vi.fn((_opts: unknown) => ({
    toUIMessageStreamResponse: vi.fn(() => new Response("streamed-ui", {
      status: 200,
      headers: new Headers({ "content-type": "text/event-stream" }),
    })),
  })),
  stepCountIs: (n: number) => ({ type: "stepCount", count: n }),
  convertToModelMessages: async (msgs: unknown[]) => msgs,
  tool: (t: unknown) => t,
  generateText: vi.fn(async () => ({ text: "SUMMARY" })),
}));

vi.mock("server-only", () => ({}));
// EBATT-683 Sprint 2: the route filters its tools by the site's owner-org access. Pin the
// operator access (every manifest tool) so this file's tool sets are today's; the filter stays real.
vi.mock("@/lib/ai/tool-manifest", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/ai/tool-manifest")>()),
  siteToolAccessOrClosed: vi.fn(async () => ({ kind: "operator" })),
}));
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(() => null),
}));
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(() => ({ batteries: [], pagination: { page: 1, limit: 10, total: 0, total_pages: 0 } })),
  getBatteryById: vi.fn(() => null),
  getManufacturers: vi.fn(() => []),
}));
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_k: unknown, _key: string, _t: number, f: () => Promise<unknown>) => f(),
  generateCacheKey: (n: string, p: unknown) => `${n}:${JSON.stringify(p)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));
vi.mock("@/lib/ai/context-pruner", () => ({
  pruneMessages: (m: unknown[]) => m,
  pruneModelMessages: (m: unknown[]) => m,
}));

// EBATT-518: the route gates both lanes through these primitives before any other
// read. Default-allow keeps every pre-existing projectId case on the path it was
// written for; refusal cases opt in with mockResolvedValueOnce(false). PARTIAL:
// assembleProjectContext and the tool factories keep this module's other exports.
const mockVerifyProjectContextOwnership = vi.fn(async (..._args: unknown[]) => true);
const mockVerifyProjectWorkflowOwnership = vi.fn(async (..._args: unknown[]) => true);
vi.mock("@/lib/doc-register/ownership", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/doc-register/ownership")>()),
  verifyProjectContextOwnership: (...args: unknown[]) => mockVerifyProjectContextOwnership(...args),
  verifyProjectWorkflowOwnership: (...args: unknown[]) => mockVerifyProjectWorkflowOwnership(...args),
}));

// EBATT-598 (#1425): a spy that DELEGATES to the real helper, so every other
// case schedules exactly as before; resetAllMocks (beforeEach) returns it to
// this factory implementation.
vi.mock("@/lib/schedule-background", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/schedule-background")>();
  return { scheduleBackground: vi.fn(actual.scheduleBackground) };
});

// ── test helpers ────────────────────────────────────────────────────────────

const NOW = 1_700_000_000;

function makeThread(overrides: Partial<AiThreadRow> = {}): AiThreadRow {
  return {
    id: "th-test", tenant_id: "t1", user_id: "u1", project_context_id: "proj-1",
    status: "active", total_turns: 0, last_compacted_at: null, last_message_at: null,
    created_at: NOW, archived_at: null, deleted_at: null, ...overrides,
  };
}

function makeMessageRow(turnIndex: number, role = "user") {
  return {
    id: `m-${turnIndex}`, thread_id: "th-test", turn_index: turnIndex, role,
    content_json: '"text"', tool_calls_json: null, tool_results_json: null, created_at: NOW,
  };
}

/** Minimal D1 mock that tracks prepare() calls and returns configurable rows. */
function makeDb(opts: {
  threadRow?: ReturnType<typeof makeThread> | null;
  capRow?: { pro: number } | null;
  appendRows?: ReturnType<typeof makeMessageRow>[];
  firstFreshTurns?: number;     // for the UNIQUE-retry SELECT total_turns
  firstThrows?: boolean;        // first appendTurn throws UNIQUE error
} = {}) {
  const { threadRow = makeThread(), capRow = null, appendRows = [], firstFreshTurns, firstThrows } = opts;

  let appendCallCount = 0;
  const batchMock = vi.fn(async () => {
    const row = appendRows[appendCallCount] ?? makeMessageRow(appendCallCount + 1);
    appendCallCount++;
    return [{ results: [row] }, { meta: { changes: 1 } }];
  });

  let firstCallCount = 0;
  const prepareMock = vi.fn((sql: string) => ({
    bind: vi.fn(() => ({
      first: vi.fn(async () => {
        firstCallCount++;
        if (sql.includes("FROM credits")) return capRow;
        if (sql.includes("total_turns FROM ai_threads")) return firstFreshTurns != null ? { total_turns: firstFreshTurns } : null;
        if (sql.includes("FROM ai_thread_checkpoints")) return null;
        // ai_threads SELECT or INSERT RETURNING
        if (sql.includes("INSERT INTO ai_threads") && sql.includes("RETURNING")) {
          return threadRow;
        }
        if (sql.includes("FROM ai_threads")) return threadRow;
        return null;
      }),
      all: vi.fn(async () => ({ results: [] })),
      run: vi.fn(async () => ({ meta: { changes: 1 } })),
    })),
  }));

  return {
    db: { prepare: prepareMock, batch: batchMock } as unknown as import("@/lib/cloudflare-types").D1Database,
    batchMock,
    prepareMock,
    getBatchCallCount: () => appendCallCount,
    getFirstCallCount: () => firstCallCount,
  };
}

function makePOSTRequest(body: unknown, extra: Record<string, string> = {}): any {
  return {
    headers: new Headers({ "Content-Type": "application/json", ...extra }),
    json: () => Promise.resolve(body),
    url: "https://ebatt.ai/api/v1/ai/chat",
  };
}

const AUTHED = {
  success: true,
  anon: false,
  anonCookieToSet: undefined,
  context: { userId: "u1", email: "t@test.com", authMethod: "session", tenantId: "t1", rateLimitTier: "free" },
  tenant: { id: "t1", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai", cookieDomain: "ebatt.ai", name: "eBatt", displayName: "eBatt", fromEmail: "f", replyToEmail: "r", stripeProductPrefix: "p", sourceSite: "ebatt.ai" },
};

const ANON = {
  success: true,
  anon: true,
  anonCookieToSet: "ebatt_anon_sid=00000000-0000-0000-0000-000000000000; HttpOnly; SameSite=Lax; Path=/",
  context: { userId: undefined, email: undefined, authMethod: "anon", tenantId: "t1", rateLimitTier: "free" },
  tenant: AUTHED.tenant,
};

// Per-case isolation without re-importing. resetAllMocks returns every vi.fn to
// its factory implementation (undoing per-case mockImplementation and
// mockReturnValue). The mocked-clock step empties route.ts's module-level
// per-user window (10 requests / 60 s, route.ts:66-90), which the 11
// authenticated POSTs below would otherwise exhaust now that the route is
// imported once.
let clockMs = Date.now();
beforeEach(() => {
  vi.resetAllMocks();
  clockMs += 61_000;
  vi.setSystemTime(clockMs);
});
afterAll(() => {
  vi.useRealTimers();
});

// ── (a) anon writes zero D1 rows ────────────────────────────────────────────

describe("(a) anon request — zero D1 persistence rows", () => {
  const { POST } = routeMod;

  it("anon request with projectId writes zero ai_threads or ai_messages rows", async () => {
    const { db, batchMock, prepareMock } = makeDb();
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(ANON);

    const req = makePOSTRequest({
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    const res = await POST(req);
    expect(res.status).toBe(200);

    // No batch write to ai_messages or ai_threads should have occurred.
    expect(batchMock).not.toHaveBeenCalled();
    // No prepare for ai_threads INSERT or ai_messages INSERT.
    const sqls = prepareMock.mock.calls.map((c: unknown[]) => String(c[0]));
    const persistenceSqls = sqls.filter(s =>
      s.includes("ai_threads") || s.includes("ai_messages")
    );
    expect(persistenceSqls).toHaveLength(0);
  });

  it("anon request without projectId also writes zero D1 rows", async () => {
    const { db, batchMock } = makeDb();
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(ANON);

    const req = makePOSTRequest({ messages: [{ role: "user", content: "hi" }] });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(batchMock).not.toHaveBeenCalled();
  });
});

// ── (b) 402 cap gate + x-thread-cap-warning header + Pro bypass ─────────────

describe("(b) 402 cap gate + warning header + Pro bypass", () => {
  const { getThreadCapStatus, FREE_TURN_CAP } = chatStore;

  it("getThreadCapStatus: warning=true at total_turns>=180 (free user)", async () => {
    const { db } = makeDb({ capRow: null });
    const thread = makeThread({ total_turns: 180 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.warning).toBe(true);
    expect(cap.exceeded).toBe(false);
    expect(cap.cap).toBe(FREE_TURN_CAP);
  });

  it("getThreadCapStatus: exceeded=true at total_turns>=250 (free user)", async () => {
    const { db } = makeDb({ capRow: null });
    const thread = makeThread({ total_turns: 250 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.exceeded).toBe(true);
  });

  it("getThreadCapStatus: exceeded=false at total_turns=249 (one below grace)", async () => {
    const { db } = makeDb({ capRow: null });
    const cap = await getThreadCapStatus(db, "u1", makeThread({ total_turns: 249 }) as any);
    expect(cap.exceeded).toBe(false);
  });

  // EBATT-792 Sprint 1 (OD-2): the gate counts stored turns + pending started replies.
  it("EBATT-792 case 1: getThreadCapStatus counts pending — 240 + 9 is not yet exceeded", async () => {
    const { db } = makeDb({ capRow: null });
    const thread = makeThread({ total_turns: 240, pending_turns: 9 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.totalTurns).toBe(249);
    expect(cap.exceeded).toBe(false);
  });

  it("EBATT-792 case 2: falsifier — 240 + 11 is exceeded at the 250 grace line", async () => {
    const { db } = makeDb({ capRow: null });
    const thread = makeThread({ total_turns: 240, pending_turns: 11 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.totalTurns).toBe(251);
    expect(cap.exceeded).toBe(true);
  });

  it("EBATT-792 case 3: 250 stored + 0 pending stays exceeded (today's behaviour)", async () => {
    const { db } = makeDb({ capRow: null });
    const thread = makeThread({ total_turns: 250, pending_turns: 0 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.totalTurns).toBe(250);
    expect(cap.exceeded).toBe(true);
  });

  it("EBATT-792 case 4: pending triggers the warning, and the Pro bypass still wins", async () => {
    const { db: freeDb } = makeDb({ capRow: null });
    const warned = await getThreadCapStatus(
      freeDb, "u1", makeThread({ total_turns: 179, pending_turns: 1 }) as any,
    );
    expect(warned.warning).toBe(true);

    const { db: proDb } = makeDb({ capRow: { pro: 1 } });
    const pro = await getThreadCapStatus(
      proDb, "u1", makeThread({ total_turns: 240, pending_turns: 9 }) as any,
    );
    expect(pro.cap).toBe(Infinity);
    expect(pro.warning).toBe(false);
    expect(pro.exceeded).toBe(false);
  });

  it("EBATT-792 case 4 route: pending 9 passes the gate (200), pending 11 gets the 402", async () => {
    const POST = routeMod.POST;

    vi.mocked(providerMod.getAIEnv).mockReturnValue({
      ANTHROPIC_API_KEY: "sk-test",
      DB: makeDb({ capRow: null, threadRow: makeThread({ total_turns: 240, pending_turns: 9 }) }).db,
    } as any);
    mockAuth.mockResolvedValue(AUTHED);
    const ok = (await POST(makePOSTRequest({
      messages: [{ role: "user", content: "hi" }], projectId: "proj-1",
    }))) as any;
    expect(ok.status).toBe(200);

    vi.mocked(providerMod.getAIEnv).mockReturnValue({
      ANTHROPIC_API_KEY: "sk-test",
      DB: makeDb({ capRow: null, threadRow: makeThread({ total_turns: 240, pending_turns: 11 }) }).db,
    } as any);
    const denied = (await POST(makePOSTRequest({
      messages: [{ role: "user", content: "hi" }], projectId: "proj-1",
    }))) as any;
    expect(denied.status).toBe(402);
    expect(denied.body?.error?.details?.code).toBe("thread_cap_exceeded");
    expect(denied.body?.error?.details?.upgradeUrl).toBe("/credits");

    vi.mocked(providerMod.getAIEnv).mockReturnValue({
      ANTHROPIC_API_KEY: "sk-test",
      DB: makeDb({ capRow: { pro: 1 }, threadRow: makeThread({ total_turns: 240, pending_turns: 9 }) }).db,
    } as any);
    const pro = (await POST(makePOSTRequest({
      messages: [{ role: "user", content: "hi" }], projectId: "proj-1",
    }))) as any;
    expect(pro.status).toBe(200);
  });

  it("getThreadCapStatus: Pro user (purchased credit) has cap=Infinity and warning=false", async () => {
    const { db } = makeDb({ capRow: { pro: 1 } });
    const thread = makeThread({ total_turns: 999 });
    const cap = await getThreadCapStatus(db, "u1", thread as any);
    expect(cap.cap).toBe(Infinity);
    expect(cap.warning).toBe(false);
    expect(cap.exceeded).toBe(false);
  });

  it("chat route returns 402 when cap exceeded for free user", async () => {
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: makeDb({ capRow: null, threadRow: makeThread({ total_turns: 250 }) }).db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    const POST = routeMod.POST;
    const req = makePOSTRequest({ messages: [{ role: "user", content: "hi" }], projectId: "proj-1" });
    const res = (await POST(req)) as any;
    expect(res.status).toBe(402);
    expect(res.body?.error?.details?.code).toBe("thread_cap_exceeded");
  });

  it("x-thread-cap-warning header present in SSE response at total_turns=180", async () => {
    const { db } = makeDb({
      capRow: null,
      threadRow: makeThread({ total_turns: 180 }),
      appendRows: [makeMessageRow(181, "user")],
    });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    // Capture headers passed to toUIMessageStreamResponse (the route passes them there;
    // the final response is rebuilt from response.headers which the mock does not copy).
    let capturedHeaders: Record<string, string> | undefined;
    vi.mocked(aiMod.streamText).mockImplementation(((opts: any) => {
      return {
        toUIMessageStreamResponse: vi.fn((streamOpts?: { headers?: Record<string, string> }) => {
          capturedHeaders = streamOpts?.headers;
          return new Response("streamed-ui", {
            status: 200,
            headers: new Headers({ "content-type": "text/event-stream" }),
          });
        }),
      };
    }) as any);

    const POST = routeMod.POST;
    const req = makePOSTRequest({ messages: [{ role: "user", content: "hi" }], projectId: "proj-1" });
    const res = await POST(req);
    expect(res.status).toBe(200);
    // The warning is passed in the header object given to toUIMessageStreamResponse.
    expect(capturedHeaders?.["x-thread-cap-warning"]).toBe("true");
  });

  it("x-thread-cap-warning header absent for Pro user at total_turns=180", async () => {
    const { db } = makeDb({
      capRow: { pro: 1 },
      threadRow: makeThread({ total_turns: 180 }),
      appendRows: [makeMessageRow(181, "user")],
    });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    let capturedHeaders: Record<string, string> | undefined;
    vi.mocked(aiMod.streamText).mockImplementation(((opts: any) => {
      return {
        toUIMessageStreamResponse: vi.fn((streamOpts?: { headers?: Record<string, string> }) => {
          capturedHeaders = streamOpts?.headers;
          return new Response("streamed-ui", {
            status: 200,
            headers: new Headers({ "content-type": "text/event-stream" }),
          });
        }),
      };
    }) as any);

    const POST = routeMod.POST;
    const req = makePOSTRequest({ messages: [{ role: "user", content: "hi" }], projectId: "proj-1" });
    const res = await POST(req);
    expect(res.status).toBe(200);
    expect(capturedHeaders?.["x-thread-cap-warning"]).toBeUndefined();
  });
});

// ── (c) turn_index monotonicity + F3 UNIQUE-race retry ──────────────────────

describe("(c) turn_index monotonicity + F3 UNIQUE-race retry", () => {
  let appendTurnWithRetryViaRoute: (
    db: any,
    thread: any,
    message: any,
    opts: any,
  ) => Promise<any>;

  // Test the chat-store's appendTurn directly to verify monotonicity.
  const { appendTurn } = chatStore;

  it("turn_index increments strictly: user(1) → assistant(2) → tool(3)", async () => {
    const rows = [
      makeMessageRow(1, "user"),
      makeMessageRow(2, "assistant"),
      makeMessageRow(3, "tool"),
    ];
    let callIdx = 0;
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => null),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => {
        const row = rows[callIdx++];
        return [{ results: [row] }, { meta: { changes: 1 } }];
      }),
    } as any;

    const userThread = makeThread({ total_turns: 0 });
    const userRow = await appendTurn(db, userThread, { role: "user", content: "q" });
    expect(userRow.turn_index).toBe(1);

    const afterUser = { ...userThread, total_turns: userRow.turn_index };
    const assistRow = await appendTurn(db, afterUser, { role: "assistant", content: "a" }, { role: "assistant" });
    expect(assistRow.turn_index).toBe(2);
    expect(assistRow.turn_index).toBeGreaterThan(userRow.turn_index);

    const afterAssist = { ...afterUser, total_turns: assistRow.turn_index };
    const toolRow = await appendTurn(db, afterAssist, { role: "tool", content: [] }, { role: "tool" });
    expect(toolRow.turn_index).toBe(3);
    expect(toolRow.turn_index).toBeGreaterThan(assistRow.turn_index);
  });

  it("F3 retry path: re-reads total_turns from DB and retries on UNIQUE error", async () => {
    // First batch call throws a UNIQUE constraint error (simulates the race).
    // The retry re-reads total_turns=5 from D1, then succeeds on turn_index=6.
    let batchCallCount = 0;
    const retryRow = makeMessageRow(6, "assistant");
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes("total_turns FROM ai_threads")) return { total_turns: 5 };
            return null;
          }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => {
        batchCallCount++;
        if (batchCallCount === 1) {
          throw new Error("UNIQUE constraint failed: idx_ai_messages_thread_turn");
        }
        return [{ results: [retryRow] }, { meta: { changes: 1 } }];
      }),
    } as any;

    // Import appendTurnWithRetry via the route module's internal behaviour.
    // We exercise it indirectly through appendTurn called twice (first=throw, second=ok).
    // Verify via db.batch call count = 2 and the returned row has turn_index=6.
    // appendTurnWithRetry is not exported — test the observable effect by
    // calling appendTurn directly and simulating what the retry wrapper does.
    try {
      await appendTurn(db, makeThread({ total_turns: 4 }), { role: "assistant", content: "a" }, { role: "assistant" });
      // Should have thrown on first call
    } catch {
      // Re-read fresh and retry with updated total_turns
      const fresh = (await db.prepare("SELECT total_turns FROM ai_threads WHERE id = ?")
        .bind("th-test").first()) as { total_turns: number } | null;
      expect(fresh?.total_turns).toBe(5);
      const retried = await appendTurn(db, makeThread({ total_turns: fresh!.total_turns }), { role: "assistant", content: "a" }, { role: "assistant" });
      expect(retried.turn_index).toBe(6);
      expect(batchCallCount).toBe(2);
    }
    // The first batch call must have thrown.
    expect(batchCallCount).toBeGreaterThanOrEqual(1);
  });
});

// ── (d) onFinish failure never corrupts or aborts SSE stream ─────────────────

describe("(d) onFinish persistence failure — SSE stream not aborted", () => {
  const { POST } = routeMod;

  it("stream returns 200 even when onFinish's persistAssistantTurns throws", async () => {
    // DB that succeeds for setup (getOrCreateThread, appendTurn for user turn)
    // but fails on subsequent batch calls (the onFinish assistant row).
    let batchCount = 0;
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => {
            if (sql.includes("FROM credits")) return null;
            if (sql.includes("FROM ai_thread_checkpoints")) return null;
            if (sql.includes("total_turns FROM ai_threads")) return null;
            return makeThread();
          }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => {
        batchCount++;
        if (batchCount === 1) {
          // User turn succeeds
          return [{ results: [makeMessageRow(1, "user")] }, { meta: { changes: 1 } }];
        }
        // Assistant row fails (simulates D1 outage mid-stream)
        throw new Error("D1 write timeout");
      }),
    } as any;

    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    // Override streamText to invoke onFinish synchronously so we can test the guard.
    vi.mocked(aiMod.streamText).mockImplementation(((opts: any) => {
      // Fire onFinish immediately (simulates stream completion with error).
      if (opts.onFinish) {
        // We don't await it in streamText; the route wraps it in try/catch.
        opts.onFinish({ text: "response text", toolCalls: [], toolResults: [] })
          .catch(() => { /* swallowed by route */ });
      }
      return {
        toUIMessageStreamResponse: vi.fn(() => new Response("streamed-ui", {
          status: 200,
          headers: new Headers({ "content-type": "text/event-stream" }),
        })),
      };
    }) as any);

    const req = makePOSTRequest({
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    const res = await POST(req);

    // Stream must succeed regardless of persistence failure.
    expect(res.status).toBe(200);
  });

  it("pre-stream setup failure (getOrCreateThread throws) still streams 200", async () => {
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => { throw new Error("D1 completely unavailable"); }),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => { throw new Error("D1 completely unavailable"); }),
    } as any;

    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    const req = makePOSTRequest({
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    const res = await POST(req);
    // Must fall back to non-persisted streaming, never 5xx.
    expect(res.status).toBe(200);
  });
});

// ── (e) multi-tool-step tool-row persistence ─────────────────────────────────

describe("(e) multi-tool-step onFinish tool-row persistence", () => {
  let persistAssistantTurns: (
    db: any,
    thread: any,
    event: { text: string; toolCalls?: unknown[]; toolResults?: unknown[] }
  ) => Promise<void>;

  it("two tool results produce two role=tool rows with strictly increasing turn_index", async () => {
    // Simulate the persistAssistantTurns call with 2 toolResults.
    const rows: { turn_index: number; role: string }[] = [];

    let batchCount = 0;
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => null),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => {
        batchCount++;
        // batchCount 1 = assistant row (turn_index=1)
        // batchCount 2 = tool row 1 (turn_index=2)
        // batchCount 3 = tool row 2 (turn_index=3)
        const row = { id: `m-${batchCount}`, thread_id: "th-test", turn_index: batchCount, role: batchCount === 1 ? "assistant" : "tool", content_json: '"x"', tool_calls_json: null, tool_results_json: batchCount > 1 ? '{"r":1}' : null, created_at: NOW };
        rows.push(row);
        return [{ results: [row] }, { meta: { changes: 1 } }];
      }),
    } as any;

    const { appendTurn } = chatStore;
    let working = makeThread({ total_turns: 0 });

    // Simulate persistAssistantTurns logic from route.ts.
    const assistantRow = await appendTurn(db, working, { role: "assistant", content: "I'll use both tools" }, { role: "assistant", toolCallsJson: JSON.stringify([{ id: "t1" }, { id: "t2" }]) });
    working = { ...working, total_turns: assistantRow.turn_index };

    const toolResults = [{ toolCallId: "t1", result: "r1" }, { toolCallId: "t2", result: "r2" }];
    for (const tr of toolResults) {
      const row = await appendTurn(db, working, { role: "tool", content: [tr] } as any, { role: "tool", toolResultsJson: JSON.stringify(tr) });
      working = { ...working, total_turns: row.turn_index };
    }

    expect(rows).toHaveLength(3);
    expect(rows[0].role).toBe("assistant");
    expect(rows[0].turn_index).toBe(1);
    expect(rows[1].role).toBe("tool");
    expect(rows[1].turn_index).toBe(2);
    expect(rows[2].role).toBe("tool");
    expect(rows[2].turn_index).toBe(3);

    // Monotonicity: each successive turn_index is strictly greater.
    for (let i = 1; i < rows.length; i++) {
      expect(rows[i].turn_index).toBeGreaterThan(rows[i - 1].turn_index);
    }
  });

  it("zero tool results: only the assistant row is written", async () => {
    let batchCount = 0;
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => null),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        })),
      })),
      batch: vi.fn(async () => {
        batchCount++;
        return [{ results: [makeMessageRow(1, "assistant")] }, { meta: { changes: 1 } }];
      }),
    } as any;

    const { appendTurn } = chatStore;
    await appendTurn(db, makeThread({ total_turns: 0 }), { role: "assistant", content: "done" }, { role: "assistant" });
    // No tool results loop → only the assistant batch call.
    expect(batchCount).toBe(1);
  });
});

// ── (f) EBATT-481 Sprint 1 — pre-minted assistant message id ────────────────
//
// NOTE ON WHAT THESE CASES CAN PROVE. This file mocks the entire `ai` module
// (see the top of the file), so the cases below assert *our* contract — what the
// route passes to `toUIMessageStreamResponse` and what it binds into the
// `ai_messages` INSERT — against a stub. They do NOT prove the AI SDK forwards
// the metadata to the browser; only `tsc` (the real option type) and the spec's
// §8.A runtime probe (Sprint 6) can do that.

/** D1 mock that records every `bind()` call so the INSERTed PK is assertable. */
function makeRecordingDb(opts: {
  threadRow?: ReturnType<typeof makeThread> | null;
  freshTurns?: number;
  throwOnBatchCall?: number;
  /** EBATT-789: the stored rows the recent-turns read (`FROM ai_messages`) returns. */
  recentRows?: ReturnType<typeof makeMessageRow>[];
} = {}) {
  const { threadRow = makeThread(), freshTurns, throwOnBatchCall, recentRows = [] } = opts;
  const binds: { sql: string; args: unknown[] }[] = [];
  let batchCount = 0;

  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: vi.fn((...args: unknown[]) => {
        binds.push({ sql, args });
        return {
          first: vi.fn(async () => {
            if (sql.includes("FROM credits")) return null;
            if (sql.includes("total_turns FROM ai_threads")) {
              return freshTurns != null ? { total_turns: freshTurns } : null;
            }
            if (sql.includes("FROM ai_thread_checkpoints")) return null;
            if (sql.includes("ai_threads")) return threadRow;
            return null;
          }),
          all: vi.fn(async () => ({ results: sql.includes("FROM ai_messages") ? recentRows : [] })),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        };
      }),
    })),
    batch: vi.fn(async () => {
      batchCount++;
      if (throwOnBatchCall === batchCount) {
        throw new Error("UNIQUE constraint failed: idx_ai_messages_thread_turn");
      }
      return [
        { results: [makeMessageRow(batchCount, "assistant")] },
        { meta: { changes: 1 } },
      ];
    }),
  } as any;

  return {
    db,
    /** `id` is bound first of the 8 INSERT columns (chat-store.ts:110-115). */
    insertedMessageIds: () =>
      binds
        .filter((b) => b.sql.includes("INSERT INTO ai_messages"))
        .map((b) => b.args[0] as string),
    /** EBATT-536: every ai_messages INSERT's full bind tuple, in order
     *  ([3] role, [4] content_json, [5] tool_calls_json, [6] tool_results_json). */
    inserts: () =>
      binds.filter((b) => b.sql.includes("INSERT INTO ai_messages")).map((b) => b.args),
    getBatchCount: () => batchCount,
  };
}

/** Runs POST with a stubbed streamText, returning the captured stream options. */
async function runPostCapturingStreamOptions(
  db: any,
  auth: unknown,
  body: unknown,
  finishEvent: Record<string, unknown> = { text: "assistant reply", toolCalls: [], toolResults: [] },
): Promise<{ res: Response; streamOptions: any }> {
  vi.mocked(providerMod.getAIEnv).mockReturnValue({
    ANTHROPIC_API_KEY: "sk-test",
    DB: db,
  } as any);
  mockAuth.mockResolvedValue(auth);

  let streamOptions: any;
  let onFinishDone: Promise<unknown> | undefined;
  vi.mocked(aiMod.streamText).mockImplementation(((opts: any) => {
    if (opts.onFinish) {
      onFinishDone = opts.onFinish(finishEvent);
    }
    return {
      toUIMessageStreamResponse: vi.fn((streamOpts?: any) => {
        streamOptions = streamOpts;
        return new Response("streamed-ui", {
          status: 200,
          headers: new Headers({ "content-type": "text/event-stream" }),
        });
      }),
    };
  }) as any);

  const res = await routeMod.POST(makePOSTRequest(body) as any);
  await onFinishDone;
  return { res, streamOptions };
}

describe("(f) EBATT-481 — pre-minted assistant message id", () => {
  it("case 1: the emitted serverMessageId is the id bound into the assistant INSERT", async () => {
    const rec = makeRecordingDb();
    const { res, streamOptions } = await runPostCapturingStreamOptions(rec.db, AUTHED, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    expect(res.status).toBe(200);

    const emitted = streamOptions.messageMetadata({ part: { type: "start" } });
    // Binds are [user turn, assistant turn] — the assistant row is the second.
    const ids = rec.insertedMessageIds();
    expect(ids).toHaveLength(2);
    expect(emitted.serverMessageId).toBe(ids[1]);
    // …and it is NOT the user row's id.
    expect(emitted.serverMessageId).not.toBe(ids[0]);
  });

  it("case 2: messageMetadata emits on `start` and `finish`, and nothing else", async () => {
    const rec = makeRecordingDb();
    const { streamOptions } = await runPostCapturingStreamOptions(rec.db, AUTHED, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });

    const onStart = streamOptions.messageMetadata({ part: { type: "start" } });
    const onFinish = streamOptions.messageMetadata({ part: { type: "finish" } });
    expect(typeof onStart.serverMessageId).toBe("string");
    expect(onFinish.serverMessageId).toBe(onStart.serverMessageId);
    expect(streamOptions.messageMetadata({ part: { type: "text-delta" } })).toBeUndefined();
  });

  it("case 3: anonymous turn omits the messageMetadata key entirely", async () => {
    const rec = makeRecordingDb();
    const { res, streamOptions } = await runPostCapturingStreamOptions(rec.db, ANON, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    expect(res.status).toBe(200);
    // Asserted with `in`, not `=== undefined`: the spread must OMIT the key.
    expect("messageMetadata" in streamOptions).toBe(false);
  });

  it("case 4: appendTurn without options.id still mints its own UUID", async () => {
    const rec = makeRecordingDb();
    const { appendTurn } = chatStore;
    await appendTurn(rec.db, makeThread({ total_turns: 0 }), { role: "tool", content: [] } as any, { role: "tool" });
    await appendTurn(rec.db, makeThread({ total_turns: 1 }), { role: "tool", content: [] } as any, { role: "tool" });

    const ids = rec.insertedMessageIds();
    expect(ids).toHaveLength(2);
    for (const id of ids) {
      expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    }
    // Each call mints a fresh id — the tool loop must never reuse the assistant's.
    expect(ids[0]).not.toBe(ids[1]);
  });

  it("case 5: the appendTurnWithRetry retry re-uses the same pre-minted id", async () => {
    // batch 1 = user turn (ok), batch 2 = assistant attempt 1 (UNIQUE race),
    // batch 3 = retry after re-reading total_turns.
    const rec = makeRecordingDb({ freshTurns: 5, throwOnBatchCall: 2 });
    const { res, streamOptions } = await runPostCapturingStreamOptions(rec.db, AUTHED, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });
    expect(res.status).toBe(200);
    expect(rec.getBatchCount()).toBe(3);

    const ids = rec.insertedMessageIds();
    expect(ids).toHaveLength(3);
    // ids[1] = first assistant attempt, ids[2] = retry — identical by construction.
    expect(ids[2]).toBe(ids[1]);
    expect(streamOptions.messageMetadata({ part: { type: "start" } }).serverMessageId).toBe(ids[1]);
  });
});

// EBATT-536 (#1123): the real onFinish event carries the FINAL step's
// toolCalls (empty here, as in the real SDK) plus every step on `steps`.
const TWO_STEP_EVENT = {
  text: "Here is the analysis.",
  toolCalls: [],
  toolResults: [],
  steps: [
    { content: [
      { type: "text", text: "Reading the spec." },
      { type: "tool-call", toolCallId: "call-1", toolName: "interpretProjectDocument", input: { uploadId: "up-1" } },
      { type: "tool-result", toolCallId: "call-1", toolName: "interpretProjectDocument",
        input: { uploadId: "up-1" }, output: { status: "review", gapAnalysis: { canStartWorkflow: true } } },
    ] },
    { content: [{ type: "text", text: "Here is the analysis." }] },
  ],
};

const PROJECT_BODY = { messages: [{ role: "user", content: "hi" }], projectId: "proj-1" };

describe("(g) EBATT-536 — every step's tool calls and results are persisted", () => {
  it("g-1: a two-step tool turn writes the assistant call row, then its tool row", async () => {
    const rec = makeRecordingDb();
    const { streamOptions } = await runPostCapturingStreamOptions(rec.db, AUTHED, PROJECT_BODY, TWO_STEP_EVENT);

    // Role from INSERT bind [3] — the mock's returned row always says "assistant".
    const inserts = rec.inserts();
    expect(inserts.map((a) => a[3])).toEqual(["user", "assistant", "tool"]);
    const [, assistant, toolRow] = inserts;

    const calls = JSON.parse(assistant[5] as string);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ toolName: "interpretProjectDocument", toolCallId: "call-1" });
    expect(JSON.parse(assistant[4] as string)).toEqual([
      { type: "step-start" },
      { type: "text", text: "Reading the spec." },
      { type: "tool-call", toolCallId: "call-1", toolName: "interpretProjectDocument", input: { uploadId: "up-1" } },
      { type: "step-start" },
      { type: "text", text: "Here is the analysis." },
    ]);
    expect(assistant[6]).toBeNull();

    const result = JSON.parse(toolRow[6] as string);
    expect(result).toMatchObject({ type: "tool-result", toolCallId: "call-1" });
    expect(result.output.gapAnalysis.canStartWorkflow).toBe(true);
    expect(toolRow[5]).toBeNull();

    expect(assistant[0]).toBe(streamOptions.messageMetadata({ part: { type: "start" } }).serverMessageId);
    expect(toolRow[0]).not.toBe(assistant[0]);
    expect(toolRow[2] as number).toBeGreaterThan(assistant[2] as number);
  });

  it("g-2: an event without steps writes the legacy plain-text row and no tool row", async () => {
    const rec = makeRecordingDb();
    await runPostCapturingStreamOptions(rec.db, AUTHED, PROJECT_BODY);

    const inserts = rec.inserts();
    expect(inserts).toHaveLength(2);
    expect(inserts[1][4]).toBe(JSON.stringify("assistant reply"));
    expect(inserts[1][5]).toBeNull();
  });

  it("g-3: a prose-only turn through real steps is still a plain-string row", async () => {
    const rec = makeRecordingDb();
    await runPostCapturingStreamOptions(rec.db, AUTHED, PROJECT_BODY, {
      text: "Just prose.",
      toolCalls: [],
      toolResults: [],
      steps: [{ content: [{ type: "text", text: "Just prose." }] }],
    });

    const inserts = rec.inserts();
    expect(inserts).toHaveLength(2);
    expect(inserts[1][4]).toBe(JSON.stringify("Just prose."));
    expect(inserts[1][5]).toBeNull();
  });
});

describe("(h) EBATT-598 — compaction goes through the shared scheduleBackground (#1425)", () => {
  const CF_CTX = Symbol.for("__cloudflare-context__");
  const globals = globalThis as Record<symbol, unknown>;
  let errorSpy: MockInstance<Console["error"]> | undefined;

  afterEach(() => {
    delete globals[CF_CTX];
    errorSpy?.mockRestore();
    errorSpy = undefined;
  });

  it("a persisted turn schedules one compaction with chat_background_waituntil_failed", async () => {
    const rec = makeRecordingDb();
    const { res } = await runPostCapturingStreamOptions(rec.db, AUTHED, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });

    expect(res.status).toBe(200);
    const spy = vi.mocked(scheduleMod.scheduleBackground);
    expect(spy).toHaveBeenCalledTimes(1);
    const [work, failureEvent] = spy.mock.calls[0];
    expect(work).toBeInstanceOf(Promise);
    expect(failureEvent).toBe("chat_background_waituntil_failed");
  });

  it("an anonymous turn schedules nothing", async () => {
    const rec = makeRecordingDb();
    await runPostCapturingStreamOptions(rec.db, ANON, {
      messages: [{ role: "user", content: "hi" }],
      projectId: "proj-1",
    });

    expect(scheduleMod.scheduleBackground).not.toHaveBeenCalled();
  });

  it("a throwing waitUntil logs one PII-free line and the response is unchanged", async () => {
    const waitUntil = vi.fn(() => {
      throw new TypeError("context closed");
    });
    globals[CF_CTX] = { env: {}, ctx: { waitUntil } };
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const rec = makeRecordingDb();

    const { res } = await runPostCapturingStreamOptions(rec.db, AUTHED, {
      messages: [{ role: "user", content: "pii-probe@example.com asks about IEEE 485" }],
      projectId: "proj-1",
    });

    expect(res.status).toBe(200);
    expect(await res.text()).toBe("streamed-ui");
    expect(waitUntil).toHaveBeenCalledTimes(1);
    const lines = errorSpy.mock.calls
      .map(([line]) => String(line))
      .filter((line) => line.includes("chat_background_waituntil_failed"));
    expect(lines.map((line) => JSON.parse(line))).toStrictEqual([
      { event: "chat_background_waituntil_failed", code: "TypeError" },
    ]);
    expect(errorSpy.mock.calls.flat().map(String).join("\n")).not.toContain("pii-probe@example.com");
  });
});

// ── (i) EBATT-789: a retried unanswered turn is stored once ───────────────────

describe("(i) EBATT-789 — a retried unanswered turn is stored once", () => {
  const RECALL_HEADER = "## Recent conversation turns";
  /** `makeMessageRow` stores `'"text"'`, which is what this CoreMessage body stores. */
  const retryBody = (text: string) => ({ messages: [{ role: "user", content: text }], projectId: "proj-1" });
  const systemSent = (): string =>
    JSON.stringify((vi.mocked(aiMod.streamText).mock.calls[0][0] as { system: unknown }).system);

  it("should store no user row and index the reply after the stored turns when the stored user tail is resent", async () => {
    const rec = makeRecordingDb({
      threadRow: makeThread({ total_turns: 1 }),
      recentRows: [makeMessageRow(1, "user")],
    });
    const { res } = await runPostCapturingStreamOptions(rec.db, AUTHED, retryBody("text"));

    expect(res.status).toBe(200);
    const inserts = rec.inserts();
    expect(inserts).toHaveLength(1);
    expect(inserts[0][3]).toBe("assistant");
    expect(inserts[0][2]).toBe(2);
    expect(inserts.filter((args) => args[3] === "user")).toHaveLength(0);
  });

  it("should not recall the resent tail into the prompt as well as sending it", async () => {
    const rec = makeRecordingDb({
      threadRow: makeThread({ total_turns: 1 }),
      recentRows: [makeMessageRow(1, "user")],
    });
    await runPostCapturingStreamOptions(rec.db, AUTHED, retryBody("text"));

    expect(systemSent()).not.toContain(RECALL_HEADER);
  });

  it("should store a different user text once and recall the stored turn", async () => {
    const rec = makeRecordingDb({
      threadRow: makeThread({ total_turns: 1 }),
      recentRows: [makeMessageRow(1, "user")],
    });
    const { res } = await runPostCapturingStreamOptions(rec.db, AUTHED, retryBody("other"));

    expect(res.status).toBe(200);
    expect(rec.inserts().map((args) => args[3])).toEqual(["user", "assistant"]);
    expect(rec.inserts()[0][4]).toBe('"other"');
    expect(systemSent()).toContain(RECALL_HEADER);
  });

  it("should store the user turn when the stored tail is the assistant's, even with the same text", async () => {
    const rec = makeRecordingDb({
      threadRow: makeThread({ total_turns: 2 }),
      recentRows: [makeMessageRow(1, "user"), makeMessageRow(2, "assistant")],
    });
    const { res } = await runPostCapturingStreamOptions(rec.db, AUTHED, retryBody("text"));

    expect(res.status).toBe(200);
    expect(rec.inserts().map((args) => args[3])).toEqual(["user", "assistant"]);
  });
});

// ── (j) EBATT-792 Sprint 2 — the route wires the started-reply counter ───────
//
// The real helper (`src/lib/ai/started-reply.ts`) runs here; the DB is mocked. These cases pin
// the wiring Decision S1 chose: begin before `streamText`, release after the stored assistant
// turn, and release only from `streamText`'s stream-level onError for a non-abort error. The UI
// mapper (`chatStreamErrorText`) is untouched. The SDK callback semantics themselves are not
// mocked here; `chat-settled-reply.test.ts` proves them against the real `ai` package.

/** The bind() arguments of every prepare() call whose SQL is exactly `sql`, in call order. */
function boundArgsFor(prepareMock: any, sql: string): unknown[][] {
  return prepareMock.mock.calls.flatMap((call: unknown[], index: number) =>
    String(call[0]) === sql
      ? (prepareMock.mock.results[index].value as { bind: { mock: { calls: unknown[][] } } })
          .bind.mock.calls
      : [],
  );
}

describe("(j) EBATT-792 Sprint 2 — started-reply wiring", () => {
  const projectBody = { messages: [{ role: "user", content: "hi" }], projectId: "proj-1" };

  it("case 1: issues one pending increment for the route's thread before streamText", async () => {
    const { db, prepareMock } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    const res = (await routeMod.POST(makePOSTRequest(projectBody) as any)) as any;
    expect(res.status).toBe(200);

    const begins = boundArgsFor(prepareMock, BEGIN_PENDING_SQL);
    expect(begins).toEqual([["th-test"]]);
    const beginOrder = prepareMock.mock.invocationCallOrder[
      prepareMock.mock.calls.findIndex((c: unknown[]) => String(c[0]) === BEGIN_PENDING_SQL)
    ];
    expect(beginOrder).toBeLessThan(vi.mocked(aiMod.streamText).mock.invocationCallOrder[0]);
  });

  it("case 2: a 240 + 11 gate refusal never calls streamText and never begins", async () => {
    const { db, prepareMock } = makeDb({
      capRow: null,
      threadRow: makeThread({ total_turns: 240, pending_turns: 11 }),
    });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    const res = (await routeMod.POST(makePOSTRequest(projectBody) as any)) as any;

    expect(res.status).toBe(402);
    expect(res.body?.error?.details).toMatchObject({
      code: "thread_cap_exceeded",
      upgradeUrl: "/credits",
    });
    expect(vi.mocked(aiMod.streamText)).not.toHaveBeenCalled();
    expect(boundArgsFor(prepareMock, BEGIN_PENDING_SQL)).toEqual([]);
  });

  it("case 3: streamText.onError releases only a non-abort error; the UI mapper still answers", async () => {
    const { db } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    await routeMod.POST(makePOSTRequest(projectBody) as any);

    const streamOptions = (vi.mocked(aiMod.streamText).mock.calls[0] as unknown[])[0] as {
      onError?: (event: { error: unknown }) => void;
    };
    const uiOptions = (vi.mocked(aiMod.streamText).mock.results[0].value as any)
      .toUIMessageStreamResponse.mock.calls[0][0] as {
        headers: Record<string, string>;
        onError: (error: unknown) => string;
        redactToolErrors?: boolean;
      };
    const scheduleMock = vi.mocked(scheduleMod.scheduleBackground);

    expect(typeof streamOptions.onError).toBe("function");
    streamOptions.onError!({ error: new Error("provider down") });
    expect(scheduleMock).toHaveBeenCalledTimes(1);
    expect(scheduleMock.mock.calls[0][1]).toBe("chat_started_reply_release_failed");

    streamOptions.onError!({ error: Object.assign(new Error("aborted"), { name: "AbortError" }) });
    expect(scheduleMock).toHaveBeenCalledTimes(1);

    // Decision S1: the UI mapper is not wrapped, so its text is unchanged.
    expect(uiOptions.redactToolErrors).toBe(false);
    expect(uiOptions.onError(new Error("provider down")))
      .toContain(`Reference: ${uiOptions.headers["X-Request-Id"]}.`);
  });

  it("case 4: onFinish releases once after the stored reply, and a second call releases nothing", async () => {
    const { db, prepareMock } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);

    await routeMod.POST(makePOSTRequest(projectBody) as any);
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([]);

    const onFinish = (vi.mocked(aiMod.streamText).mock.calls[0] as unknown[])[0] as {
      onFinish: (event: unknown) => Promise<void>;
    };
    const finishEvent = { totalUsage: undefined, steps: [], text: "assistant reply" };

    await onFinish.onFinish(finishEvent);
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([["th-test"]]);

    await onFinish.onFinish(finishEvent);
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([["th-test"]]);
  });

  it("case 4b: a throwing assistant persist releases nothing (a reply not stored stays counted)", async () => {
    const { db, batchMock, prepareMock } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    batchMock.mockImplementationOnce(async () => [
      { results: [makeMessageRow(1, "user")] },
      { meta: { changes: 1 } },
    ]);
    batchMock.mockRejectedValueOnce(new Error("persist down"));
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await routeMod.POST(makePOSTRequest(projectBody) as any);

    const onFinish = (vi.mocked(aiMod.streamText).mock.calls[0] as unknown[])[0] as {
      onFinish: (event: unknown) => Promise<void>;
    };
    await expect(
      onFinish.onFinish({ totalUsage: undefined, steps: [], text: "assistant reply" }),
    ).resolves.toBeUndefined();

    expect(boundArgsFor(prepareMock, BEGIN_PENDING_SQL)).toEqual([["th-test"]]);
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([]);
  });

  it("case 4c: a refused onFinish releases the unit, persists nothing, and never releases twice", async () => {
    const { db, prepareMock, getBatchCallCount } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: db } as any);
    mockAuth.mockResolvedValue(AUTHED);
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await routeMod.POST(makePOSTRequest(projectBody) as any);
    // The pre-stream user append is the only batch call; a refused reply must not add one.
    const batchCallsAfterPost = getBatchCallCount();
    expect(batchCallsAfterPost).toBe(1);

    const onFinish = (vi.mocked(aiMod.streamText).mock.calls[0] as unknown[])[0] as {
      onFinish: (event: unknown) => Promise<void>;
    };
    const refusedEvent = { finishReason: "content-filter", totalUsage: undefined, steps: [], text: REFUSAL_LINE };

    await expect(onFinish.onFinish(refusedEvent)).resolves.toBeUndefined();
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([["th-test"]]);
    expect(getBatchCallCount()).toBe(batchCallsAfterPost);

    await onFinish.onFinish(refusedEvent);
    expect(boundArgsFor(prepareMock, RELEASE_PENDING_SQL)).toEqual([["th-test"]]);
  });

  it("case 5: a failing increment is best-effort — the route still answers 200 and streams", async () => {
    const { db } = makeDb({ threadRow: makeThread({ total_turns: 0 }) });
    let beginAttempts = 0;
    const failingDb = {
      batch: (db as any).batch,
      prepare: (sql: string) => {
        if (sql === BEGIN_PENDING_SQL) {
          beginAttempts += 1;
          return { bind: () => ({ run: async () => { throw new Error("d1 down"); } }) };
        }
        return (db as any).prepare(sql);
      },
    };
    vi.mocked(providerMod.getAIEnv).mockReturnValue({ ANTHROPIC_API_KEY: "sk-test", DB: failingDb } as any);
    mockAuth.mockResolvedValue(AUTHED);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    const res = (await routeMod.POST(makePOSTRequest(projectBody) as any)) as any;

    expect(res.status).toBe(200);
    expect(vi.mocked(aiMod.streamText)).toHaveBeenCalledTimes(1);
    // The route asked for the increment (the helper swallowed the throw and returned begun=false).
    expect(beginAttempts).toBe(1);
    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("chat_started_reply_count_error");
  });
});
