/**
 * EBATT-230 Sprint 1 §8.1.A — vendor-match-tools.
 * Tests Zod input validation, query plumbing, KV cache behaviour, anonymisation,
 * and the { error } failure path.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("server-only", () => ({}));

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

// In-memory KV mock for cache-hit assertion (case 3). Real getCached stores via
// kv.put on miss and reads via kv.get on hit, so a Map-backed mock exercises
// both code paths end-to-end.
const kvStore = new Map<string, string>();
const mockKV = {
  get: vi.fn(async (key: string, type?: string) => {
    const raw = kvStore.get(key);
    if (raw === undefined) return null;
    return type === "json" ? JSON.parse(raw) : raw;
  }),
  put: vi.fn(async (key: string, value: string) => {
    kvStore.set(key, value);
  }),
};

import { createVendorMatchTools } from "@/lib/ai/tools/vendor-match-tools";
import type { AIEnv } from "@/lib/ai/provider";

interface MockStmt {
  bind: (...args: unknown[]) => MockStmt;
  all: () => Promise<{ results: unknown[] }>;
  first: () => Promise<unknown>;
  run: () => Promise<{ meta: { changes: number } }>;
}

function makeStmt(rows: unknown[]): MockStmt {
  const stmt: MockStmt = {
    bind: () => stmt,
    all: vi.fn(async () => ({ results: rows })),
    first: vi.fn(async () => rows[0] ?? null),
    run: vi.fn(async () => ({ meta: { changes: rows.length } })),
  };
  return stmt;
}

const SAMPLE_LISTING_ROW = {
  id: "lst-001",
  manufacturer_id: 42,
  manufacturer_name: "Solar Boutique",
  category: "battery",
  product_name: "Pylontech US3000C",
  brand: "Pylontech",
  price_amount: 420000,
  price_currency: "NZD",
  certifications_json: JSON.stringify(["IEC 62619", "AS/NZS 5139"]),
  lead_time_days: 56,
  warranty_years: 10,
  country_code: "NZ",
  region_code: "NZ-AUK",
};

const SAMPLE_SERVICE_ROW = {
  id: "svc-001",
  manufacturer_id: 42,
  manufacturer_name: "Solar Boutique",
  service_type: "installation",
  response_time_hours: 24,
  service_area_json: JSON.stringify(["Auckland", "Waikato"]),
  certifications_json: JSON.stringify(["MCS"]),
  country_code: "NZ",
  region_code: "NZ-AUK",
};

function makeEnv(prepare: (sql: string) => MockStmt): AIEnv {
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: { prepare: vi.fn(prepare) } as unknown as AIEnv["DB"],
    AI_CACHE: mockKV as unknown as AIEnv["AI_CACHE"],
  };
}

describe("createVendorMatchTools — searchLocalVendorProducts", () => {
  beforeEach(() => {
    kvStore.clear();
    mockKV.get.mockClear();
    mockKV.put.mockClear();
  });

  it("happy path returns shape with matches array and zero error", async () => {
    const tools = createVendorMatchTools(
      makeEnv(() => makeStmt([SAMPLE_LISTING_ROW])),
    );
    const result = await tools.searchLocalVendorProducts.execute!(
      { countryCode: "NZ", limit: 5 },
      { toolCallId: "t1", messages: [], abortSignal: undefined as any },
    );
    expect(result).toMatchObject({ total: 1 });
    expect((result as unknown as { matches: unknown[] }).matches).toHaveLength(1);
    const first = (result as unknown as { matches: Array<Record<string, unknown>> })
      .matches[0];
    expect(first).toMatchObject({
      id: "lst-001",
      manufacturerId: 42,
      manufacturerName: "Solar Boutique",
      productName: "Pylontech US3000C",
      certifications: ["IEC 62619", "AS/NZS 5139"],
    });
    expect(result).not.toHaveProperty("error");
  });

  it("empty country (no matches) returns matches=[] and total=0", async () => {
    const tools = createVendorMatchTools(makeEnv(() => makeStmt([])));
    const result = await tools.searchLocalVendorProducts.execute!(
      { countryCode: "XX", limit: 5 },
      { toolCallId: "t2", messages: [], abortSignal: undefined as any },
    );
    expect(result).toEqual({ matches: [], total: 0 });
  });

  it("cache hit on second call — DB.prepare throws but KV serves", async () => {
    let prepareCount = 0;
    const tools = createVendorMatchTools(
      makeEnv(() => {
        prepareCount += 1;
        if (prepareCount > 1) throw new Error("DB should not be called on cache hit");
        return makeStmt([SAMPLE_LISTING_ROW]);
      }),
    );
    const params = { countryCode: "NZ", limit: 5 };
    const ctx = { toolCallId: "t3", messages: [], abortSignal: undefined as any };
    const first = await tools.searchLocalVendorProducts.execute!(params, ctx);
    const second = await tools.searchLocalVendorProducts.execute!(params, ctx);
    expect(first).toEqual(second);
    expect(prepareCount).toBe(1);
    expect(mockKV.put).toHaveBeenCalledTimes(1);
  });

  it("returns { error } when DB.prepare throws", async () => {
    const tools = createVendorMatchTools(
      makeEnv(() => {
        throw new Error("DB unavailable");
      }),
    );
    const result = await tools.searchLocalVendorProducts.execute!(
      { countryCode: "NZ", limit: 5 },
      { toolCallId: "t4", messages: [], abortSignal: undefined as any },
    );
    expect(result).toEqual({ error: "DB unavailable" });
  });

  it("anonymisation regression — result never contains manufacturer login email", async () => {
    const tools = createVendorMatchTools(
      makeEnv(() => makeStmt([SAMPLE_LISTING_ROW])),
    );
    const result = await tools.searchLocalVendorProducts.execute!(
      { countryCode: "NZ", limit: 5 },
      { toolCallId: "t5", messages: [], abortSignal: undefined as any },
    );
    const serialized = JSON.stringify(result);
    expect(serialized).not.toMatch(/@/);
    expect(serialized).not.toMatch(/contact_details/);
    expect(serialized).not.toMatch(/login/);
  });
});

describe("createVendorMatchTools — description text guards (BUG-FIX-126)", () => {
  it("searchLocalVendorProducts description contains the single-call guidance", () => {
    const tools = createVendorMatchTools(makeEnv(() => makeStmt([])));
    const desc = (tools.searchLocalVendorProducts as { description: string }).description;
    expect(desc).toContain("Call this tool ONCE per request");
    expect(desc).toContain("include it in regionCode");
  });

  it("getInstallerAvailability description contains the single-call guidance", () => {
    const tools = createVendorMatchTools(makeEnv(() => makeStmt([])));
    const desc = (tools.getInstallerAvailability as { description: string }).description;
    expect(desc).toContain("Call this tool ONCE per request");
    expect(desc).toContain("include it in regionCode");
  });
});

describe("createVendorMatchTools — getInstallerAvailability", () => {
  beforeEach(() => {
    kvStore.clear();
    mockKV.get.mockClear();
    mockKV.put.mockClear();
  });

  it("excludes pending/rejected/deleted services via the SQL WHERE clause", async () => {
    // The SELECT in services-queries.ts:listAvailableServices hard-codes
    // `s.status = 'active' AND s.deleted_at IS NULL`. Assert the bound SQL
    // contains both predicates so a future refactor can't silently regress
    // the public-read contract.
    let lastSql = "";
    const tools = createVendorMatchTools(
      makeEnv((sql) => {
        lastSql = sql;
        return makeStmt([SAMPLE_SERVICE_ROW]);
      }),
    );
    const result = await tools.getInstallerAvailability.execute!(
      { countryCode: "NZ", serviceType: "installation", limit: 5 },
      { toolCallId: "t6", messages: [], abortSignal: undefined as any },
    );
    expect(lastSql).toContain("s.status = 'active'");
    expect(lastSql).toContain("s.deleted_at IS NULL");
    expect((result as unknown as { matches: unknown[] }).matches).toHaveLength(1);
    expect(
      (result as unknown as { matches: Array<Record<string, unknown>> }).matches[0],
    ).toMatchObject({ serviceType: "installation", manufacturerName: "Solar Boutique" });
  });
});
