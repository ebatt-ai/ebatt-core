import { describe, it, expect, vi } from "vitest";
import {
  resolveTenant,
  resolveTenantById,
  resolveTenantFromHost,
  DEFAULT_TENANT_ID,
  type TenantConfig,
} from "@/lib/api/tenant";

// Mock D1
function createMockDB(rows: Record<string, unknown>[] = []) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(rows[0] || null),
      }),
    }),
  };
}

// Mock KV
function createMockKV(cache: Record<string, unknown> = {}) {
  return {
    get: vi.fn().mockImplementation(async (key: string) => cache[key] || null),
    put: vi.fn().mockResolvedValue(undefined),
  };
}

const EBATT_ROW = {
  id: "ebatt",
  name: "eBatt.ai",
  domain: "ebatt.ai",
  display_name: "eBatt.ai",
  from_email: "eBatt.ai <reports@ebatt.ai>",
  reply_to_email: "support@ebatt.ai",
  cors_origin: "https://ebatt.ai",
  cookie_domain: "ebatt.ai",
  stripe_product_prefix: "eBatt.ai",
  source_site: "ebatt.ai",
  is_active: 1,
};

const ETHOSPOWER_ROW = {
  id: "ethospower",
  name: "ethosPower",
  domain: "ethospower.ai",
  display_name: "ethosPower.ai",
  from_email: "ethosPower.ai <reports@ethospower.ai>",
  reply_to_email: "support@ethospower.ai",
  cors_origin: "https://ethospower.ai",
  cookie_domain: "ethospower.ai",
  stripe_product_prefix: "ethosPower.ai",
  source_site: "ethospower.ai",
  is_active: 1,
};

function makeRequest(host: string): Request {
  return new Request("https://example.com/api/test", {
    headers: { Host: host },
  });
}

