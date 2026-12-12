/**
 * EBATT-682 Sprint 4 (ADR-060): tenant hosts — the pure helpers in src/lib/api/tenant-hosts.ts and
 * the alias / served-host / fail-safe behaviour of the tenant resolvers, against a fake D1 and KV.
 * Does NOT prove the SQL against a real engine (0095-tenant-domains.test.ts and probe
 * mt-p1b-hostname do that).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveTenantById, resolveTenantFromHost, type TenantConfig } from "@/lib/api/tenant";
import {
  parseTenantHosts,
  tenantAllowedOrigins,
  tenantHosts,
  tenantSiteHost,
} from "@/lib/api/tenant-hosts";

type Row = Record<string, unknown>;

const EBATT_ROW: Row = {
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
  hosts_json: '["ebatt.ai"]',
};

const KERERU_ROW: Row = {
  ...EBATT_ROW,
  id: "kereru",
  name: "Kereru Power",
  domain: "kereru.example",
  display_name: "Kereru Power",
  cors_origin: "https://kereru.example",
  cookie_domain: "kereru.example",
  source_site: "kereru.example",
  hosts_json: '["kr.example","kereru.example"]',
};

const { hosts_json: _ebattHosts, ...EBATT_LEGACY_ROW } = EBATT_ROW;
void _ebattHosts;

interface Call {
  sql: string;
  args: unknown[];
}

/** A fake D1 that answers each statement with `answer(sql, args)`; a thrown answer rejects. */
function fakeDb(answer: (sql: string, args: unknown[]) => Row | null): { db: never; calls: Call[] } {
  const calls: Call[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...args: unknown[]) => ({
        first: async (): Promise<Row | null> => {
          calls.push({ sql, args });
          return answer(sql, args);
        },
      }),
    }),
  };
  return { db: db as never, calls };
}

/** Rows by primary domain or alias, as TENANT_BY_HOST_SQL / TENANT_BY_ID_SQL would answer. */
function hostAwareDb(): { db: never; calls: Call[] } {
  const rows = [EBATT_ROW, KERERU_ROW];
  return fakeDb((sql, [value]) => {
    if (sql.includes("t.id = ?")) return rows.find((r) => r.id === value) ?? null;
    return (
      rows.find((r) => r.domain === value) ??
      rows.find((r) => (JSON.parse(r.hosts_json as string) as string[]).includes(value as string)) ??
      null
    );
  });
}

function fakeKv(cache: Record<string, unknown> = {}): {
  kv: never;
  puts: Array<{ key: string; value: string }>;
} {
  const puts: Array<{ key: string; value: string }> = [];
  const kv = {
    get: async (key: string): Promise<unknown> => cache[key] ?? null,
    put: async (key: string, value: string): Promise<void> => {
      puts.push({ key, value });
    },
  };
  return { kv: kv as never, puts };
}

