/**
 * EBATT-636 Sprint 1 — one tenant per request (MT-P0-S1 / R7).
 *
 * An API key must act only as its own tenant. `authenticateApiKey` returns 403
 * when `api_keys.tenant_id` differs from the Host-resolved tenant, before rate
 * limiting or `last_used_at` accounting, and `requestTenant` is the single
 * accessor every later consumer uses.
 *
 * The external boundaries are mocked (Host resolution, D1 key lookup, rate
 * limiter, session lookup); the real `NextRequest`, the real auth-middleware
 * and the real `requestTenant` run.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import type { TenantConfig } from "@/lib/api/tenant";
import type { UserRole } from "@/lib/auth/types";

const mockResolveTenant = vi.fn();
const mockHashKey = vi.fn();
const mockGetApiKeyByHash = vi.fn();
const mockUpdateLastUsed = vi.fn();
const mockMapRateLimitTier = vi.fn();
const mockCheckApiKeyRateLimit = vi.fn();
const mockGetCurrentUser = vi.fn();
const mockLoadActorContext = vi.fn();

vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mockLoadActorContext(...args),
}));

vi.mock("@/lib/api/tenant", () => ({
  resolveTenant: (...args: unknown[]) => mockResolveTenant(...args),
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
  getCurrentUser: (...args: unknown[]) => mockGetCurrentUser(...args),
}));

import {
  authenticateRequest,
  authenticateRequestAllowAnon,
  isApiKeyRequest,
  requestTenant,
} from "@/lib/api/auth-middleware";

const HOST_TENANTS: Record<string, TenantConfig> = {
  ebatt: {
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
    catalogScope: "tenant_plus_global",
  },
  kereru: {
    id: "kereru",
    name: "Kereru Power",
    domain: "kereru.example",
    displayName: "Kereru Power",
    fromEmail: "Kereru Power <reports@ebatt.ai>",
    replyToEmail: "sales@kereru.example",
    corsOrigin: "https://kereru.example",
    cookieDomain: "kereru.example",
    stripeProductPrefix: "Kereru Power",
    sourceSite: "kereru.example",
    catalogScope: "tenant_plus_global",
  },
};

function keyRecord(tenant: string, overrides: Record<string, unknown> = {}) {
  return {
    id: "ak_test123456ab",
    key_hash: "fixed-hash",
    key_prefix: "ek_live_AbCdEfGh",
    tenant_id: tenant,
    user_id: "user-1",
    name: "Tenant test key",
    permissions: "batteries:read",
    rate_limit_tier: "standard",
    created_at: "2026-11-06 12:00:00",
    last_used_at: null,
    revoked_at: null,
    user_email: "k@example.test",
    user_role: "user" as UserRole,
    ...overrides,
  };
}

const ENV = { DB: {} as any };

const NEUTRAL_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};

function apiKeyRequest(rawKey = "ek_live_testkey"): NextRequest {
  return new NextRequest("https://ebatt.ai/api/v1/batteries", {
    headers: { Authorization: `Bearer ${rawKey}` },
  });
}

/** Sets up a request whose Host resolves to `hostTenant` and whose key row is `key`. */
function arrange(hostTenant: "ebatt" | "kereru", key: ReturnType<typeof keyRecord> | null): void {
  mockResolveTenant.mockResolvedValue(HOST_TENANTS[hostTenant]);
  mockGetApiKeyByHash.mockResolvedValue(key);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockHashKey.mockResolvedValue("fixed-hash");
  mockMapRateLimitTier.mockReturnValue("free" as const);
  mockCheckApiKeyRateLimit.mockReturnValue(true);
  mockUpdateLastUsed.mockResolvedValue(undefined);
  mockGetCurrentUser.mockResolvedValue(null);
  mockLoadActorContext.mockResolvedValue(NEUTRAL_ACTOR);
});

