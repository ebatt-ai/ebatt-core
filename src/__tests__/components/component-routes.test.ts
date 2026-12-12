/**
 * Route tests for GET /api/v1/components (EBATT-570 Sprint 4, spec S4 cases 1-5;
 * EBATT-585 Sprint 4 case 7, catalog_scope; EBATT-636 Sprint 3, presented key).
 * Mock boundary (dc-systems import-route.test.ts precedent): resolveTenant,
 * authenticateRequest and listComponents are mocked; the real `requestTenant`
 * and `isApiKeyRequest` run, as do response.ts and the query schema. NOT
 * Runtime Acceptance: the §8.A legs RA-636g/h/k run against a Workers preview.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import type { PowerComponentInput } from "@/lib/components/types";

vi.mock("@/lib/api/auth-middleware", async () => {
  const actual = await vi.importActual<typeof import("@/lib/api/auth-middleware")>(
    "@/lib/api/auth-middleware",
  );
  return {
    requestTenant: actual.requestTenant,
    isApiKeyRequest: actual.isApiKeyRequest,
    authenticateRequest: vi.fn(),
  };
});
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: vi.fn(),
}));
vi.mock("@/lib/components/queries", () => ({ listComponents: vi.fn() }));

import { GET } from "@/app/api/v1/components/route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { resolveTenant } from "@/lib/api/tenant";
import { listComponents } from "@/lib/components/queries";

const mockAuth = vi.mocked(authenticateRequest);
const mockTenant = vi.mocked(resolveTenant);
const mockList = vi.mocked(listComponents);
const mockDb = { prepare: vi.fn(), batch: vi.fn(), dump: vi.fn(), exec: vi.fn() };
const CF_CONTEXT = Symbol.for("__cloudflare-context__");
// A non-default tenant id proves the route forwards tenant.id, not a hard-coded "ebatt".
const TENANT = {
  id: "kereru", domain: "kereru.example", corsOrigin: "https://kereru.example",
  cookieDomain: "kereru.example", name: "Kereru Power", displayName: "Kereru Power",
  fromEmail: "Kereru Power <reports@kereru.example>", replyToEmail: "support@kereru.example",
  stripeProductPrefix: "Kereru Power", sourceSite: "kereru.example",
};
const ROW = { id: "eltek-flatpack2-48-2000he", component_type: "rectifier_module" } as unknown as PowerComponentInput;

const cfGlobal = globalThis as Record<symbol, unknown>;

function get(query = "", headers: Record<string, string> = {}): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/v1/components${query}`, { headers }));
}

const KEY_HEADERS = { Authorization: "Bearer ek_live_x" };
const REFUSED = {
  success: false as const,
  error: "This API key is not valid on this site.",
  status: 403 as const,
};

/** A resolved key auth whose context tenant and Host tenant agree. */
function kereruKeyAuth(scope: "tenant_only" | "tenant_plus_global" = "tenant_only") {
  return {
    success: true as const,
    context: {
      authMethod: "api_key" as const,
      userId: "user-1",
      email: "k@example.test",
      tenantId: "kereru",
      role: "user" as const,
      apiKeyId: "ak_test123456ab",
      rateLimitTier: "free" as const,
    },
    tenant: { ...TENANT, catalogScope: scope },
  };
}

