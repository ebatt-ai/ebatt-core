/**
 * POST / DELETE /api/v1/ai/messages/[id]/feedback route tests
 * (EBATT-479 Sprint 4, spec §5 Sprint 4). Follows the mock-and-stub pattern of
 * vendor-leads-status-route.test.ts: auth and the feedback store are mocked, so
 * every status-code branch is exercised without a real D1.
 *
 * Two deliberate deviations from the spec's literal case text, both recorded in
 * docs/plans/EBATT-479-Sprint4-implementation-plan.md §2.1 / §2.2:
 *
 *  - case 6 cannot byte-compare two 404 bodies: apiError mints a random
 *    requestId per call (response.ts:70) into metadata.requestId and
 *    X-Request-Id. `errorShape()` strips metadata and compares the rest, which
 *    is the collapse property §2.5 actually cares about.
 *  - case 8 needs REAL limiter arithmetic plus an observable recordHit count,
 *    so rolling-window is mocked by DELEGATION, not replacement.
 *
 *   1. POST {vote:1} → 200 PublicFeedback, tenant/user/snapshot stripped
 *   2. re-vote → 200, upsert called exactly once (no read-modify-write)
 *   3. vote:0 / vote:"1" / 501-char comment → 400 with issues
 *   4. malformed JSON body → 400, store never read
 *   5. findOwnedMessage → null → 404
 *   6. role:"user" row → 404 with the SAME error shape as case 5
 *   7. unauthenticated POST → 401, no store call
 *   8. 31st write in the window → 429, no upsert, no recordHit
 *   9. snapshot derives from sibling tool rows, not owned.tool_results_json
 *  10. ai_feedback_recorded log line carries no `comment` key
 *  11. DELETE with a row → 200 {retracted:true}
 *  12. DELETE when nothing was retracted → 404
 *  13. DELETE unauthenticated → 401, no store call
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import type {
  AiMessageFeedbackRow,
  OwnedMessageRef,
} from "@/lib/ai/feedback-store";

vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: vi.fn(),
}));
vi.mock("@/lib/ai/feedback-store", () => ({
  findOwnedMessage: vi.fn(),
  listToolResultsForTurn: vi.fn(),
  upsertMessageFeedback: vi.fn(),
  deleteMessageFeedback: vi.fn(),
}));
// DELEGATING mock (plan §2.2): the real bucket arithmetic and the real
// _resetRollingWindow stay in play, while recordHit's call count stays
// observable for case 8.
vi.mock("@/lib/rate-limit/rolling-window", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limit/rolling-window")>();
  return { ...actual, recordHit: vi.fn(actual.recordHit) };
});

import { authenticateRequest } from "@/lib/api/auth-middleware";
import {
  findOwnedMessage,
  listToolResultsForTurn,
  upsertMessageFeedback,
  deleteMessageFeedback,
} from "@/lib/ai/feedback-store";
import { recordHit, _resetRollingWindow } from "@/lib/rate-limit/rolling-window";

const mockAuth = authenticateRequest as ReturnType<typeof vi.fn>;
const mockFindOwned = findOwnedMessage as ReturnType<typeof vi.fn>;
const mockListToolResults = listToolResultsForTurn as ReturnType<typeof vi.fn>;
const mockUpsert = upsertMessageFeedback as ReturnType<typeof vi.fn>;
const mockDelete = deleteMessageFeedback as ReturnType<typeof vi.fn>;
const mockRecordHit = recordHit as ReturnType<typeof vi.fn>;

(globalThis as any)[Symbol.for("__cloudflare-context__")] = {
  env: { DB: { prepare: vi.fn() } },
};

const USER_ID = "user-1";
/** Unexported literal at src/app/api/v1/ai/messages/[id]/feedback/route.ts:61. */
const RATE_SCOPE = "ai_feedback_user";
const FEEDBACK_MAX_PER_HOUR = 30;

const okAuth = {
  success: true as const,
  context: {
    authMethod: "session" as const,
    userId: USER_ID,
    email: "u1@e.com",
    tenantId: "tenant-1",
    role: "user" as const,
    rateLimitTier: "free" as const,
  },
  tenant: {} as never,
};

const ownedAssistant: OwnedMessageRef = {
  message_id: "msg-1",
  thread_id: "thread-1",
  turn_index: 7,
  role: "assistant",
  // Always NULL in production on an assistant row — spec §2.3.
  tool_results_json: null,
  model_id: "claude-x",
};

/** tenant_id / user_id / surfaced_manufacturers_json are POPULATED on purpose:
 *  case 1 asserts toPublicFeedback strips them, which is vacuous otherwise. */
