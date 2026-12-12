/**
 * Integration test: a cached battery tool re-fetches after the catalog version
 * is bumped. Uses the REAL @/lib/ai/cache module (getCached / generateCacheKey /
 * getCatalogVersion / bumpCatalogVersion) against a stateful in-memory mock KV,
 * so the version-into-cache-key wiring is exercised end-to-end. Only the D1
 * query layer, server-only, and the `ai` tool helper are mocked.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { bumpCatalogVersion } from "@/lib/ai/cache";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively via selection-engine)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

const mockSearchBatteries = vi.fn();
const mockGetBatteryById = vi.fn();
const mockGetManufacturers = vi.fn();

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: (...args: unknown[]) => mockSearchBatteries(...args),
  getBatteryById: (...args: unknown[]) => mockGetBatteryById(...args),
  getManufacturers: (...args: unknown[]) => mockGetManufacturers(...args),
}));

const mockSelectBatteries = vi.fn();
vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: (...args: unknown[]) => mockSelectBatteries(...args),
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

// NOTE: @/lib/ai/cache is deliberately NOT mocked — this test exercises the real
// cache-key + version logic.

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

/**
 * Stateful in-memory mock KV. Supports both `get(key, "json")` (parsed, used by
 * getCached) and `get(key)` (raw string, used by getCatalogVersion), plus `put`.
 */
function makeKV() {
  const store = new Map<string, string>();
  return {
    store,
    get: vi.fn(async (key: string, type?: string) => {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === "json" ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
  };
}

const SAMPLE_BATTERY = {
  id: 1,
  manufacturer: "EverExceed",
  model_name: "EV12-100",
  chemistry: "VRLA" as const,
  nominal_voltage: 12,
  nominal_capacity_ah: 100,
};

const SEARCH_PARAMS = { chemistry: "VRLA" as const, limit: 10 };
const TOOL_CTX = { toolCallId: "test", messages: [], abortSignal: undefined as any };

describe("catalog version cache invalidation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchBatteries.mockResolvedValue({
      batteries: [SAMPLE_BATTERY],
      pagination: { page: 1, limit: 10, total: 1, total_pages: 1 },
    });
  });

  it("should serve the second identical call from cache (single DB query) at version 0", async () => {
    const kv = makeKV();
    const env: AIEnv = { ANTHROPIC_API_KEY: "test", DB: {} as any, AI_CACHE: kv as any };
    const tools = createBatteryTools(env, testActor());

    await tools.searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);
    await tools.searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);

    // 2nd call is a cache hit → the D1 query runs only once.
    expect(mockSearchBatteries).toHaveBeenCalledTimes(1);
  });

  it("should re-query after bumpCatalogVersion invalidates the key", async () => {
    const kv = makeKV();
    const env: AIEnv = { ANTHROPIC_API_KEY: "test", DB: {} as any, AI_CACHE: kv as any };
    const tools = createBatteryTools(env, testActor());

    await tools.searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX); // miss → query #1, cached at v0
    await tools.searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX); // hit at v0
    expect(mockSearchBatteries).toHaveBeenCalledTimes(1);

    expect(await bumpCatalogVersion(kv as any)).toBe(1); // version 0 → 1

    await tools.searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX); // key changed → miss → query #2

    expect(mockSearchBatteries).toHaveBeenCalledTimes(2);
  });
});

/**
 * EBATT-BUGFIX-1531: a cached battery read is keyed on the rows the caller may
 * read, so a Kereru Power result is never served to eBatt (or the reverse). Before
 * the fix these keys had no tenant dimension.
 */
describe("tenant visibility in battery tool cache keys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockSearchBatteries.mockResolvedValue({
      batteries: [SAMPLE_BATTERY],
      pagination: { page: 1, limit: 10, total: 1, total_pages: 1 },
    });
    mockGetBatteryById.mockResolvedValue({
      battery: SAMPLE_BATTERY,
      discharge_rates: { "1.75": { "60": 50 } },
    });
  });

  function envWith(kv: ReturnType<typeof makeKV>): AIEnv {
    return { ANTHROPIC_API_KEY: "test", DB: {} as any, AI_CACHE: kv as any };
  }

  it("should not serve a kereru searchBatteries result to ebatt from the shared KV", async () => {
    const kv = makeKV();
    await createBatteryTools(envWith(kv), testActor(undefined, "kereru")).searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);
    await createBatteryTools(envWith(kv), testActor(undefined, "ebatt")).searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);

    expect(mockSearchBatteries).toHaveBeenCalledTimes(2);
    expect(mockSearchBatteries.mock.calls[0][1]).toEqual({ tenantId: "kereru", scope: "tenant_plus_global" });
    expect(mockSearchBatteries.mock.calls[1][1]).toEqual({ tenantId: "ebatt", scope: "tenant_plus_global" });
  });

  it("should still share the entry between two calls with the same visibility", async () => {
    const kv = makeKV();
    await createBatteryTools(envWith(kv), testActor(undefined, "kereru")).searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);
    await createBatteryTools(envWith(kv), testActor(undefined, "kereru")).searchBatteries.execute!(SEARCH_PARAMS, TOOL_CTX);

    expect(mockSearchBatteries).toHaveBeenCalledTimes(1);
  });

  it("should not share a getBatteryDetail entry across tenants", async () => {
    const kv = makeKV();
    await createBatteryTools(envWith(kv), testActor(undefined, "kereru")).getBatteryDetail.execute!({ id: 1 }, TOOL_CTX);
    await createBatteryTools(envWith(kv), testActor(undefined, "ebatt")).getBatteryDetail.execute!({ id: 1 }, TOOL_CTX);

    expect(mockGetBatteryById).toHaveBeenCalledTimes(2);
  });

  it("should not share a getDischargeRate entry across tenants", async () => {
    const kv = makeKV();
    const params = { batteryId: 1, durationMinutes: 60, endVoltageVpc: 1.75 };
    await createCalculationTools(envWith(kv), testActor(undefined, "kereru")).getDischargeRate.execute!(params, TOOL_CTX);
    await createCalculationTools(envWith(kv), testActor(undefined, "ebatt")).getDischargeRate.execute!(params, TOOL_CTX);

    expect(mockGetBatteryById).toHaveBeenCalledTimes(2);
    expect(mockGetBatteryById.mock.calls[0][1]).toEqual({ tenantId: "kereru", scope: "tenant_plus_global" });
    expect(mockGetBatteryById.mock.calls[1][1]).toEqual({ tenantId: "ebatt", scope: "tenant_plus_global" });
  });
});
