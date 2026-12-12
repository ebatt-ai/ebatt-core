/**
 * Tests for admin API routes (EBATT-015 Sprint 2).
 * Covers: GET /api/v1/admin/users (list), GET /api/v1/admin/users/[id] (detail),
 * PUT /api/v1/admin/users/[id]/role (update role).
 * Auth checks: 401 unauthenticated, 403 non-admin, 403 admin on role update,
 * 400 self-demotion, 400 last-super_admin demotion, 404 cross-tenant, 200 success.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock admin queries
const mockListUsers = vi.fn();
const mockGetUserDetail = vi.fn();
const mockUpdateUserRole = vi.fn();
const mockCountSuperAdmins = vi.fn();
vi.mock("@/lib/admin/queries", () => ({
  listUsers: (...args: unknown[]) => mockListUsers(...args),
  getUserDetail: (...args: unknown[]) => mockGetUserDetail(...args),
  updateUserRole: (...args: unknown[]) => mockUpdateUserRole(...args),
  countSuperAdmins: (...args: unknown[]) => mockCountSuperAdmins(...args),
}));

// Mock tenant resolver
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));

// Mock session (required by auth-middleware)
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

/** EBATT-657: the neutral operator ActorContext requirePlatformRole admits. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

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
      actor: OPERATOR_ACTOR,
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return {
    success: false,
    error: status === 401 ? "Authentication required" : "Forbidden",
    status,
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

// --- GET /api/v1/admin/users ---

describe("GET /api/v1/admin/users", () => {
  async function callListUsers(searchParams = ""): Promise<Response> {
    const { GET } = await import("@/app/api/v1/admin/users/route");
    const url = `https://ebatt.ai/api/v1/admin/users${searchParams ? `?${searchParams}` : ""}`;
    const req = new NextRequest(url, { method: "GET" });
    return GET(req);
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callListUsers();
    expect(res.status).toBe(401);
  });

  it("should return 403 for non-admin user", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callListUsers();
    expect(res.status).toBe(403);
  });

  it("should return 200 with user list for admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListUsers.mockResolvedValue({
      users: [{ id: "usr-1", email: "a@b.com", role: "user" }],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });

    const res = await callListUsers();
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.users).toHaveLength(1);
    expect(data.result.pagination.total).toBe(1);
  });

  it("should return 200 with user list for super_admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin"));
    mockListUsers.mockResolvedValue({
      users: [],
      pagination: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });

    const res = await callListUsers();
    expect(res.status).toBe(200);
  });

  it("should pass page and pageSize query params to listUsers", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListUsers.mockResolvedValue({
      users: [],
      pagination: { page: 2, pageSize: 10, total: 0, totalPages: 0 },
    });

    await callListUsers("page=2&pageSize=10");

    expect(mockListUsers).toHaveBeenCalledWith(
      expect.anything(), // db
      "ebatt",           // tenantId
      2,                 // page
      10,                // pageSize
    );
  });

  it("should return 400 for invalid query params", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callListUsers("page=-1");
    expect(res.status).toBe(400);
  });
});

// --- GET /api/v1/admin/users/[id] ---

describe("GET /api/v1/admin/users/[id]", () => {
  async function callGetUser(userId: string): Promise<Response> {
    const { GET } = await import("@/app/api/v1/admin/users/[id]/route");
    const req = new NextRequest(`https://ebatt.ai/api/v1/admin/users/${userId}`, {
      method: "GET",
    });
    return GET(req, { params: Promise.resolve({ id: userId }) });
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callGetUser("usr-1");
    expect(res.status).toBe(401);
  });

  it("should return 403 for non-admin user", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const res = await callGetUser("usr-1");
    expect(res.status).toBe(403);
  });

  it("should return 404 for non-existent user", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetUserDetail.mockResolvedValue(null);

    const res = await callGetUser("non-existent");
    expect(res.status).toBe(404);
  });

  it("should return 404 for cross-tenant user", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetUserDetail.mockResolvedValue(null);

    const res = await callGetUser("usr-from-other-tenant");
    expect(res.status).toBe(404);
  });

  it("should return 200 with user detail for admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetUserDetail.mockResolvedValue({
      id: "usr-1",
      email: "alice@example.com",
      first_name: "Alice",
      last_name: "Smith",
      role: "user",
      credits_total: 3,
      credits_used: 1,
      credits_remaining: 2,
    });

    const res = await callGetUser("usr-1");
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.user.email).toBe("alice@example.com");
    expect(data.result.user.credits_remaining).toBe(2);
  });
});

// --- PUT /api/v1/admin/users/[id]/role ---

describe("PUT /api/v1/admin/users/[id]/role", () => {
  async function callUpdateRole(
    userId: string,
    body: Record<string, unknown>,
  ): Promise<Response> {
    const { PUT } = await import("@/app/api/v1/admin/users/[id]/role/route");
    const req = new NextRequest(
      `https://ebatt.ai/api/v1/admin/users/${userId}/role`,
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );
    return PUT(req, { params: Promise.resolve({ id: userId }) });
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(401);
  });

  it("should return 403 for admin (not super_admin)", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(403);
  });

  it("should return 400 for self-demotion attempt", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    const res = await callUpdateRole("user-1", { role: "user" });
    expect(res.status).toBe(400);

    const data = await res.json();
    expect(data.error.message).toContain("own role");
  });

  it("should return 400 for invalid role", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    const res = await callUpdateRole("usr-2", { role: "moderator" });
    expect(res.status).toBe(400);
  });

  it("should return 404 when target user not found", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    mockGetUserDetail.mockResolvedValue(null);

    const res = await callUpdateRole("non-existent", { role: "admin" });
    expect(res.status).toBe(404);
  });

  it("should return 400 when demoting last super_admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    mockGetUserDetail.mockResolvedValue({
      id: "usr-2",
      email: "other@example.com",
      role: "super_admin",
    });
    mockCountSuperAdmins.mockResolvedValue(1);

    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(400);

    const data = await res.json();
    expect(data.error.message).toContain("last super_admin");
  });

  it("should return 200 on successful role update", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    mockGetUserDetail.mockResolvedValue({
      id: "usr-2",
      email: "other@example.com",
      role: "user",
    });
    mockUpdateUserRole.mockResolvedValue({ changes: 1 });

    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.user.id).toBe("usr-2");
    expect(data.result.user.role).toBe("admin");
  });

  it("should assign 'expert' role for super_admin (EBATT-288)", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    mockGetUserDetail.mockResolvedValue({
      id: "usr-2",
      email: "other@example.com",
      role: "user",
    });
    mockUpdateUserRole.mockResolvedValue({ changes: 1 });

    const res = await callUpdateRole("usr-2", { role: "expert" });
    expect(res.status).toBe(200);

    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.user.role).toBe("expert");
    // updateUserRole signature is (db, userId, role, tenantId) — queries.ts:118
    expect(mockUpdateUserRole).toHaveBeenCalledWith(
      expect.anything(),
      "usr-2",
      "expert",
      "ebatt",
    );
  });

  it("should return 403 for admin assigning 'expert' (EBATT-288)", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const res = await callUpdateRole("usr-2", { role: "expert" });
    expect(res.status).toBe(403);
    expect(mockUpdateUserRole).not.toHaveBeenCalled();
  });

  it("should allow demoting super_admin when others exist", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    mockGetUserDetail.mockResolvedValue({
      id: "usr-2",
      email: "other@example.com",
      role: "super_admin",
    });
    mockCountSuperAdmins.mockResolvedValue(3);
    mockUpdateUserRole.mockResolvedValue({ changes: 1 });

    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(200);
  });

  it("should return 400 for invalid JSON body", async () => {
    mockAuth.mockResolvedValue(authSuccess("super_admin", "user-1"));
    const { PUT } = await import("@/app/api/v1/admin/users/[id]/role/route");
    const req = new NextRequest(
      "https://ebatt.ai/api/v1/admin/users/usr-2/role",
      {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: "not json",
      },
    );
    const res = await PUT(req, { params: Promise.resolve({ id: "usr-2" }) });
    expect(res.status).toBe(400);
  });

  it("should return 403 for a super_admin outside the operator organisation", async () => {
    const base = authSuccess("super_admin", "user-1");
    mockAuth.mockResolvedValue({
      ...base,
      context: {
        ...base.context,
        actor: { ...OPERATOR_ACTOR, isOperatorStaff: false },
      },
    });
    const res = await callUpdateRole("usr-2", { role: "admin" });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authorization_error");
    expect(body.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockGetUserDetail).not.toHaveBeenCalled();
    expect(mockUpdateUserRole).not.toHaveBeenCalled();
  });
});
