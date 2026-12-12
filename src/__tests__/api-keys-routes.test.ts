/**
 * Tests for API key management routes (EBATT-030).
 * POST /api/v1/api-keys — create key
 * GET  /api/v1/api-keys — list keys
 * DELETE /api/v1/api-keys/[id] — revoke key
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";

// Mock auth middleware
const mockAuth = vi.fn();
vi.mock("@/lib/api/auth-middleware", () => ({
  authenticateRequest: (...args: unknown[]) => mockAuth(...args),
}));

// Mock api-keys generate
const mockGenerateApiKey = vi.fn().mockResolvedValue({
  rawKey: "ek_live_testrawkey123456",
  keyHash: "testhash123",
  keyPrefix: "ek_live_testrawk",
});
const mockGenerateApiKeyId = vi.fn().mockReturnValue("ak_testid123456");
vi.mock("@/lib/api-keys/generate", () => ({
  generateApiKey: (...args: unknown[]) => mockGenerateApiKey(...args),
  generateApiKeyId: (...args: unknown[]) => mockGenerateApiKeyId(...args),
}));

// Mock api-keys queries
const mockCreateApiKey = vi.fn();
const mockListApiKeysByUser = vi.fn();
const mockRevokeApiKey = vi.fn();
vi.mock("@/lib/api-keys/queries", () => ({
  createApiKey: (...args: unknown[]) => mockCreateApiKey(...args),
  listApiKeysByUser: (...args: unknown[]) => mockListApiKeysByUser(...args),
  revokeApiKey: (...args: unknown[]) => mockRevokeApiKey(...args),
}));

// Mock tenant resolver
vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    domain: "ebatt.ai",
    corsOrigin: "https://ebatt.ai",
  }),
}));

// Mock session
vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

const mockDb = { prepare: vi.fn() };

function authSuccess(userId = "user-1") {
  return {
    success: true,
    context: {
      authMethod: "session",
      userId,
      email: "test@example.com",
      tenantId: "ebatt",
      role: "user",
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authSuccessApiKey(userId = "user-1") {
  return {
    success: true,
    context: {
      authMethod: "api_key",
      userId,
      email: "test@example.com",
      tenantId: "ebatt",
      role: "user",
      apiKeyId: "ak_existing",
      rateLimitTier: "free",
    },
    tenant: { id: "ebatt", domain: "ebatt.ai", corsOrigin: "https://ebatt.ai" },
  };
}

function authFailure(status: 401 | 403 | 429 = 401) {
  return {
    success: false,
    error: "Authentication required",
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

// --- POST /api/v1/api-keys ---

describe("POST /api/v1/api-keys", () => {
  async function callCreate(body: unknown): Promise<Response> {
    const { POST } = await import("@/app/api/v1/api-keys/route");
    const req = new NextRequest("https://ebatt.ai/api/v1/api-keys", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return POST(req);
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callCreate({ name: "Test" });
    expect(res.status).toBe(401);
  });

  it("should return 403 when called with API key auth (not session)", async () => {
    mockAuth.mockResolvedValue(authSuccessApiKey());
    const res = await callCreate({ name: "Test" });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.message).toContain("session authentication");
  });

  it("should return 400 for invalid body (empty name)", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    const res = await callCreate({ name: "" });
    expect(res.status).toBe(400);
  });

  it("should create key and return raw key on success", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreateApiKey.mockResolvedValue({
      id: "ak_testid123456",
      name: "My Key",
      permissions: "calculate,batteries:read",
      created_at: "2026-02-25 12:00:00",
    });

    const res = await callCreate({
      name: "My Key",
      permissions: ["calculate", "batteries:read"],
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.key).toBe("ek_live_testrawkey123456");
    expect(body.result.id).toBe("ak_testid123456");
    expect(body.result.name).toBe("My Key");
    expect(body.result.permissions).toEqual(["calculate", "batteries:read"]);
  });

  it("should default permissions to [calculate] when omitted", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockCreateApiKey.mockResolvedValue({
      id: "ak_testid123456",
      name: "Default",
      permissions: "calculate",
      created_at: "2026-02-25 12:00:00",
    });

    const res = await callCreate({ name: "Default" });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.result.permissions).toEqual(["calculate"]);
  });
});

// --- GET /api/v1/api-keys ---

describe("GET /api/v1/api-keys", () => {
  async function callList(searchParams = ""): Promise<Response> {
    const { GET } = await import("@/app/api/v1/api-keys/route");
    const url = `https://ebatt.ai/api/v1/api-keys${searchParams ? `?${searchParams}` : ""}`;
    const req = new NextRequest(url, { method: "GET" });
    return GET(req);
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callList();
    expect(res.status).toBe(401);
  });

  it("should return paginated key list", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockListApiKeysByUser.mockResolvedValue({
      keys: [
        {
          id: "ak_1",
          key_prefix: "ek_live_AbCdEfGh",
          name: "Key 1",
          permissions: "calculate",
          rate_limit_tier: "standard",
          created_at: "2026-02-25",
          last_used_at: null,
          revoked_at: null,
        },
      ],
      total: 1,
    });

    const res = await callList();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.keys).toHaveLength(1);
    expect(body.result.keys[0].is_active).toBe(true);
    expect(body.result.keys[0].key_prefix).toBe("ek_live_AbCdEfGh");
    expect(body.result.total).toBe(1);
  });

  it("should show revoked keys as inactive", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockListApiKeysByUser.mockResolvedValue({
      keys: [
        {
          id: "ak_revoked",
          key_prefix: "ek_live_RvKd",
          name: "Revoked Key",
          permissions: "calculate",
          rate_limit_tier: "standard",
          created_at: "2026-02-20",
          last_used_at: "2026-02-22",
          revoked_at: "2026-02-23",
        },
      ],
      total: 1,
    });

    const res = await callList();
    const body = await res.json();
    expect(body.result.keys[0].is_active).toBe(false);
  });

  it("should allow API key auth for listing (read own keys)", async () => {
    mockAuth.mockResolvedValue(authSuccessApiKey());
    mockListApiKeysByUser.mockResolvedValue({ keys: [], total: 0 });

    const res = await callList();
    expect(res.status).toBe(200);
  });
});

// --- DELETE /api/v1/api-keys/[id] ---

describe("DELETE /api/v1/api-keys/[id]", () => {
  async function callRevoke(keyId: string): Promise<Response> {
    const { DELETE } = await import("@/app/api/v1/api-keys/[id]/route");
    const req = new NextRequest(
      `https://ebatt.ai/api/v1/api-keys/${keyId}`,
      { method: "DELETE" },
    );
    return DELETE(req, { params: Promise.resolve({ id: keyId }) });
  }

  it("should return 401 for unauthenticated request", async () => {
    mockAuth.mockResolvedValue(authFailure(401));
    const res = await callRevoke("ak_test123");
    expect(res.status).toBe(401);
  });

  it("should return 403 when called with API key auth", async () => {
    mockAuth.mockResolvedValue(authSuccessApiKey());
    const res = await callRevoke("ak_test123");
    expect(res.status).toBe(403);
  });

  it("should return 404 when key not found or not owned", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockRevokeApiKey.mockResolvedValue(false);
    const res = await callRevoke("ak_nonexistent");
    expect(res.status).toBe(404);
  });

  it("should revoke key and return success", async () => {
    mockAuth.mockResolvedValue(authSuccess());
    mockRevokeApiKey.mockResolvedValue(true);
    const res = await callRevoke("ak_test123456ab");
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.result.id).toBe("ak_test123456ab");
    expect(body.result.revoked).toBe(true);
  });
});