const feedbackRow: AiMessageFeedbackRow = {
  id: "fb-1",
  tenant_id: "tenant-1",
  user_id: USER_ID,
  thread_id: "thread-1",
  message_id: "msg-1",
  vote: 1,
  qualifier: "great",
  comment: "helpful",
  model_id: "claude-x",
  surfaced_manufacturers_json: '["EnerSys"]',
  created_at: 1_700_000_000,
  updated_at: 1_700_000_100,
};

const URL_FOR = (id: string) =>
  `https://ebatt.ai/api/v1/ai/messages/${id}/feedback`;

function postReqRaw(id: string, rawBody: string): NextRequest {
  return new NextRequest(URL_FOR(id), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: rawBody,
  });
}
const postReq = (id: string, body: unknown): NextRequest =>
  postReqRaw(id, JSON.stringify(body));
const delReq = (id: string): NextRequest =>
  new NextRequest(URL_FOR(id), { method: "DELETE" });
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });

/** Caller-visible error contract with the random-per-call metadata removed. */
async function errorShape(res: Response): Promise<Record<string, unknown>> {
  const body = (await res.json()) as Record<string, unknown>;
  const { metadata: _metadata, ...rest } = body;
  return { status: res.status, ...rest };
}

let logSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.clearAllMocks();
  // Load-bearing: without this, bucket state leaks and case 8 passes for the
  // wrong reason.
  _resetRollingWindow();
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  mockAuth.mockResolvedValue(okAuth);
  mockListToolResults.mockResolvedValue([]);
});

afterEach(() => {
  logSpy.mockRestore();
});

