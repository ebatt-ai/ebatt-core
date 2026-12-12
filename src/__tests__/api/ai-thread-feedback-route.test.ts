/**
 * GET /api/v1/ai/threads/[id]/feedback route tests
 * (EBATT-479 Sprint 5, spec §5 Sprint 5). Follows the mock-and-stub pattern of
 * ai-message-feedback-route.test.ts: auth and the feedback store are mocked, so
 * every branch is exercised without a real D1.
 *
 * `@/lib/rate-limit/rolling-window` is deliberately NOT mocked and
 * `_resetRollingWindow` is deliberately NOT called: this route has no limiter
 * (spec §4.1), and mocking one would imply a control that does not exist.
 *
 * One deliberate deviation from the spec's literal case text, recorded in
 * docs/plans/EBATT-479-Sprint5-implementation-plan.md §2.2: case 3 cannot
 * byte-compare two success bodies, because apiSuccess mints a fresh random
 * requestId (response.ts:23-27, :41) and a live calculatedAt (:49) per call, so
 * two behaviourally identical responses are never byte-equal. `successShape()`
 * strips metadata and compares {status, success, result} — which is exactly what
 * §2.5's collapse property requires. Sprint 4 §2.1 established this convention
 * for the error side.
 *
 *   1. thread with two votes → 200, both projected, no tenant/user/snapshot/model
 *   2. thread with no votes → 200 {feedback: []}
 *   3. foreign thread id → 200 with the SAME success shape as case 2
 *   4. unauthenticated → 401, store never called
 *   5. store called with (db, tenantId, userId, threadId) in that order
 *   6. rows are returned in the store's order, not re-sorted
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { AiMessageFeedbackRow } from "@/lib/ai/feedback-store";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/ai/feedback-store", () => ({
  listThreadFeedbackForUser: vi.fn(),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";
import { listThreadFeedbackForUser } from "@/lib/ai/feedback-store";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockList = listThreadFeedbackForUser as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

/** Case 5 needs three mutually distinguishable values so a transposition of
 *  tenantId/userId — which typechecks, both are `string` — fails loudly. */
const TENANT_ID = "tenant-aaa";
const USER_ID = "user-bbb";
const THREAD_ID = "thread-ccc";

const okAuth = {
  success: true as const,
  context: {
    authMethod: "session" as const,
    userId: USER_ID,
    email: "u1@e.com",
    tenantId: TENANT_ID,
    role: "user" as const,
    rateLimitTier: "free" as const,
  },
  tenant: {} as never,
};

/** tenant_id / user_id / surfaced_manufacturers_json / model_id are POPULATED
 *  on purpose: case 1 asserts toPublicFeedback strips them, which is vacuous
 *  otherwise. */
function row(
  overrides: Partial<AiMessageFeedbackRow> = {},
): AiMessageFeedbackRow {
  return {
    id: "fb-1",
    tenant_id: TENANT_ID,
    user_id: USER_ID,
    thread_id: THREAD_ID,
    message_id: "msg-1",
    vote: 1,
    qualifier: "great",
    comment: "helpful",
    model_id: "claude-x",
    surfaced_manufacturers_json: '["EnerSys"]',
    created_at: 1_700_000_000,
    updated_at: 1_700_000_100,
    ...overrides,
  };
}

const getReq = (id: string): NextRequest =>
  new NextRequest(`https://ebatt.ai/api/v1/ai/threads/${id}/feedback`, {
    method: "GET",
  });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** The comparable part of a success envelope. `metadata` is stripped because
 *  apiSuccess mints a fresh requestId (response.ts:23-27) and a live
 *  calculatedAt (:49) per call, so two behaviourally identical responses are
 *  never byte-equal. Sprint 4 §2.1 established this for the error side. What
 *  §2.5's collapse property actually requires is that `success` and `result`
 *  are indistinguishable — which is exactly what this compares. */
