/**
 * Tests for GET /api/v1/admin/expert-requests (EBATT-286 / P03 — read-only).
 * Auth matrix: 401 unauth, 403 user, 403 expert, 200 admin, 200 super_admin.
 * Plus status-param passthrough/validation, pageSize clamp, and the
 * questionExcerpt mapping (raw question_body never returned).
 * Mirrors src/__tests__/admin-routes.test.ts.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock the query layer (Sprint 1)
const mockListAll = vi.fn();
vi.mock("@/lib/expert/queries", () => ({
  listAllExpertRequests: (...args: unknown[]) => mockListAll(...args),
}));

// Mock tenant resolver + session (required transitively by auth-middleware)
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(role: string, userId = "user-1") {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "admin@example.com",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 = 401) {
  return {
    success: false,
    error: status === 401 ? "Authentication required" : "Forbidden",
    status,
  };
}

function emptyPage(overrides: Record<string, unknown> = {}) {
  return {
    requests: [],
    pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    ...overrides,
  };
}

beforeEach(() => {
  (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] = { env: { DB: mockDb } };
});

afterEach(() => {
  delete (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ];
  vi.clearAllMocks();
});

async function callRoute(searchParams = ""): Promise<Response> {
  const { GET } = await import("@/app/api/v1/admin/expert-requests/route");
  const url = `https://ebatt.ai/api/v1/admin/expert-requests${searchParams ? `?${searchParams}` : ""}`;
  return GET(new NextRequest(url, { method: "GET" }));
}

describe("GET /api/v1/admin/expert-requests", () => {
  it("returns 401 for an unauthenticated request and never calls the query", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callRoute();
    expect(res.status).toBe(401);
    expect(mockListAll).not.toHaveBeenCalled();
  });

  it("returns 403 for a user-role caller", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callRoute();
    expect(res.status).toBe(403);
    expect(mockListAll).not.toHaveBeenCalled();
  });

  it("returns 403 for an expert-role caller (expert is below admin)", async () => {
    mockAuth.mockResolvedValue(authSuccess("expert"));
    const res = await callRoute();
    expect(res.status).toBe(403);
  });

  it("returns 200 with requests + pagination for an admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListAll.mockResolvedValue(
      emptyPage({
        requests: [
          {
            id: "er-1",
            status: "pending",
            question_body: "x".repeat(500),
            credits_charged: 5,
            submitted_at: 1_750_000_000,
            claimed_at: null,
            answered_at: null,
            cancelled_at: null,
            scheduled_at: null,
            booking_status: null,
            expert_user_id: null,
            asker_email: "user@ebatt.ai",
            expert_email: null,
            project_context_id: "pc-1",
            project_name: "Substation A",
            project_code: "PRJ-001",
          },
        ],
        pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );

    const res = await callRoute();
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(Array.isArray(data.result.requests)).toBe(true);
    expect(data.result.pagination.total).toBe(1);
    expect(data.result.requests[0].project.projectCode).toBe("PRJ-001");
  });

  it("returns 200 for a super_admin (hierarchy admits it)", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockListAll.mockResolvedValue(emptyPage());
    const res = await callRoute();
    expect(res.status).toBe(200);
  });

  it("forwards a valid status filter and drops an invalid one", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListAll.mockResolvedValue(emptyPage());

    await callRoute("status=pending");
    expect(mockListAll).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      1,
      20,
      { status: "pending" },
    );

    await callRoute("status=bogus");
    expect(mockListAll).toHaveBeenLastCalledWith(
      expect.anything(),
      "ebatt",
      1,
      20,
      { status: undefined },
    );
  });

  it("parses page/pageSize and clamps pageSize to 100", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListAll.mockResolvedValue(emptyPage());

    await callRoute("page=2&pageSize=50");
    expect(mockListAll).toHaveBeenLastCalledWith(expect.anything(), "ebatt", 2, 50, {
      status: undefined,
    });

    await callRoute("pageSize=999");
    expect(mockListAll).toHaveBeenLastCalledWith(expect.anything(), "ebatt", 1, 100, {
      status: undefined,
    });
  });

  it("maps question_body to a questionExcerpt and never returns the raw body", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const longBody = "y".repeat(500);
    mockListAll.mockResolvedValue(
      emptyPage({
        requests: [
          {
            id: "er-2",
            status: "answered",
            question_body: longBody,
            credits_charged: 5,
            submitted_at: 1_750_000_100,
            claimed_at: 1_750_000_200,
            answered_at: 1_750_000_300,
            cancelled_at: null,
            scheduled_at: null,
            booking_status: null,
            expert_user_id: "xu-1",
            asker_email: "asker@ebatt.ai",
            expert_email: "expert@ebatt.ai",
            project_context_id: "pc-2",
            project_name: "Telecom B",
            project_code: "PRJ-002",
          },
        ],
        pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      }),
    );

    const res = await callRoute();
    const data = await res.json();
    const row = data.result.requests[0];
    expect(row.questionExcerpt).toBe(longBody.slice(0, 200));
    expect(row.questionExcerpt.length).toBe(200);
    expect(row).not.toHaveProperty("question_body");
    expect(row).not.toHaveProperty("questionBody");
    expect(row.expertEmail).toBe("expert@ebatt.ai");
  });
});
