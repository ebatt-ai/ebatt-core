/**
 * EBATT-222 Sprint 3 (FR-wiz-5) — route tests for GET /api/v1/ai/threads/recent.
 *
 * 5 cases (plan Phase 2 / spec §5 Sprint 3):
 *   1. 401 when unauthenticated/anon.
 *   2. returns the paginated list inside the `result` envelope.
 *   3. ordered by most-recent activity DESC (COALESCE(last_message_at, created_at)).
 *   4. cross-tenant excluded — the active-thread SELECT is bound to the caller's
 *      tenant, never another tenant.
 *   5. empty-state — no active threads → `{ threads: [], total: 0 }`.
 *
 * Harness mirrors src/__tests__/ai/threads-active-route.test.ts: hoisted auth
 * mock + a SQL-substring-dispatched D1 mock on the __cloudflare-context__ global.
 * The real chat-store runs against the mock D1. Assertions target the apiSuccess
 * envelope shape (`data.result.*`), NOT a bare `{threads}` body (plan R5).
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

function authAs(userId = USER_ID, tenantId = TENANT_X, actor?: unknown) {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: `${userId}@ex.com`,
      tenantId,
      role: "user",
      rateLimitTier: "free",
      ...(actor ? { actor } : {}),
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

/** EBATT-926: an ActorContext-shaped org actor for projectScope(auth.context). */
function orgActor(orgId: string, role = "member", access = "team") {
  return {
    org: { id: orgId, slug: orgId.replace(/^org_/, ""), kind: "business", name: orgId },
    membershipRole: role,
    projectAccess: access,
    canSeeCost: false,
    capabilities: [],
    isOperatorStaff: false,
  };
}

function recentRow(overrides: Record<string, unknown> = {}) {
  return {
    thread_id: "th-1",
    project_context_id: "pc-1",
    project_name: "Data Center Alpha",
    project_code: "DC-ALPHA",
    stage: 3,
    status: "active",
    total_turns: 7,
    last_message_at: 1_700_000_500,
    created_at: 1_700_000_000,
    latest_excerpt: "Sized the battery bank for the UPS load.",
    ...overrides,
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

async function callGet(url = "http://localhost/api/v1/ai/threads/recent") {
  const { GET } = await import("@/app/api/v1/ai/threads/recent/route");
  return GET(new NextRequest(url));
}

describe("GET /api/v1/ai/threads/recent", () => {
  it("case 1 — unauthenticated request returns 401", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(401);
    expect(data.success).toBe(false);
    expect(data.error.type).toBe("authentication_error");
  });

  it("case 2 — authed returns the paginated list inside the result envelope", async () => {
    mockAuth.mockResolvedValue(authAs());
    allResolver = (sql) =>
      sql.includes("FROM ai_threads t") ? { results: [recentRow()] } : { results: [] };
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 1 } : null);

    const res = await callGet("http://localhost/api/v1/ai/threads/recent?limit=20&offset=0");
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    // The §4.3 RecentThreadsResponse is the `result`, not the top-level body.
    expect(data.result.threads).toHaveLength(1);
    expect(data.result.total).toBe(1);
    expect(data.result.limit).toBe(20);
    expect(data.result.offset).toBe(0);
    expect(data.result.threads[0].projectName).toBe("Data Center Alpha");
    expect(data.result.threads[0].latestExcerpt).toContain("UPS load");
  });

  it("case 3 — list is ordered by most-recent activity DESC", async () => {
    mockAuth.mockResolvedValue(authAs());
    // The mock returns rows in the order the SQL would; assert the query carries
    // the COALESCE(last_message_at, created_at) DESC ordering (plan R4).
    allResolver = (sql) =>
      sql.includes("FROM ai_threads t")
        ? {
            results: [
              recentRow({ thread_id: "th-new", last_message_at: 1_700_009_000 }),
              recentRow({ thread_id: "th-old", last_message_at: 1_700_000_000 }),
            ],
          }
        : { results: [] };
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 2 } : null);

    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.result.threads.map((t: { threadId: string }) => t.threadId)).toEqual([
      "th-new",
      "th-old",
    ]);
    const listSel = prepareCalls.find((c) => c.sql.includes("FROM ai_threads t"));
    expect(listSel?.sql).toContain("ORDER BY COALESCE(t.last_message_at, t.created_at) DESC");
  });

  it("case 4 — cross-tenant excluded: the SELECT is bound to the caller tenant", async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, TENANT_X));
    allResolver = () => ({ results: [] });
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 0 } : null);

    await callGet();

    const listSel = prepareCalls.find((c) => c.sql.includes("FROM ai_threads t"));
    // tenant + user are the first two binds; tenant-y must never appear.
    expect(listSel?.binds[0]).toBe(TENANT_X);
    expect(listSel?.binds[1]).toBe(USER_ID);
    expect(prepareCalls.every((c) => !c.binds.includes(TENANT_Y))).toBe(true);
    const countSel = prepareCalls.find((c) => c.sql.includes("COUNT(*)"));
    expect(countSel?.binds[0]).toBe(TENANT_X);
  });

  it("case 5 — empty-state: no active threads yields { threads: [], total: 0 }", async () => {
    mockAuth.mockResolvedValue(authAs());
    allResolver = () => ({ results: [] });
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 0 } : null);

    const res = await callGet();
    const data = await res.json();
    expect(res.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.result.threads).toEqual([]);
    expect(data.result.total).toBe(0);
  });

  it("case 6 — an org actor binds the acting-org predicate on page and count (#3089)", async () => {
    mockAuth.mockResolvedValue(authAs(USER_ID, TENANT_X, orgActor("org_b")));
    allResolver = () => ({ results: [] });
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 0 } : null);

    await callGet();

    const listSel = prepareCalls.find((c) => c.sql.includes("latest_excerpt"));
    expect(listSel?.sql).toContain("p.org_id = ?");
    expect(listSel?.binds).toEqual([TENANT_X, USER_ID, "org_b", USER_ID, USER_ID, 20, 0]);
    const countSel = prepareCalls.find((c) => c.sql.includes("COUNT(*)"));
    expect(countSel?.sql).toContain("JOIN project_contexts p");
    expect(countSel?.binds).toEqual([TENANT_X, USER_ID, "org_b", USER_ID, USER_ID]);
  });

  it("case 7 — a creator context keeps the creator rule, no org predicate", async () => {
    mockAuth.mockResolvedValue(authAs());
    allResolver = () => ({ results: [] });
    firstResolver = (sql) => (sql.includes("COUNT(*)") ? { total: 0 } : null);

    await callGet();

    const listSel = prepareCalls.find((c) => c.sql.includes("latest_excerpt"));
    expect(listSel?.sql).toContain("(p.user_id = ?)");
    expect(listSel?.sql).not.toContain("p.org_id = ?");
  });
});
