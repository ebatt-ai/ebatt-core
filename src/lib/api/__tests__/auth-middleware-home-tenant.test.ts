/**
 * EBATT-647 Sprint 1 — the caller's home tenant on the auth context (MT-P0-S2).
 *
 * `AuthContext.homeTenantId` carries `users.tenant_id`, which differs from the
 * request tenant when operator staff hold a session (or key) on another site.
 * `requirePlatformRole` reads it and nothing else does yet.
 *
 * The external boundaries are mocked (Host resolution, D1 key lookup, rate
 * limiter, session lookup); the real `NextRequest` and auth-middleware run.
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

import { authenticateRequest } from "@/lib/api/auth-middleware";

const KERERU: TenantConfig = {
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
};

function keyRecord(overrides: Record<string, unknown> = {}) {
  return {
    id: "ak_test123456ab",
    key_hash: "fixed-hash",
    key_prefix: "ek_live_AbCdEfGh",
    tenant_id: "kereru",
    user_id: "user-1",
    name: "Home tenant test key",
    permissions: "admin:read",
    rate_limit_tier: "standard",
    created_at: "2026-11-06 12:00:00",
    last_used_at: null,
    revoked_at: null,
    user_email: "k@example.test",
    user_role: "admin" as UserRole,
    user_tenant_id: "kereru",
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

function kereruRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("https://kereru.example/api/v1/admin/quotes", {
    headers,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mockResolveTenant.mockResolvedValue(KERERU);
  mockHashKey.mockResolvedValue("fixed-hash");
  mockMapRateLimitTier.mockReturnValue("free" as const);
  mockCheckApiKeyRateLimit.mockReturnValue(true);
  mockUpdateLastUsed.mockResolvedValue(undefined);
  mockGetCurrentUser.mockResolvedValue(null);
  mockLoadActorContext.mockResolvedValue(NEUTRAL_ACTOR);
});

describe("EBATT-647 home tenant on the auth context", () => {
  it("carries the home tenant and the site tenant separately for an operator session on another site", async () => {
    mockGetCurrentUser.mockResolvedValue({
      user: { id: "user-1", email: "admin@example.test", role: "admin" },
      session: { id: "sess-1" },
      tenantId: "kereru",
      homeTenantId: "ebatt",
    });

    const result = await authenticateRequest(kereruRequest(), ENV);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.tenantId).toBe("kereru");
      expect(result.context.homeTenantId).toBe("ebatt");
      expect(result.context.actor).toEqual(NEUTRAL_ACTOR);
      expect(result.context.sessionId).toBe("sess-1");
      expect(mockLoadActorContext).toHaveBeenCalledWith(ENV.DB, "user-1", "kereru", "sess-1");
    }
  });

  it("carries the key owner's home tenant for an API key", async () => {
    mockGetApiKeyByHash.mockResolvedValue(
      keyRecord({ tenant_id: "kereru", user_tenant_id: "kereru" }),
    );

    const result = await authenticateRequest(
      kereruRequest({ Authorization: "Bearer ek_live_testkey" }),
      ENV,
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.tenantId).toBe("kereru");
      expect(result.context.homeTenantId).toBe("kereru");
      expect(result.context.sessionId).toBeUndefined();
    }
  });

  it("leaves homeTenantId undefined when the key row has no home tenant (fails closed)", async () => {
    const row = keyRecord({ tenant_id: "kereru", user_tenant_id: undefined });
    mockGetApiKeyByHash.mockResolvedValue(row);

    const result = await authenticateRequest(
      kereruRequest({ Authorization: "Bearer ek_live_testkey" }),
      ENV,
    );

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.context.homeTenantId).toBeUndefined();
    }
  });
});
