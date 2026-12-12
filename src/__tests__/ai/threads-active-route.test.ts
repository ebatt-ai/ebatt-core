/**
 * EBATT-221 Sprint 3 — route tests for GET /api/v1/ai/threads/active.
 *
 * 5 cases (§8.1): 401 unauth; 200 thread payload + cap; 200 null-shape when the
 * caller has no active thread; cross-tenant isolation → null-shape; ≤20 raw-turn
 * passthrough + correct (tenant, user, project) scoping.
 *
 * Harness mirrors src/__tests__/expert/queue-routes.test.ts: hoisted auth mock +
 * a SQL-substring-dispatched D1 mock on the __cloudflare-context__ global. The
 * real chat-store runs against the mock D1 (no F3 chat-store mocking needed for
 * this route).
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const TENANT_X = "tenant-x";
const TENANT_Y = "tenant-y";
const USER_ID = "user-u1";
const PROJECT_CTX = "pc-001";
const THREAD_ID = "th-active-1";

type FirstResolver = (sql: string, args: readonly unknown[]) => unknown;
type AllResolver = (sql: string, args: readonly unknown[]) => { results: unknown[] };

let firstResolver: FirstResolver = () => null;
let allResolver: AllResolver = () => ({ results: [] });
let prepareCalls: Array<{ sql: string; binds: readonly unknown[] }> = [];

function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        prepareCalls.push({ sql, binds: args });
        return {
          first: vi.fn(async () => firstResolver(sql, args)),
          all: vi.fn(async () => allResolver(sql, args)),
          run: vi.fn(async () => ({ success: true, meta: { changes: 1 } })),
        };
      },
    })),
    batch: vi.fn().mockResolvedValue([]),
  };
}

function authAs(userId = USER_ID, tenantId = TENANT_X) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: `${userId}@ex.com`,
      tenantId,
      role: "user",
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function threadRow(overrides: Record<string, unknown> = {}) {
  return {
    id: THREAD_ID,
    tenant_id: TENANT_X,
    user_id: USER_ID,
    project_context_id: PROJECT_CTX,
    status: "active",
    total_turns: 4,
    last_compacted_at: null,
    last_message_at: 1_700_000_000,
    created_at: 1_700_000_000,
    archived_at: null,
    deleted_at: null,
    ...overrides,
  };
}

function messageRow(turnIndex: number) {
  return {
    id: `msg-${turnIndex}`,
    thread_id: THREAD_ID,
    turn_index: turnIndex,
    role: turnIndex % 2 === 1 ? "user" : "assistant",
    content_json: JSON.stringify(`turn ${turnIndex}`),
    tool_calls_json: null,
    tool_results_json: null,
    created_at: 1_700_000_000 + turnIndex,
  };
}

beforeEach(() => {
  prepareCalls = [];
  firstResolver = () => null;
  allResolver = () => ({ results: [] });
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mkDb() },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.clearAllMocks();
});

async function callGet(url = `http://localhost/api/v1/ai/threads/active?projectId=${PROJECT_CTX}`) {
  const { GET } = await import("@/app/api/v1/ai/threads/active/route");
  return GET(new NextRequest(url));
}

describe("GET /api/v1/ai/threads/active", () => {
  it("case 1 — unauthenticated request returns 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(401);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("authentication_error");
  });

  it("case 2 — authed with an active thread returns the payload + cap", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = (sql) => {
      if (sql.includes("FROM ai_threads") && sql.includes("status = 'active'")) return threadRow();
      if (sql.includes("FROM ai_thread_checkpoints")) return null;
      if (sql.includes("FROM credits")) return null; // free tier
      return null;
    };
    allResolver = (sql) =>
      sql.includes("FROM ai_messages") ? { results: [messageRow(3), messageRow(4)] } : { results: [] };

    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.thread.id).toBe(THREAD_ID);
    expect(data.result.messages).toHaveLength(2);
    expect(data.result.checkpoint).toBeNull();
    expect(data.result.cap.cap).toBe(200); // FREE_TURN_CAP
    expect(data.result.cap.totalTurns).toBe(4);
    expect(data.result.cap.warning).toBe(false);
  });

  it("case 2b — EBATT-792: cap.totalTurns includes pending turns and the raw row carries them", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = (sql) => {
      if (sql.includes("FROM ai_threads") && sql.includes("status = 'active'"))
        return threadRow({ total_turns: 4, pending_turns: 3 });
      if (sql.includes("FROM ai_thread_checkpoints")) return null;
      if (sql.includes("FROM credits")) return null; // free tier
      return null;
    };
    allResolver = (sql) =>
      sql.includes("FROM ai_messages") ? { results: [] } : { results: [] };

    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.cap.totalTurns).toBe(7);
    expect(data.result.cap.exceeded).toBe(false);
    expect(data.result.thread.pending_turns).toBe(3);
  });

  it("case 3 — authed but no active thread returns the null shape (200)", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = () => null; // selectActiveThread → no row
    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.thread).toBeNull();
    expect(data.result.messages).toEqual([]);
    expect(data.result.checkpoint).toBeNull();
    expect(data.result.cap).toEqual({ totalTurns: 0, cap: 200, warning: false, exceeded: false });
    // getThreadCapStatus must NOT have been consulted (no credits probe).
    expect(prepareCalls.some((c) => c.sql.includes("FROM credits"))).toBe(false);
  });

  it("case 4 — cross-tenant projectId scopes to caller tenant and yields null shape", async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, TENANT_X));
    firstResolver = () => null; // no row visible for tenant-x
    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.thread).toBeNull();
    // The active-thread SELECT is bound to the caller's tenant, never tenant-y.
    const sel = prepareCalls.find(
      (c) => c.sql.includes("FROM ai_threads") && c.sql.includes("status = 'active'"),
    );
    expect(sel?.binds[0]).toBe(TENANT_X);
    expect(prepareCalls.every((c) => !c.binds.includes(TENANT_Y))).toBe(true);
  });

  it("case 5 — returns the ≤20 raw-turn slice and scopes by (tenant, user, project)", async () => {
    mockAuth.mockResolvedValue(authAs());
    const twenty = Array.from({ length: 20 }, (_, i) => messageRow(i + 5));
    firstResolver = (sql) => {
      if (sql.includes("FROM ai_threads") && sql.includes("status = 'active'")) return threadRow();
      if (sql.includes("FROM ai_thread_checkpoints"))
        return { id: "cp-1", thread_id: THREAD_ID, through_turn_index: 4, summary_text: "s", decisions_json: null, source_turn_count: 4, created_at: 1 };
      if (sql.includes("FROM credits")) return null;
      return null;
    };
    allResolver = (sql) => (sql.includes("FROM ai_messages") ? { results: twenty } : { results: [] });

    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.messages).toHaveLength(20);
    expect(data.result.checkpoint.through_turn_index).toBe(4);
    // Active-thread lookup bound to (tenant, user, project).
    const sel = prepareCalls.find(
      (c) => c.sql.includes("FROM ai_threads") && c.sql.includes("status = 'active'"),
    );
    expect(sel?.binds).toEqual([TENANT_X, USER_ID, PROJECT_CTX]);
    // Message slice capped at 20 (the LIMIT bind).
    const msgSel = prepareCalls.find((c) => c.sql.includes("FROM ai_messages"));
    expect(msgSel?.binds).toContain(20);
  });
});

// EBATT-972: the optional `before` page + additive `hasOlder`/`conversationTurns`.
describe("GET /api/v1/ai/threads/active — EBATT-972 paging", () => {
  beforeEach(() => {
    mockAuth.mockResolvedValue(authAs());
  });

  function pageResolvers() {
    firstResolver = (sql) => {
      if (sql.includes("FROM ai_threads")) return threadRow();
      if (sql.includes("FROM ai_thread_checkpoints")) return null;
      if (sql.includes("SELECT 1 AS older")) return { older: 1 };
      if (sql.includes("COUNT(*)")) return { total: 42 };
      if (sql.includes("FROM credits")) return null;
      return null;
    };
    allResolver = (sql) =>
      sql.includes("FROM ai_messages") ? { results: [messageRow(25)] } : { results: [] };
  }

  it.each(["abc", "0", "-1", "1.5", "1e3", "025", ""])(
    "rejects before=%j as a validation_error with no D1 read",
    async (raw) => {
      const res = await callGet(
        `http://localhost/api/v1/ai/threads/active?projectId=${PROJECT_CTX}&before=${raw}`,
      );
      const data = await res.json();
      expect(res.status).toBe(400);
      expect(data.success).toBe(false);
      expect(data.error.type).toBe("validation_error");
      expect(data.error.message).toContain("before must be a positive integer");
      expect(prepareCalls.some((c) => c.sql.includes("FROM ai_messages"))).toBe(false);
    },
  );

  it("passes a valid before into the window bind and returns the additive counts", async () => {
    pageResolvers();
    const res = await callGet(
      `http://localhost/api/v1/ai/threads/active?projectId=${PROJECT_CTX}&before=25`,
    );
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.hasOlder).toBe(true);
    expect(data.result.conversationTurns).toBe(42);
    const window = prepareCalls.find((c) => c.sql.includes("ORDER BY turn_index DESC LIMIT"));
    expect(window?.binds).toEqual([THREAD_ID, 0, 25, 20]);
  });

  it("carries hasOlder false and conversationTurns 0 on the null shape", async () => {
    firstResolver = () => null;
    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.hasOlder).toBe(false);
    expect(data.result.conversationTurns).toBe(0);
  });

  it("carries hasOlder false and conversationTurns 0 on the cross-tenant shape", async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, TENANT_X));
    firstResolver = () => null;
    const res = await callGet();
    const data = await res.json();
    expect(data.result.thread).toBeNull();
    expect(data.result.hasOlder).toBe(false);
    expect(data.result.conversationTurns).toBe(0);
  });
});