describe("resolveTenant", () => {
  it("should resolve ebatt.ai domain to ebatt tenant", async () => {
    const db = createMockDB([EBATT_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ebatt.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ebatt");
    expect(tenant.domain).toBe("ebatt.ai");
    expect(tenant.corsOrigin).toBe("https://ebatt.ai");
  });

  it("should resolve ethospower.ai domain to ethospower tenant", async () => {
    const db = createMockDB([ETHOSPOWER_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ethospower.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    expect(tenant.domain).toBe("ethospower.ai");
    expect(tenant.cookieDomain).toBe("ethospower.ai");
  });

  it("should strip www. prefix from Host header", async () => {
    const db = createMockDB([ETHOSPOWER_ROW]);
    const kv = createMockKV();
    const request = makeRequest("www.ethospower.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    // Verify DB was queried with stripped domain
    expect(db.prepare).toHaveBeenCalled();
    expect(db.prepare.mock.results[0].value.bind).toHaveBeenCalledWith("ethospower.ai");
  });

  it("should strip port from Host header", async () => {
    const db = createMockDB([EBATT_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ebatt.ai:443");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ebatt");
  });

  it("should use KV cache on second call", async () => {
    const cachedTenant: TenantConfig = {
      id: "ethospower",
      name: "ethosPower",
      domain: "ethospower.ai",
      displayName: "ethosPower.ai",
      fromEmail: "ethosPower.ai <reports@ethospower.ai>",
      replyToEmail: "support@ethospower.ai",
      corsOrigin: "https://ethospower.ai",
      cookieDomain: "ethospower.ai",
      stripeProductPrefix: "ethosPower.ai",
      sourceSite: "ethospower.ai",
    };

    const db = createMockDB();
    const kv = createMockKV({ "tenant:ethospower.ai": cachedTenant });
    const request = makeRequest("ethospower.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    // DB should NOT have been queried (KV cache hit)
    expect(db.prepare).not.toHaveBeenCalled();
  });

  it("should fall back to ebatt for unknown domains", async () => {
    // First call: unknown domain → no D1 row → fallback
    const dbForUnknown = createMockDB([]); // no rows
    // Second call inside resolveTenantById: find ebatt
    let callCount = 0;
    dbForUnknown.prepare = vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockImplementation(async () => {
          callCount++;
          if (callCount === 1) return null; // unknown domain
          return EBATT_ROW; // fallback ebatt lookup
        }),
      }),
    });

    const kv = createMockKV();
    const request = makeRequest("unknown-site.com");

    const tenant = await resolveTenant(request, { DB: dbForUnknown as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ebatt");
  });

  it("should fall back to ebatt for localhost", async () => {
    // localhost always falls back — uses resolveTenantById("ebatt", ...)
    const db = createMockDB([EBATT_ROW]);
    const kv = createMockKV();
    const request = makeRequest("localhost");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ebatt");
  });

  it("should write to KV cache after D1 lookup", async () => {
    const db = createMockDB([ETHOSPOWER_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ethospower.ai");

    await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(kv.put).toHaveBeenCalledWith(
      "tenant:ethospower.ai",
      expect.any(String),
      { expirationTtl: 3600 },
    );
  });

  it("should work without KV (graceful degradation)", async () => {
    const db = createMockDB([EBATT_ROW]);
    const request = makeRequest("ebatt.ai");

    // No KV namespace
    const tenant = await resolveTenant(request, { DB: db as any });

    expect(tenant.id).toBe("ebatt");
  });
});

const ETHOSPOWER_SUBDOMAIN_ROW = {
  id: "ethospower",
  name: "ethosPower",
  domain: "ebatt.ethospower.ai",
  display_name: "eBatt.ai",
  from_email: "eBatt.ai <reports@ebatt.ai>",
  reply_to_email: "support@ebatt.ai",
  cors_origin: "https://ebatt.ethospower.ai",
  cookie_domain: "ebatt.ethospower.ai",
  stripe_product_prefix: "eBatt.ai",
  source_site: "ebatt.ethospower.ai",
  is_active: 1,
};

describe("resolveTenant — ebatt.ethospower.ai subdomain", () => {
  it("should resolve ebatt.ethospower.ai to ethospower tenant", async () => {
    const db = createMockDB([ETHOSPOWER_SUBDOMAIN_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ebatt.ethospower.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    expect(tenant.domain).toBe("ebatt.ethospower.ai");
    expect(tenant.cookieDomain).toBe("ebatt.ethospower.ai");
    expect(tenant.corsOrigin).toBe("https://ebatt.ethospower.ai");
  });

  it("should use eBatt.ai branding for ethospower subdomain", async () => {
    const db = createMockDB([ETHOSPOWER_SUBDOMAIN_ROW]);
    const kv = createMockKV();
    const request = makeRequest("ebatt.ethospower.ai");

    const tenant = await resolveTenant(request, { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.displayName).toBe("eBatt.ai");
    expect(tenant.fromEmail).toBe("eBatt.ai <reports@ebatt.ai>");
  });
});

describe("resolveTenantById", () => {
  it("should resolve tenant by ID", async () => {
    const db = createMockDB([ETHOSPOWER_ROW]);
    const kv = createMockKV();

    const tenant = await resolveTenantById("ethospower", { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    expect(tenant.sourceSite).toBe("ethospower.ai");
  });

  it("should return hardcoded fallback when D1 has no data", async () => {
    const db = createMockDB([]); // no rows
    const kv = createMockKV();

    const tenant = await resolveTenantById("nonexistent", { DB: db as any, AI_CACHE: kv as any });

    // Hardcoded fallback
    expect(tenant.id).toBe("ebatt");
    expect(tenant.domain).toBe("ebatt.ai");
  });
});

describe("resolveTenantFromHost — EBATT-584", () => {
  it.each([
    ["ebatt.ai", EBATT_ROW],
    ["www.ethospower.ai", ETHOSPOWER_ROW],
    ["EBATT.AI:443", EBATT_ROW],
  ])("should query and return exactly what resolveTenant does for Host %s", async (host, row) => {
    const viaRequestDB = createMockDB([row]);
    const viaHostDB = createMockDB([row]);

    const viaRequest = await resolveTenant(makeRequest(host), { DB: viaRequestDB as any });
    const viaHost = await resolveTenantFromHost(host, { DB: viaHostDB as any });

    expect(viaHost).toEqual(viaRequest);
    expect(viaHostDB.prepare.mock.calls).toEqual(viaRequestDB.prepare.mock.calls);
    expect(viaHostDB.prepare.mock.results[0].value.bind.mock.calls).toEqual(
      viaRequestDB.prepare.mock.results[0].value.bind.mock.calls,
    );
  });

  it("should resolve a null host to the default tenant by id", async () => {
    const db = createMockDB([EBATT_ROW]);

    const tenant = await resolveTenantFromHost(null, { DB: db as any });

    expect(tenant.id).toBe(DEFAULT_TENANT_ID);
    expect(db.prepare.mock.calls[0][0]).toContain("id = ?");
    expect(db.prepare.mock.results[0].value.bind).toHaveBeenCalledWith(DEFAULT_TENANT_ID);
  });

  it("should resolve localhost with a port to the default tenant without a domain lookup", async () => {
    const db = createMockDB([EBATT_ROW]);

    const tenant = await resolveTenantFromHost("localhost:8788", { DB: db as any });

    expect(tenant.id).toBe("ebatt");
    expect(db.prepare).toHaveBeenCalledTimes(1);
    expect(db.prepare.mock.calls[0][0]).toContain("id = ?");
  });

  it("should serve a KV hit from the same tenant:<domain> key as resolveTenant", async () => {
    const db = createMockDB([]);
    const kv = createMockKV({ "tenant:ebatt.ethospower.ai": { id: "ethospower" } });

    const tenant = await resolveTenantFromHost("www.ebatt.ethospower.ai", { DB: db as any, AI_CACHE: kv as any });

    expect(tenant.id).toBe("ethospower");
    expect(kv.get).toHaveBeenCalledWith("tenant:ebatt.ethospower.ai", "json");
    expect(db.prepare).not.toHaveBeenCalled();
  });
});
