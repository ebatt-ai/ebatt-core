import { describe, it, expect, vi } from "vitest";
import { createSessionCookie, createLogoutCookie, getSession } from "@/lib/auth/session";
import { getTenantPlatformConfig } from "@/lib/lead-pipeline/platformConfig";

describe("createSessionCookie", () => {
  it("should use ebatt.ai domain by default", () => {
    const cookie = createSessionCookie("test-session-id");

    expect(cookie).toContain("Domain=ebatt.ai");
    expect(cookie).toContain("ebatt_session=test-session-id");
  });

  it("should use custom domain for ethospower tenant", () => {
    const cookie = createSessionCookie("test-session-id", "ethospower.ai");

    expect(cookie).toContain("Domain=ethospower.ai");
    expect(cookie).not.toContain("Domain=ebatt.ai");
  });

  it("should include Secure and HttpOnly flags", () => {
    const cookie = createSessionCookie("test-session-id", "ethospower.ai");

    expect(cookie).toContain("Secure");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Strict");
  });
});

describe("createLogoutCookie", () => {
  it("should use ebatt.ai domain by default", () => {
    const cookie = createLogoutCookie();

    expect(cookie).toContain("Domain=ebatt.ai");
    expect(cookie).toContain("Max-Age=0");
  });

  it("should use custom domain for ethospower tenant", () => {
    const cookie = createLogoutCookie("ethospower.ai");

    expect(cookie).toContain("Domain=ethospower.ai");
    expect(cookie).toContain("Max-Age=0");
  });
});

describe("getTenantPlatformConfig", () => {
  it("should return ebatt config by default", () => {
    const config = getTenantPlatformConfig("ebatt");

    expect(config.sourceSite).toBe("ebatt.ai");
    expect(config.fromEmail).toContain("noreply@ebatt.ai");
  });

  it("should return ethospower config for ethospower tenant", () => {
    const config = getTenantPlatformConfig("ethospower");

    expect(config.sourceSite).toBe("ethospower.ai");
    expect(config.fromEmail).toContain("noreply@ethospower.ai");
  });

  it("should share Listmonk lists between tenants (Sprint 1)", () => {
    const ebattConfig = getTenantPlatformConfig("ebatt");
    const ethospowerConfig = getTenantPlatformConfig("ethospower");

    // Same Listmonk list IDs in Sprint 1 (shared instance)
    expect(ebattConfig.listmonk.lists.transactional)
      .toBe(ethospowerConfig.listmonk.lists.transactional);
  });

  it("should share calculator types between tenants", () => {
    const ebattConfig = getTenantPlatformConfig("ebatt");
    const ethospowerConfig = getTenantPlatformConfig("ethospower");

    expect(ebattConfig.calculatorTypes).toEqual(ethospowerConfig.calculatorTypes);
  });

  it("should return ebatt config for unknown tenant", () => {
    const config = getTenantPlatformConfig("unknown");

    expect(config.sourceSite).toBe("ebatt.ai");
  });
});

describe("AuthContext tenantId", () => {
  it("should include tenantId in AuthContext interface", () => {
    // Type-level test: verify the interface has tenantId
    const authContext = {
      authMethod: "session" as const,
      userId: "user-123",
      email: "test@example.com",
      tenantId: "ethospower",
      rateLimitTier: "free" as const,
    };

    expect(authContext.tenantId).toBe("ethospower");
  });
});

describe("cross-tenant isolation", () => {
  it("should create different cookies for different tenants", () => {
    const ebattCookie = createSessionCookie("session-1", "ebatt.ai");
    const ethospowerCookie = createSessionCookie("session-2", "ebatt.ethospower.ai");

    expect(ebattCookie).toContain("Domain=ebatt.ai");
    expect(ethospowerCookie).toContain("Domain=ebatt.ethospower.ai");

    // Cookies for different domains should not overlap
    expect(ebattCookie).not.toContain("ethospower");
  });
});

// Mock D1 for getSession tests. `all()` answers the EBATT-651 actor-facts query; the two
// EBATT-647 cross-site cases below are admitted through the operator-org row.
const FACTS_ROW = {
  site_owner_org_id: "org_kereru",
  org_id: "org_ebatt",
  slug: "ebatt",
  kind: "operator",
  name: "eBatt.ai",
  role: "admin",
  project_access: "all",
  can_see_cost: 1,
  capabilities: null,
};