describe("POST /api/v1/ai/messages/[id]/feedback", () => {
  it("1. {vote:1} → 200 PublicFeedback without tenant/user/snapshot fields", async () => {
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    mockUpsert.mockResolvedValueOnce(feedbackRow);
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-1", { vote: 1 }), ctx("msg-1"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.feedback).toEqual({
      messageId: "msg-1",
      vote: 1,
      qualifier: "great",
      comment: "helpful",
      createdAt: 1_700_000_000,
      updatedAt: 1_700_000_100,
    });
    const keys = Object.keys(data.result.feedback);
    expect(keys).not.toContain("tenantId");
    expect(keys).not.toContain("tenant_id");
    expect(keys).not.toContain("userId");
    expect(keys).not.toContain("user_id");
    expect(keys).not.toContain("surfacedManufacturersJson");
    expect(keys).not.toContain("surfaced_manufacturers_json");
  });

  it("2. re-vote {vote:-1} → 200 and upserts exactly once", async () => {
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    mockUpsert.mockResolvedValueOnce({ ...feedbackRow, vote: -1 });
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-1", { vote: -1 }), ctx("msg-1"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.feedback.vote).toBe(-1);
    expect(mockUpsert).toHaveBeenCalledTimes(1);
    expect(mockUpsert).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ vote: -1, userId: USER_ID }),
    );
  });

  it("3. vote:0, vote:'1' and a 501-char comment each → 400 with issues", async () => {
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const bodies: unknown[] = [
      { vote: 0 },
      { vote: "1" },
      { vote: 1, comment: "x".repeat(501) },
    ];
    for (const body of bodies) {
      mockFindOwned.mockResolvedValue(ownedAssistant);
      const res = await POST(postReq("msg-1", body), ctx("msg-1"));
      expect(res.status).toBe(400);
      const data = await res.json();
      expect(data.error.type).toBe("validation_error");
      expect(data.error.message).toBe("Invalid feedback body");
      expect(Array.isArray(data.error.details.issues)).toBe(true);
      expect(data.error.details.issues.length).toBeGreaterThan(0);
    }
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("4. malformed JSON body → 400 and the store is never read", async () => {
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReqRaw("msg-1", "{not json"), ctx("msg-1"));
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error.message).toBe("Invalid JSON body");
    // The parse guard precedes the D1 read.
    expect(mockFindOwned).not.toHaveBeenCalled();
  });

  it("5. findOwnedMessage → null → 404 Message not found", async () => {
    mockFindOwned.mockResolvedValueOnce(null);
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-x", { vote: 1 }), ctx("msg-x"));
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error.message).toBe("Message not found");
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("6. role:'user' row → 404 with the same error shape as the missing case", async () => {
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    mockFindOwned.mockResolvedValueOnce(null);
    const resNull = await POST(postReq("msg-x", { vote: 1 }), ctx("msg-x"));
    mockFindOwned.mockResolvedValueOnce({ ...ownedAssistant, role: "user" });
    const resUserRole = await POST(postReq("msg-1", { vote: 1 }), ctx("msg-1"));
    // metadata.requestId is random per call (plan §2.1) — compare the rest.
    expect(await errorShape(resUserRole)).toEqual(await errorShape(resNull));
  });

  it("7. unauthenticated POST → 401 and no store call", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-1", { vote: 1 }), ctx("msg-1"));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockFindOwned).not.toHaveBeenCalled();
    expect(mockUpsert).not.toHaveBeenCalled();
  });

  it("8. the 31st write in the window → 429, no upsert, no recordHit", async () => {
    // Seed the real bucket to the cap directly — deterministic and ~30x faster
    // than 30 full POSTs.
    for (let i = 0; i < FEEDBACK_MAX_PER_HOUR; i++) {
      // The imported binding IS the delegating spy, so this writes the real bucket.
      recordHit(RATE_SCOPE, USER_ID);
    }
    mockRecordHit.mockClear();
    mockFindOwned.mockResolvedValue(ownedAssistant);
    mockUpsert.mockResolvedValue(feedbackRow);
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-1", { vote: 1 }), ctx("msg-1"));
    expect(res.status).toBe(429);
    const data = await res.json();
    expect(data.error.type).toBe("rate_limit_exceeded");
    expect(data.error.details.retryAfterSec).toBeGreaterThanOrEqual(1);
    expect(mockUpsert).not.toHaveBeenCalled();
    // A denied request must not burn quota.
    expect(mockRecordHit).not.toHaveBeenCalled();
  });

  it("9. the snapshot derives from the turn's sibling tool rows (§2.3)", async () => {
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    // extractSurfacedManufacturers is deliberately NOT mocked, so this asserts
    // the derived string, not merely that a function was called.
    mockListToolResults.mockResolvedValueOnce([
      JSON.stringify({ recommendations: [{ manufacturerName: "EnerSys" }] }),
    ]);
    mockUpsert.mockResolvedValueOnce(feedbackRow);
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await POST(postReq("msg-1", { vote: 1 }), ctx("msg-1"));
    expect(res.status).toBe(200);
    expect(mockListToolResults).toHaveBeenCalledWith(
      expect.anything(),
      "thread-1",
      7,
    );
    const [, arg] = mockUpsert.mock.calls[0];
    expect(JSON.parse(arg.surfacedManufacturersJson)).toEqual(["EnerSys"]);
  });

  it("10. the ai_feedback_recorded log line carries no comment key", async () => {
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    mockUpsert.mockResolvedValueOnce(feedbackRow);
    const { POST } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    // A comment IS supplied — otherwise the assertion below is vacuous.
    const res = await POST(
      postReq("msg-1", { vote: 1, comment: "leaky secret text" }),
      ctx("msg-1"),
    );
    expect(res.status).toBe(200);
    const lines = logSpy.mock.calls
      .map((c: unknown[]) => String(c[0]))
      .filter((s: string) => s.includes("ai_feedback_recorded"));
    expect(lines).toHaveLength(1);
    const parsed = JSON.parse(lines[0]) as Record<string, unknown>;
    expect(Object.keys(parsed)).not.toContain("comment");
    expect(lines[0]).not.toContain("leaky secret text");
    // Proves the line asserted on is the real one, not an empty match.
    expect(parsed.surfaced_count).toBeDefined();
  });
});

describe("DELETE /api/v1/ai/messages/[id]/feedback", () => {
  it("11. row exists → 200 {retracted:true}", async () => {
    // Ownership is resolved BEFORE the delete (route.ts:256-259), so both stubs
    // are required — stubbing only the delete 404s from the wrong branch.
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    mockDelete.mockResolvedValueOnce(true);
    const { DELETE } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await DELETE(delReq("msg-1"), ctx("msg-1"));
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.retracted).toBe(true);
    expect(mockDelete).toHaveBeenCalledWith(expect.anything(), USER_ID, "msg-1");
  });

  it("12. nothing to retract → 404", async () => {
    mockFindOwned.mockResolvedValueOnce(ownedAssistant);
    mockDelete.mockResolvedValueOnce(false);
    const { DELETE } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await DELETE(delReq("msg-1"), ctx("msg-1"));
    expect(res.status).toBe(404);
    const data = await res.json();
    expect(data.error.message).toBe("Message not found");
  });

  it("13. unauthenticated DELETE → 401 and no store call", async () => {
    mockAuth.mockResolvedValue({
      success: false,
      error: "Authentication required",
      status: 401,
    });
    const { DELETE } = await import(
      "@/app/api/v1/ai/messages/[id]/feedback/route"
    );
    const res = await DELETE(delReq("msg-1"), ctx("msg-1"));
    expect(res.status).toBe(401);
    const data = await res.json();
    expect(data.error.type).toBe("authentication_error");
    expect(mockFindOwned).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });
});