describe("GET /api/v1/components", () => {
  beforeEach(() => {
    cfGlobal[CF_CONTEXT] = { env: { DB: mockDb } };
    mockTenant.mockResolvedValue(TENANT);
    mockAuth.mockReset();
  });
  afterEach(() => {
    vi.clearAllMocks();
    delete cfGlobal[CF_CONTEXT];
  });

  it("should return 503 internal_error and skip the query when the DB binding is absent", async () => {
    delete cfGlobal[CF_CONTEXT];
    const res = await get();
    expect(res.status).toBe(503);
    expect((await res.json()).error.type).toBe("internal_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("should return the tenant-scoped catalogue with no-store when called anonymously", async () => {
    mockList.mockResolvedValue([ROW]);
    const res = await get();
    const body = await res.json();
    expect(res.status).toBe(200);
    expect(mockList).toHaveBeenCalledTimes(1);
    expect(mockList).toHaveBeenCalledWith(mockDb, "kereru", {
      type: undefined, sector: "dc_power", reviewStatus: "all", series: undefined,
    }, "tenant_plus_global", "site");
    // EBATT-688: the site view is explicit, not the reader's owner-view default.
    expect(mockList.mock.calls[0][4]).toBe("site");
    expect(body.success).toBe(true);
    expect(body.result.components).toEqual([ROW]);
    expect(body.result.total).toBe(1);
    expect(body.metadata.standard).toBe("EBATT-570");
    expect(res.headers.get("cache-control")).toContain("no-store");
    // EBATT-636: no Authorization header means no auth attempt and one Host lookup.
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockTenant).toHaveBeenCalledTimes(1);
  });

  it("should refuse a presented API key with 403 before the query and the Host lookup", async () => {
    mockAuth.mockResolvedValue(REFUSED);
    const res = await get("", KEY_HEADERS);
    const body = await res.json();
    expect(res.status).toBe(403);
    expect(body.error.type).toBe("authentication_error");
    expect(body.error.message).toBe("This API key is not valid on this site.");
    expect(mockAuth).toHaveBeenCalledTimes(1);
    expect(mockList).not.toHaveBeenCalled();
    expect(mockTenant).not.toHaveBeenCalled();
  });

  it("should refuse a presented API key even when the query string is invalid", async () => {
    mockAuth.mockResolvedValue(REFUSED);
    const res = await get("?review_status=bogus", KEY_HEADERS);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.type).toBe("authentication_error");
    expect(mockList).not.toHaveBeenCalled();
  });

  it("should read the key's request tenant and scope instead of the Host tenant", async () => {
    mockAuth.mockResolvedValue(kereruKeyAuth());
    mockTenant.mockResolvedValue({ ...TENANT, id: "ebatt", catalogScope: "tenant_plus_global" });
    mockList.mockResolvedValue([]);
    const res = await get("", KEY_HEADERS);
    expect(res.status).toBe(200);
    expect(mockTenant).not.toHaveBeenCalled();
    expect(mockList).toHaveBeenCalledWith(mockDb, "kereru", expect.anything(), "tenant_only", "site");
  });

  it("should treat a non-ek_live_ bearer as anonymous", async () => {
    mockList.mockResolvedValue([]);
    const res = await get("", { Authorization: "Bearer something-else" });
    expect(res.status).toBe(200);
    expect(mockAuth).not.toHaveBeenCalled();
    expect(mockTenant).toHaveBeenCalledTimes(1);
  });

  it("should forward type, review_status and series filters to listComponents", async () => {
    mockList.mockResolvedValue([]);
    const res = await get("?type=subrack&review_status=verified&series=Flatpack%20S");
    expect(res.status).toBe(200);
    expect(mockList.mock.calls[0][2]).toEqual({
      type: "subrack", sector: "dc_power", reviewStatus: "verified", series: "Flatpack S",
    });
  });

  it.each([
    ["tenant_only", "tenant_only"],
    ["bogus", "tenant_plus_global"],
  ])("should pass the tenant's catalog_scope to listComponents when the tenant is %s", async (scope, expected) => {
    mockTenant.mockResolvedValue({ ...TENANT, catalogScope: scope as never });
    mockList.mockResolvedValue([]);
    const res = await get();
    expect(res.status).toBe(200);
    expect(mockList.mock.calls[0][3]).toBe(expected);
  });

  it.each(["?type=bogus", "?review_status=approved"])(
    "should return 400 validation_error and skip the query for %s",
    async (query) => {
      const res = await get(query);
      const body = await res.json();
      expect(res.status).toBe(400);
      expect(body.error.type).toBe("validation_error");
      expect(body.error.details.issues).toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.any(String) })]));
      expect(mockList).not.toHaveBeenCalled();
    },
  );

  it("should return the generic 500 envelope without echoing the error when the query throws", async () => {
    mockList.mockRejectedValue(new Error("D1_ERROR: no such column secret_x"));
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await get();
    const body = await res.json();
    expect(res.status).toBe(500);
    expect(body.error.message).toBe("An unexpected error occurred");
    expect(JSON.stringify(body)).not.toContain("secret_x");
    expect(consoleError).toHaveBeenCalledWith(expect.stringContaining("components_list_error"));
    consoleError.mockRestore();
  });
});
