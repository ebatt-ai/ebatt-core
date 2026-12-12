/**
 * Tests for API key authentication in auth-middleware (EBATT-030).
 * Tests the authenticateApiKey path: valid key, revoked key, invalid key, rate limit.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock modules before importing
const mockGetApiKeyByHash = vi.fn();
const mockUpdateLastUsed = vi.fn().mockResolvedValue(undefined);
const mockMapRateLimitTier = vi.fn().mockReturnValue("free" as const);
const mockHashKey = vi.fn().mockResolvedValue("mocked-hash-value");
const mockCheckApiKeyRateLimit = vi.fn().mockReturnValue(true);
const mockLoadActorContext = vi.fn();

vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mockLoadActorContext(...args),
}));

vi.mock("@/lib/api-keys/generate", () => ({
  hashKey: (...args: unknown[]) => mockHashKey(...args),
}));

vi.mock("@/lib/api-keys/queries", () => ({
  getApiKeyByHash: (...args: unknown[]) => mockGetApiKeyByHash(...args),
  updateLastUsed: (...args: unknown[]) => mockUpdateLastUsed(...args),
  mapRateLimitTier: (...args: unknown[]) => mockMapRateLimitTier(...args),
}));

vi.mock("@/lib/api-keys/rate-limiter", () => ({
  checkApiKeyRateLimit: (...args: unknown[]) => mockCheckApiKeyRateLimit(...args),
}));

vi.mock("@/lib/auth/session", () => ({
  getCurrentUser: vi.fn().mockResolvedValue(null),
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: vi.fn().mockResolvedValue({
    id: "ebatt",
    name: "eBatt.ai",
    domain: "ebatt.ai",
    displayName: "eBatt.ai",
    fromEmail: "eBatt.ai <reports@ebatt.ai>",
    replyToEmail: "support@ebatt.ai",
    corsOrigin: "https://ebatt.ai",
    cookieDomain: "ebatt.ai",
    stripeProductPrefix: "eBatt.ai",
    sourceSite: "ebatt.ai",
  }),
}));

import { authenticateRequest } from "@/lib/api/auth-middleware";

const NEUTRAL_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

const MOCK_KEY_RECORD = {
  id: "ak_test123456ab",
  key_hash: "mocked-hash-value",
  key_prefix: "ek_live_AbCdEfGh",
  tenant_id: "ebatt",
  user_id: "user-123",
  name: "Test Key",
  permissions: "calculate,batteries:read",
  rate_limit_tier: "standard",
  created_at: "2026-02-25 12:00:00",
  last_used_at: null,
  revoked_at: null,
  user_email: "test@example.com",
  user_role: "user",
};

describe("API Key Authentication", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockHashKey.mockResolvedValue("mocked-hash-value");
    mockCheckApiKeyRateLimit.mockReturnValue(true);
    mockMapRateLimitTier.mockReturnValue("free");
    mockLoadActorContext.mockResolvedValue(NEUTRAL_ACTOR);
  });

  it("should authenticate a valid API key", async () => {
    mockGetApiKeyByHash.mockResolvedValue(MOCK_KEY_RECORD);

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_validkey123" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.authMethod).toBe("api_key");
      expect(result.context.userId).toBe("user-123");
      expect(result.context.email).toBe("test@example.com");
      expect(result.context.apiKeyId).toBe("ak_test123456ab");
      expect(result.context.tenantId).toBe("ebatt");
      expect(result.context.role).toBe("user");
      expect(result.context.rateLimitTier).toBe("free");
      expect(result.context.actor).toEqual(NEUTRAL_ACTOR);
      expect(mockLoadActorContext).toHaveBeenCalledWith(expect.anything(), "user-123", "ebatt");
    }
  });

  it("should return 401 for invalid (unknown) API key", async () => {
    mockGetApiKeyByHash.mockResolvedValue(null);

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_invalidkey" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("Invalid API key");
    }
  });

  it("should return 401 for revoked API key", async () => {
    mockGetApiKeyByHash.mockResolvedValue({
      ...MOCK_KEY_RECORD,
      revoked_at: "2026-02-25 13:00:00",
    });

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_revokedkey" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("revoked");
    }
  });

  it("should return 429 when rate limit exceeded", async () => {
    mockGetApiKeyByHash.mockResolvedValue(MOCK_KEY_RECORD);
    mockCheckApiKeyRateLimit.mockReturnValue(false);

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_ratelimited" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(429);
      expect(result.error).toContain("rate limit");
    }
  });

  it("should call updateLastUsed fire-and-forget on success", async () => {
    mockGetApiKeyByHash.mockResolvedValue(MOCK_KEY_RECORD);

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_fireforget" }),
    } as any;
    await authenticateRequest(request, { DB: {} as any });

    expect(mockUpdateLastUsed).toHaveBeenCalledWith(
      expect.anything(),
      "ak_test123456ab",
    );
  });

  it("should hash the raw key before D1 lookup", async () => {
    mockGetApiKeyByHash.mockResolvedValue(null);

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_hashtest" }),
    } as any;
    await authenticateRequest(request, { DB: {} as any });

    expect(mockHashKey).toHaveBeenCalledWith("ek_live_hashtest");
    expect(mockGetApiKeyByHash).toHaveBeenCalledWith(
      expect.anything(),
      "mocked-hash-value",
    );
  });

  it("should skip CORS check for API key auth (no Origin header needed)", async () => {
    mockGetApiKeyByHash.mockResolvedValue(MOCK_KEY_RECORD);

    // Request from a foreign origin — would fail CORS for session auth
    const request = {
      headers: new Headers({
        Authorization: "Bearer ek_live_cors_test",
        Origin: "https://some-third-party.com",
      }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    // Should succeed because API key auth skips CORS
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.authMethod).toBe("api_key");
    }
  });

  it("should fall through to session auth when no Bearer ek_live_ header", async () => {
    const request = {
      headers: new Headers({}),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    // getCurrentUser mock returns null → 401
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
    }
    // Should NOT have called API key functions
    expect(mockHashKey).not.toHaveBeenCalled();
    expect(mockGetApiKeyByHash).not.toHaveBeenCalled();
  });

  it("should not silence updateLastUsed errors (catch ignores)", async () => {
    mockGetApiKeyByHash.mockResolvedValue(MOCK_KEY_RECORD);
    mockUpdateLastUsed.mockRejectedValue(new Error("D1 timeout"));

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_err_update" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    // Auth should still succeed even if updateLastUsed fails
    expect(result.success).toBe(true);
  });

  it("should use role from the user record joined with api_key", async () => {
    mockGetApiKeyByHash.mockResolvedValue({
      ...MOCK_KEY_RECORD,
      user_role: "admin",
    });

    const request = {
      headers: new Headers({ Authorization: "Bearer ek_live_adminkey" }),
    } as any;
    const result = await authenticateRequest(request, { DB: {} as any });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.role).toBe("admin");
    }
  });
});