async function successShape(res: Response): Promise<Record<string, unknown>> {
  const { success, result } = (await res.json()) as Record<string, unknown>;
  return { status: res.status, success, result };
}

async function callGet(id: string): Promise<Response> {
  const { GET } = await import("@/app/api/v1/ai/threads/[id]/feedback/route");
  return GET(getReq(id), ctx(id));
}

beforeEach(() => {
  vi.clearAllMocks();
  mockAuth.mockResolvedValue(okAuth);
});

describe("GET /api/v1/ai/threads/[id]/feedback", () => {
  it("1. thread with two votes → 200, projected without tenant/user/snapshot/model", async () => {
    mockList.mockResolvedValueOnce([
      row({ id: "fb-1", message_id: "msg-1" }),
      row({
        id: "fb-2",
        message_id: "msg-2",
        vote: -1,
        qualifier: null,
        comment: null,
        created_at: 1_700_000_500,
        updated_at: 1_700_000_500,
      }),
    ]);
    const res = await callGet(THREAD_ID);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.feedback).toEqual([
      {
        messageId: "msg-1",
        vote: 1,
        qualifier: "great",
        comment: "helpful",
        createdAt: 1_700_000_000,
        updatedAt: 1_700_000_100,
      },
      {
        messageId: "msg-2",
        vote: -1,
        qualifier: null,
        comment: null,
        createdAt: 1_700_000_500,
        updatedAt: 1_700_000_500,
      },
    ]);
    // Nothing beyond the six PublicFeedback fields may escape — key-set
    // equality, not a handful of toBeUndefined() spot checks.
    for (const entry of data.result.feedback) {
      expect(Object.keys(entry).sort()).toEqual([
        "comment",
        "createdAt",
        "messageId",
        "qualifier",
        "updatedAt",
        "vote",
      ]);
    }
  });

  it("2. thread with no votes → 200 {feedback: []}", async () => {
    mockList.mockResolvedValueOnce([]);
    const res = await callGet(THREAD_ID);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.feedback).toEqual([]);
  });

  it("3. foreign thread id → 200 with the same success shape as an empty thread", async () => {
    mockList.mockResolvedValueOnce([]);
    const empty = await successShape(await callGet(THREAD_ID));
    // The store's JOIN scopes a foreign thread out, so it too resolves to [].
    mockList.mockResolvedValueOnce([]);
    const foreign = await successShape(await callGet("someone-elses-thread"));
    expect(foreign).toEqual(empty);
    expect(foreign.status).toBe(200);
  });

  it("4. unauthenticated → 401, store never called", async () => {
    mockAuth.mockResolvedValueOnce({
      success: false,
      error: "Unauthorized",
      status: 401,
    });
    const res = await callGet(THREAD_ID);
    expect(res.status).toBe(401);
    expect(mockList).not.toHaveBeenCalled();
  });

  it("5. store is called with (db, tenantId, userId, threadId) in that order", async () => {
    mockList.mockResolvedValueOnce([]);
    await callGet(THREAD_ID);
    expect(mockList).toHaveBeenCalledWith(
      expect.anything(),
      TENANT_ID,
      USER_ID,
      THREAD_ID,
    );
  });

  it("6. preserves the store's order — the route does not re-sort", async () => {
    // Deliberately NOT created_at-ascending: the store owns ORDER BY, and a
    // .sort() in the route would be a second, divergent ordering authority.
    mockList.mockResolvedValueOnce([
      row({ id: "fb-late", message_id: "msg-late", created_at: 1_700_009_000 }),
      row({ id: "fb-mid", message_id: "msg-mid", created_at: 1_700_005_000 }),
      row({ id: "fb-early", message_id: "msg-early", created_at: 1_700_000_000 }),
    ]);
    const res = await callGet(THREAD_ID);
    const data = await res.json();
    expect(
      data.result.feedback.map((f: { messageId: string }) => f.messageId),
    ).toEqual(["msg-late", "msg-mid", "msg-early"]);
  });
});