describe("EBATT-636 key tenant × Host tenant matrix", () => {
  it("refuses a Kereru Power key on the eBatt site with 403", async () => {
    arrange("ebatt", keyRecord("kereru"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(403);
      expect(result.error).toBe("This API key is not valid on this site.");
    }
  });

  it("refuses an eBatt key on the Kereru Power site with 403", async () => {
    arrange("kereru", keyRecord("ebatt"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(403);
      expect(result.error).toBe("This API key is not valid on this site.");
    }
  });

  it("admits a Kereru Power key on the Kereru Power site with one tenant", async () => {
    arrange("kereru", keyRecord("kereru"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.tenantId).toBe("kereru");
      expect(result.tenant.id).toBe("kereru");
      expect(requestTenant(result).id).toBe("kereru");
      expect(result.context.actor).toEqual(NEUTRAL_ACTOR);
      expect(mockLoadActorContext).toHaveBeenCalledWith(ENV.DB, "user-1", "kereru");
    }
  });

  it("admits an eBatt key on the eBatt site with one tenant", async () => {
    arrange("ebatt", keyRecord("ebatt"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.tenantId).toBe("ebatt");
      expect(result.tenant.id).toBe("ebatt");
    }
  });
});

describe("EBATT-636 refusal side effects and unchanged failure paths", () => {
  it("does not rate-limit or touch last_used_at for a refused key", async () => {
    arrange("ebatt", keyRecord("kereru"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(403);
    expect(mockCheckApiKeyRateLimit).not.toHaveBeenCalled();
    expect(mockUpdateLastUsed).not.toHaveBeenCalled();
    expect(mockLoadActorContext).not.toHaveBeenCalled();
  });

  it("resolves no actor when the key's tenant differs from the Host (403 first)", async () => {
    arrange("ebatt", keyRecord("kereru"));
    const result = await authenticateRequest(apiKeyRequest(), ENV);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(403);
    expect(mockLoadActorContext).not.toHaveBeenCalled();
  });

  it("propagates a rejecting actor read instead of returning a context without one", async () => {
    arrange("kereru", keyRecord("kereru"));
    mockLoadActorContext.mockRejectedValue(new Error("actor read failed"));

    await expect(authenticateRequest(apiKeyRequest(), ENV)).rejects.toThrow("actor read failed");
  });

  it("returns 401 for an unknown key hash", async () => {
    arrange("ebatt", null);
    const result = await authenticateRequest(apiKeyRequest("ek_live_unknown"), ENV);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("Invalid API key");
    }
  });

  it("returns 401 for a revoked key even when the tenants match", async () => {
    arrange("ebatt", keyRecord("ebatt", { revoked_at: "2026-11-06 12:30:00" }));
    const result = await authenticateRequest(apiKeyRequest(), ENV);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(401);
      expect(result.error).toContain("revoked");
    }
    expect(mockCheckApiKeyRateLimit).not.toHaveBeenCalled();
  });

  it("returns 429 for a rate-limited key on a matching tenant", async () => {
    arrange("ebatt", keyRecord("ebatt"));
    mockCheckApiKeyRateLimit.mockReturnValue(false);
    const result = await authenticateRequest(apiKeyRequest(), ENV);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(429);
      expect(result.error).toContain("rate limit");
    }
    expect(mockUpdateLastUsed).not.toHaveBeenCalled();
  });
});

describe("EBATT-636 requestTenant", () => {
  it("returns the tenant config when the ids match", () => {
    const tenant = requestTenant({
      context: { tenantId: "kereru" },
      tenant: HOST_TENANTS.kereru,
    });
    expect(tenant.id).toBe("kereru");
  });

  it("throws an error naming both ids when they differ", () => {
    expect(() =>
      requestTenant({
        context: { tenantId: "kereru" },
        tenant: HOST_TENANTS.ebatt,
      }),
    ).toThrow(/kereru/);
    expect(() =>
      requestTenant({
        context: { tenantId: "kereru" },
        tenant: HOST_TENANTS.ebatt,
      }),
    ).toThrow(/ebatt/);
  });
});

describe("EBATT-636 isApiKeyRequest", () => {
  const withAuth = (value?: string): Request =>
    new Request("https://ebatt.ai/api/v1/components", {
      headers: value === undefined ? {} : { Authorization: value },
    });

  it("is true only for the exact `Bearer ek_live_` prefix the auth layer slices", () => {
    expect(isApiKeyRequest(withAuth("Bearer ek_live_abc"))).toBe(true);
    expect(isApiKeyRequest(withAuth())).toBe(false);
    expect(isApiKeyRequest(withAuth("Bearer abc"))).toBe(false);
    // Lower-case scheme is not treated as a key by `authenticateRequest` either.
    expect(isApiKeyRequest(withAuth("bearer ek_live_abc"))).toBe(false);
  });
});

describe("EBATT-636 authenticateRequestAllowAnon propagates the refusal", () => {
  it("returns 403 for a cross-site key and does not fall through to anonymous", async () => {
    arrange("ebatt", keyRecord("kereru"));
    const result = await authenticateRequestAllowAnon(apiKeyRequest(), ENV);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.status).toBe(403);
      expect(result.error).toBe("This API key is not valid on this site.");
    }
    expect("anonCookieToSet" in result).toBe(false);
  });
});

describe("EBATT-636 session authentication is unchanged", () => {
  it("authenticates a session found on the Host tenant", async () => {
    mockResolveTenant.mockResolvedValue(HOST_TENANTS.ebatt);
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "user-1", email: "s@example.test", role: "user" },
      session: { id: "sess-1" },
      tenantId: "ebatt",
    });
    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const result = await authenticateRequest(request, ENV);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.authMethod).toBe("session");
      expect(result.context.tenantId).toBe("ebatt");
      expect(result.context.sessionId).toBe("sess-1");
      expect(requestTenant(result).id).toBe("ebatt");
    }
  });

  it("still returns 401 when no session exists", async () => {
    mockResolveTenant.mockResolvedValue(HOST_TENANTS.ebatt);
    const request = new NextRequest("https://ebatt.ai/api/v1/batteries");
    const result = await authenticateRequest(request, ENV);

    expect(result.success).toBe(false);
    if (!result.success) expect(result.status).toBe(401);
  });
});