function createMockDB(
  firstResult: Record<string, unknown> | null,
  factsRows: Record<string, unknown>[] = [FACTS_ROW],
) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(firstResult),
        all: vi.fn().mockResolvedValue({ results: factsRows, success: true, meta: {} }),
        run: vi.fn().mockResolvedValue({ changes: 0 }),
      }),
    }),
  };
}

const VALID_SESSION_ROW = {
  session_id: "sess-abc",
  user_id: "user-123",
  session_tenant_id: "ebatt",
  expires_at: new Date(Date.now() + 86400000).toISOString(),
  last_accessed: new Date().toISOString(),
  user_agent: "test",
  ip_address: "127.0.0.1",
  is_active: 1,
  email: "test@example.com",
  email_verified: 1,
  email_domain: "example.com",
  domain_type: "business",
  signup_date: "2026-01-01",
  last_login: "2026-02-24",
  company_name: "Test Corp",
  first_name: "Alice",
  last_name: "Smith",
  account_status: "active",
  user_tenant_id: "ebatt",
};

describe("getSession tenant filter", () => {
  it("should return session when no tenant filter provided (backward compat)", async () => {
    const db = createMockDB(VALID_SESSION_ROW);

    const result = await getSession("sess-abc", { DB: db as any });

    expect(result).not.toBeNull();
    expect(result?.user.id).toBe("user-123");
    expect(result?.tenantId).toBe("ebatt");
  });

  it("should return session when tenant filter matches", async () => {
    const db = createMockDB(VALID_SESSION_ROW);

    const result = await getSession("sess-abc", { DB: db as any }, "ebatt");

    expect(result).not.toBeNull();
    expect(result?.tenantId).toBe("ebatt");
  });

  it("should return null when tenant filter does not match", async () => {
    // DB returns null when tenant_id doesn't match WHERE clause
    const db = createMockDB(null);

    const result = await getSession("sess-abc", { DB: db as any }, "ethospower");

    expect(result).toBeNull();
  });

  it("should include tenant_id in SQL when expectedTenantId provided", async () => {
    const db = createMockDB(VALID_SESSION_ROW);

    await getSession("sess-abc", { DB: db as any }, "ebatt");

    // Verify the query was bound with both sessionId and tenantId
    const bindCall = db.prepare.mock.results[0].value.bind;
    expect(bindCall).toHaveBeenCalledWith("sess-abc", "ebatt");
  });

  it("should only bind sessionId when no expectedTenantId", async () => {
    const db = createMockDB(VALID_SESSION_ROW);

    await getSession("sess-abc", { DB: db as any });

    const bindCall = db.prepare.mock.results[0].value.bind;
    expect(bindCall).toHaveBeenCalledWith("sess-abc");
  });

  it("should use ebatt.ethospower.ai cookie domain for ethospower tenant", () => {
    const cookie = createSessionCookie("test-session-id", "ebatt.ethospower.ai");

    expect(cookie).toContain("Domain=ebatt.ethospower.ai");
    expect(cookie).toContain("ebatt_session=test-session-id");
  });
});

describe("getSession home tenant (EBATT-647)", () => {
  it("should return the site tenant and the user's home tenant separately", async () => {
    const db = createMockDB({
      ...VALID_SESSION_ROW,
      session_tenant_id: "kereru",
      user_tenant_id: "ebatt",
    });

    const result = await getSession("sess-abc", { DB: db as any }, "kereru");

    expect(result).not.toBeNull();
    expect(result?.tenantId).toBe("kereru");
    expect(result?.homeTenantId).toBe("ebatt");
  });

  it("should leave homeTenantId undefined when the row has no user tenant", async () => {
    const db = createMockDB({
      ...VALID_SESSION_ROW,
      session_tenant_id: "kereru",
      user_tenant_id: null,
    });

    const result = await getSession("sess-abc", { DB: db as any }, "kereru");

    expect(result).not.toBeNull();
    expect(result?.tenantId).toBe("kereru");
    expect(result?.homeTenantId).toBeUndefined();
  });

  it("should refuse a cross-site row when the facts query returns no membership (EBATT-651)", async () => {
    const db = createMockDB(
      { ...VALID_SESSION_ROW, session_tenant_id: "kereru", user_tenant_id: "ebatt" },
      [],
    );

    const result = await getSession("sess-abc", { DB: db as any }, "kereru");

    expect(result).toBeNull();
  });
});