const baseTenant = (overrides: Partial<TenantConfig>): TenantConfig => ({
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
  ...overrides,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseTenantHosts", () => {
  it("should put the primary first, lowercase and de-duplicate", () => {
    const hosts = parseTenantHosts({ id: "kereru", domain: "Kereru.Example", hosts_json: '["KR.example","kereru.example",""]' });
    expect(hosts).toEqual(["kereru.example", "kr.example"]);
  });

  it("should yield [domain] without a warning when hosts_json is absent or null", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(parseTenantHosts({ id: "x", domain: "x.test" })).toEqual(["x.test"]);
    expect(parseTenantHosts({ id: "x", domain: "x.test", hosts_json: null })).toEqual(["x.test"]);
    expect(parseTenantHosts({ id: "x", domain: "x.test", hosts_json: "[]" })).toEqual(["x.test"]);
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([["not json"], ['{"a":1}']])("should yield [domain] and warn once for hosts_json %s", (raw) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(parseTenantHosts({ id: "x", domain: "x.test", hosts_json: raw })).toEqual(["x.test"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(warn.mock.calls[0][0] as string)).toEqual({ event: "tenant_hosts_parse_failed", tenantId: "x" });
  });
});

describe("tenantHosts / tenantSiteHost", () => {
  it("should return hosts when present and [domain] for the pre-0095 cache shape", () => {
    expect(tenantHosts({ domain: "a.test", hosts: ["a.test", "b.test"] })).toEqual(["a.test", "b.test"]);
    expect(tenantHosts({ domain: "a.test" })).toEqual(["a.test"]);
    expect(tenantHosts({ domain: "a.test", hosts: [] })).toEqual(["a.test"]);
  });

  it("should prefer the served host and fall back to the primary", () => {
    expect(tenantSiteHost({ domain: "kereru.example", servedHost: "kr.example" })).toBe("kr.example");
    expect(tenantSiteHost({ domain: "kereru.example" })).toBe("kereru.example");
  });
});

describe("tenantAllowedOrigins", () => {
  it("should equal today's [corsOrigin, https://www.<domain>] set for ebatt", () => {
    expect(tenantAllowedOrigins(baseTenant({ hosts: ["ebatt.ai"] }))).toEqual(["https://ebatt.ai", "https://www.ebatt.ai"]);
  });

  it("should include every kereru host once", () => {
    const kereru = baseTenant({
      id: "kereru",
      domain: "kereru.example",
      corsOrigin: "https://kereru.example",
      hosts: ["kereru.example", "kr.example"],
    });
    expect(tenantAllowedOrigins(kereru)).toEqual([
      "https://kereru.example",
      "https://kr.example",
      "https://www.kereru.example",
    ]);
  });

  it("should equal today's set for a single-host tenant with no hosts field", () => {
    const fixture = baseTenant({ id: "ethospower", domain: "ebatt.ethospower.ai", corsOrigin: "https://ebatt.ethospower.ai" });
    expect(tenantAllowedOrigins(fixture)).toEqual(["https://ebatt.ethospower.ai", "https://www.ebatt.ethospower.ai"]);
  });
});

describe("resolveTenantFromHost with tenant_domains", () => {
  it("should resolve an alias to kereru with servedHost and cache it without servedHost", async () => {
    const { db, calls } = hostAwareDb();
    const { kv, puts } = fakeKv();

    const tenant = await resolveTenantFromHost("kr.example", { DB: db, AI_CACHE: kv });

    expect(tenant.id).toBe("kereru");
    expect(tenant.servedHost).toBe("kr.example");
    expect(tenant.hosts).toEqual(["kereru.example", "kr.example"]);
    expect(calls[0].sql).toContain("tenant_domains");
    expect(calls[0].args).toEqual(["kr.example"]);
    expect(puts).toHaveLength(1);
    expect(puts[0].key).toBe("tenant:kr.example");
    const cached = JSON.parse(puts[0].value) as Record<string, unknown>;
    expect(cached).not.toHaveProperty("servedHost");
    expect(cached.hosts).toEqual(["kereru.example", "kr.example"]);
  });

  it("should serve a pre-0095 KV hit with servedHost and tenantHosts = [domain]", async () => {
    const { db, calls } = hostAwareDb();
    const legacy = { id: "ebatt", domain: "ebatt.ai" };
    const { kv } = fakeKv({ "tenant:ebatt.ai": legacy });

    const tenant = await resolveTenantFromHost("ebatt.ai", { DB: db, AI_CACHE: kv });

    expect(tenant.servedHost).toBe("ebatt.ai");
    expect(tenantHosts(tenant)).toEqual(["ebatt.ai"]);
    expect(legacy).not.toHaveProperty("servedHost");
    expect(calls).toHaveLength(0);
  });

  it("should fall back to ebatt with no servedHost for an unknown host", async () => {
    const { db } = hostAwareDb();

    const tenant = await resolveTenantFromHost("ra682-unregistered.invalid", { DB: db });

    expect(tenant.id).toBe("ebatt");
    expect(tenant.servedHost).toBeUndefined();
  });

  it("should resolve localhost to ebatt without a host lookup", async () => {
    const { db, calls } = hostAwareDb();

    const tenant = await resolveTenantFromHost("localhost:8788", { DB: db });

    expect(tenant.id).toBe("ebatt");
    expect(tenant.servedHost).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0].sql).toContain("t.id = ?");
  });
});

describe("fail-safe when tenant_domains cannot be read (A15-x)", () => {
  /** Throws on any statement naming tenant_domains; answers the legacy statements from EBATT_LEGACY_ROW. */
  const missingTableDb = (): { db: never; calls: Call[] } =>
    fakeDb((sql) => {
      if (sql.includes("tenant_domains")) throw new Error("D1_ERROR: no such table: tenant_domains");
      return EBATT_LEGACY_ROW;
    });

  it("should return the tenants.domain row and log one lookup:host error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db, calls } = missingTableDb();

    const tenant = await resolveTenantFromHost("ebatt.ai", { DB: db });

    expect(tenant.id).toBe("ebatt");
    expect(tenant.hosts).toEqual(["ebatt.ai"]);
    expect(calls.map((c) => c.sql)).toEqual([expect.stringContaining("tenant_domains"), "SELECT * FROM tenants WHERE domain = ? AND is_active = 1"]);
    expect(calls[1].args).toEqual(["ebatt.ai"]);
    expect(error).toHaveBeenCalledTimes(1);
    const logged = JSON.parse(error.mock.calls[0][0] as string) as Record<string, unknown>;
    expect(logged).toMatchObject({ event: "tenant_domains_lookup_failed", lookup: "host" });
    expect(JSON.stringify(logged)).not.toContain("ebatt.ai");
  });

  it("should return the tenants.id row and log one lookup:id error", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db, calls } = missingTableDb();

    const tenant = await resolveTenantById("ebatt", { DB: db });

    expect(tenant.id).toBe("ebatt");
    expect(calls[1].sql).toBe("SELECT * FROM tenants WHERE id = ? AND is_active = 1");
    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(error.mock.calls[0][0] as string)).toMatchObject({ event: "tenant_domains_lookup_failed", lookup: "id" });
  });

  it("should propagate when the legacy statement also fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const { db } = fakeDb(() => {
      throw new Error("D1_ERROR: outage");
    });

    await expect(resolveTenantFromHost("ebatt.ai", { DB: db })).rejects.toThrow("outage");
  });
});
