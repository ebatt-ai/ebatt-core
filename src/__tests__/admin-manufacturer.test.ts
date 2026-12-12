/**
 * Tests for admin manufacturer management (EBATT-040 Sprint 11).
 * Covers: query layer functions + API route auth enforcement + validation.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock manufacturer queries
const mockListProfiles = vi.fn();
const mockCreateWithUser = vi.fn();
const mockUpdateStatus = vi.fn();
const mockUpdateVendorType = vi.fn();
const mockGetWithoutProfiles = vi.fn();
const mockListAllQuotes = vi.fn();
vi.mock("@/lib/admin/manufacturer-queries", () => ({
  listManufacturerProfiles: (...args: unknown[]) => mockListProfiles(...args),
  createManufacturerWithUser: (...args: unknown[]) => mockCreateWithUser(...args),
  updateProfileStatus: (...args: unknown[]) => mockUpdateStatus(...args),
  updateManufacturerVendorType: (...args: unknown[]) => mockUpdateVendorType(...args),
  getManufacturersWithoutProfiles: (...args: unknown[]) => mockGetWithoutProfiles(...args),
  listAllQuotes: (...args: unknown[]) => mockListAllQuotes(...args),
}));

// Mock tenant + session
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai",
  }),
}));
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(
  role: string,
  userId = "user-1",
  isOperatorStaff = true,
) {
  return {
    success: true,
    context: {
      authMethod: "session", userId, email: "admin@test.com",
      tenantId: "ebatt", role, rateLimitTier: "free",
      actor: {
        org: null, membershipRole: null, projectAccess: null,
        canSeeCost: false, capabilities: [], isOperatorStaff,
      },
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 = 401) {
  return { success: false, error: "Not authenticated", status };
}

function setEnv(): void {
  (globalThis as any)[Symbol.for("__cloudflare-context__")] = { env: { DB: mockDb } };
}

beforeEach(() => {
  vi.clearAllMocks();
  setEnv();
});

// --- GET /api/v1/admin/manufacturers ---

describe("GET /api/v1/admin/manufacturers", () => {
  it("returns 401 without auth", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const { GET } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers");
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns 403 for non-admin users", async () => {
    mockAuth.mockResolvedValue(authSuccess("user"));
    const { GET } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers");
    const res = await GET(req);
    expect(res.status).toBe(403);
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", "user-1", false));
    const { GET } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers");
    const res = await GET(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockListProfiles).not.toHaveBeenCalled();
  });

  it("returns paginated manufacturer list for admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListProfiles.mockResolvedValue({
      manufacturers: [{ id: 1, manufacturerName: "EverExceed", profileStatus: "active" }],
      pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    const { GET } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers?page=1");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.manufacturers).toHaveLength(1);
    expect(data.result.pagination.total).toBe(1);
  });

  it("returns dropdown manufacturers when ?dropdown=true", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockGetWithoutProfiles.mockResolvedValue([{ id: 1, name: "EverExceed", country: "China" }]);
    const { GET } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers?dropdown=true");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.manufacturers).toHaveLength(1);
    expect(data.result.manufacturers[0].name).toBe("EverExceed");
  });
});

// --- POST /api/v1/admin/manufacturers ---

describe("POST /api/v1/admin/manufacturers", () => {
  it("returns 201 on successful creation", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockCreateWithUser.mockResolvedValue({ profileId: 1, userId: "uuid-123" });
    const { POST } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        manufacturerId: 1,
        email: "sales@everexceed.com",
        firstName: "John",
        lastName: "Doe",
        regionsServed: ["asia_pacific"],
        chemistriesOffered: ["VRLA", "LiFePO4"],
      }),
    });
    const res = await POST(req);
    expect(res.status).toBe(201);
    const data = await res.json();
    expect(data.result.profileId).toBe(1);
    expect(data.result.userId).toBe("uuid-123");
  });

  it("returns 400 for invalid body (missing email)", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const { POST } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manufacturerId: 1 }),
    });
    const res = await POST(req);
    expect(res.status).toBe(400);
  });

  it("returns 409 for duplicate manufacturer profile", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockCreateWithUser.mockRejectedValue(new Error("Manufacturer 1 already has a profile (id: 5)"));
    const { POST } = await import("@/app/api/v1/admin/manufacturers/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ manufacturerId: 1, email: "test@test.com" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(409);
    const data = await res.json();
    expect(data.error.message).toContain("already has a profile");
  });
});

// --- PATCH /api/v1/admin/manufacturers/[id] ---

describe("PATCH /api/v1/admin/manufacturers/[id]", () => {
  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", "user-1", false));
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileStatus: "active" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockUpdateStatus).not.toHaveBeenCalled();
    expect(mockUpdateVendorType).not.toHaveBeenCalled();
  });

  it("returns 404 when profile not found", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockUpdateStatus.mockResolvedValue({ changes: 0 });
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/999", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileStatus: "active" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "999" }) });
    expect(res.status).toBe(404);
  });

  it("updates status successfully", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockUpdateStatus.mockResolvedValue({ changes: 1 });
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileStatus: "active" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.profileStatus).toBe("active");
  });

  it("returns 400 for invalid profile ID", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/abc", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileStatus: "active" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "abc" }) });
    expect(res.status).toBe(400);
  });

  it("updates vendorType successfully", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockUpdateVendorType.mockResolvedValue({ changes: 1 });
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorType: "dc_system" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.vendorType).toBe("dc_system");
    expect(mockUpdateVendorType).toHaveBeenCalledWith(mockDb, 1, "dc_system");
    // status-only path must not run when only vendorType is supplied
    expect(mockUpdateStatus).not.toHaveBeenCalled();
  });

  it("returns 400 for an empty update body (refine: at least one field)", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({}),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(400);
    expect(mockUpdateStatus).not.toHaveBeenCalled();
    expect(mockUpdateVendorType).not.toHaveBeenCalled();
  });

  it("applies status and vendorType together in one request", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockUpdateStatus.mockResolvedValue({ changes: 1 });
    mockUpdateVendorType.mockResolvedValue({ changes: 1 });
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/1", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ profileStatus: "active", vendorType: "both" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "1" }) });
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.result.profileStatus).toBe("active");
    expect(data.result.vendorType).toBe("both");
  });

  it("returns 404 for a vendorType-only update on a missing profile", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockUpdateVendorType.mockResolvedValue({ changes: 0 });
    const { PATCH } = await import("@/app/api/v1/admin/manufacturers/[id]/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/manufacturers/999", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ vendorType: "battery" }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ id: "999" }) });
    expect(res.status).toBe(404);
  });
});

// --- GET /api/v1/admin/quotes ---

describe("GET /api/v1/admin/quotes", () => {
  it("returns 401 without auth", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const { GET } = await import("@/app/api/v1/admin/quotes/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/quotes");
    const res = await GET(req);
    expect(res.status).toBe(401);
  });

  it("returns paginated quotes for admin", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListAllQuotes.mockResolvedValue({
      quotes: [{ id: "q1", title: "Test Quote", userEmail: "user@test.com", status: "draft" }],
      pagination: { page: 1, pageSize: 50, total: 1, totalPages: 1 },
    });
    const { GET } = await import("@/app/api/v1/admin/quotes/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/quotes");
    const res = await GET(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.success).toBe(true);
    expect(data.result.quotes).toHaveLength(1);
  });

  it("passes status filter to query", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin"));
    mockListAllQuotes.mockResolvedValue({
      quotes: [],
      pagination: { page: 1, pageSize: 50, total: 0, totalPages: 0 },
    });
    const { GET } = await import("@/app/api/v1/admin/quotes/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/quotes?status=submitted");
    const res = await GET(req);
    expect(res.status).toBe(200);
    expect(mockListAllQuotes).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ status: "submitted" }),
    );
  });

  it("should refuse a kereru-home admin with the operator-only message", async () => {
    mockAuth.mockResolvedValue(authSuccess("admin", "user-1", false));
    const { GET } = await import("@/app/api/v1/admin/quotes/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/admin/quotes");
    const res = await GET(req);
    expect(res.status).toBe(403);
    const data = await res.json();
    expect(data.error.type).toBe("authorization_error");
    expect(data.error.message).toBe(OPERATOR_ONLY_ERROR);
    expect(mockListAllQuotes).not.toHaveBeenCalled();
  });
});

// --- Query layer unit tests ---

describe("Zod schema validation", () => {
  it("adminCreateManufacturerSchema validates correct input", async () => {
    const { adminCreateManufacturerSchema } = await import("@/lib/quotes/schemas");
    const result = adminCreateManufacturerSchema.safeParse({
      manufacturerId: 1,
      email: "test@example.com",
      firstName: "John",
      regionsServed: ["europe", "asia_pacific"],
      chemistriesOffered: ["VRLA"],
    });
    expect(result.success).toBe(true);
  });

  it("adminCreateManufacturerSchema rejects invalid email", async () => {
    const { adminCreateManufacturerSchema } = await import("@/lib/quotes/schemas");
    const result = adminCreateManufacturerSchema.safeParse({
      manufacturerId: 1,
      email: "not-an-email",
    });
    expect(result.success).toBe(false);
  });

  it("updateProfileStatusSchema accepts valid statuses", async () => {
    const { updateProfileStatusSchema } = await import("@/lib/quotes/schemas");
    for (const status of ["pending", "active", "suspended"]) {
      const result = updateProfileStatusSchema.safeParse({ profileStatus: status });
      expect(result.success).toBe(true);
    }
  });

  it("updateProfileStatusSchema rejects invalid status", async () => {
    const { updateProfileStatusSchema } = await import("@/lib/quotes/schemas");
    const result = updateProfileStatusSchema.safeParse({ profileStatus: "deleted" });
    expect(result.success).toBe(false);
  });
});
