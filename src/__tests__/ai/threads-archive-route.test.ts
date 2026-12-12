/**
 * EBATT-221 Sprint 3 — route tests for POST /api/v1/ai/threads/[id]/archive.
 *
 * 5 cases (§8.1): archive flips status + creates a new active thread (newThreadId
 * present & distinct); delete sets deleted_at; cross-user → 404; malformed body
 * → 400; re-archive of a non-active thread → 404 (plan R4 deviation — the spec's
 * "idempotent re-archive 200" wording maps to a 404 here, since archiveThread
 * requires an active row).
 *
 * Harness mirrors src/__tests__/expert/queue-routes.test.ts: hoisted auth mock +
 * SQL-substring-dispatched D1 mock (first/batch/run) on the cloudflare-context
 * global. Real chat-store runs against the mock D1.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

const TENANT_X = "tenant-x";
const USER_ID = "user-u1";
const PROJECT_CTX = "pc-001";
const THREAD_OLD = "th-old-1";
const THREAD_NEW = "th-new-2";

type FirstResolver = (sql: string, args: readonly unknown[]) => unknown;
type RunResult = { success: true; meta: { changes: number } };

let firstResolver: FirstResolver = () => null;
let batchResolver: () => unknown[] = () => [];
let runResolver: (sql: string, args: readonly unknown[]) => RunResult = () => ({
  success: true,
  meta: { changes: 1 },
});
let prepareCalls: Array<{ sql: string; binds: readonly unknown[] }> = [];

function mkDb() {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...args: unknown[]) => {
        prepareCalls.push({ sql, binds: args });
        return {
          first: vi.fn(async () => firstResolver(sql, args)),
          all: vi.fn(async () => ({ results: [] })),
          run: vi.fn(async () => runResolver(sql, args)),
        };
      },
    })),
    batch: vi.fn(async () => batchResolver()),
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
    id: THREAD_OLD,
    tenant_id: TENANT_X,
    user_id: USER_ID,
    project_context_id: PROJECT_CTX,
    status: "active",
    total_turns: 6,
    last_compacted_at: null,
    last_message_at: 1_700_000_000,
    created_at: 1_700_000_000,
    archived_at: null,
    deleted_at: null,
    ...overrides,
  };
}

beforeEach(() => {
  prepareCalls = [];
  firstResolver = () => null;
  batchResolver = () => [];
  runResolver = () => ({ success: true, meta: { changes: 1 } });
  (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")] = {
    env: { DB: mkDb() },
  };
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[Symbol.for("__cloudflare-context__")];
  vi.clearAllMocks();
});

async function callPost(action: unknown, id = THREAD_OLD) {
  const { POST } = await import("@/app/api/v1/ai/threads/[id]/archive/route");
  return POST(
    new NextRequest(`http://localhost/api/v1/ai/threads/${id}/archive`, {
      method: "POST",
      body: JSON.stringify({ action }),
      headers: { "Content-Type": "application/json" },
    }),
    { params: Promise.resolve({ id }) },
  );
}

describe("POST /api/v1/ai/threads/[id]/archive", () => {
  it("case 1 — archive flips status and returns a distinct newThreadId", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = (sql) => {
      // Re-SELECT of the freshly-created active thread (scoped by project).
      if (sql.includes("project_context_id") && sql.includes("status = 'active'")) {
        return threadRow({ id: THREAD_NEW });
      }
      // archiveThread's internal active-row lookup + the route pre-check.
      return threadRow();
    };
    // archiveThread's batch: [UPDATE ... RETURNING *, INSERT ...].
    batchResolver = () => [
      { results: [threadRow({ status: "archived", archived_at: 1_700_000_100 })] },
      { results: [] },
    ];

    const res = await callPost("archive");
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.archived.status).toBe("archived");
    expect(data.result.archived.id).toBe(THREAD_OLD);
    expect(data.result.newThreadId).toBe(THREAD_NEW);
    expect(data.result.newThreadId).not.toBe(data.result.archived.id);
  });

  it("case 2 — delete sets deleted_at and returns deletedAt", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = () => threadRow(); // pre-check finds the owned thread
    runResolver = () => ({ success: true, meta: { changes: 1 } });

    const res = await callPost("delete");
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(typeof data.result.deleted.deletedAt).toBe("number");
    // A soft-delete UPDATE to status='deleted' was issued.
    expect(
      prepareCalls.some(
        (c) => c.sql.includes("UPDATE ai_threads") && c.sql.includes("status = 'deleted'"),
      ),
    ).toBe(true);
  });

  it("case 3 — cross-user (pre-check miss) returns 404", async () => {
    mockAuth.mockResolvedValue(authAs("user-other"));
    firstResolver = () => null; // no row owned by this (tenant, user)
    const res = await callPost("archive");
    const data = await res.json();
    expect(res.status).toBe(404);
    expect(data.success).toBe(false);
    // No mutation attempted.
    expect(prepareCalls.some((c) => c.sql.includes("UPDATE ai_threads"))).toBe(false);
  });

  it("case 4 — malformed body returns 400", async () => {
    mockAuth.mockResolvedValue(authAs());
    const res = await callPost("frobnicate");
    const data = await res.json();
    expect(res.status).toBe(400);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("validation_error");
    // Rejected before any DB access.
    expect(prepareCalls).toHaveLength(0);
  });

  it("case 5 — re-archiving a non-active thread returns 404", async () => {
    mockAuth.mockResolvedValue(authAs());
    firstResolver = () => threadRow({ status: "archived", archived_at: 1_700_000_050 });
    const res = await callPost("archive");
    const data = await res.json();
    expect(res.status).toBe(404);
    expect(data.success).toBe(false);
    // archiveThread (and its batch) must not run for a non-active thread.
    expect(prepareCalls.some((c) => c.sql.includes("status = 'active'"))).toBe(false);
  });
});
