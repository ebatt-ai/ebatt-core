/**
 * Tests for AI battery tool definitions.
 * Tests Zod schema validation and execute functions with mocked D1.
 */
import { EBATT_VISIBILITY } from "@/__tests__/helpers/battery-visibility";
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively)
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

// Mock cache — passthrough (fetcher always called)
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  getCatalogVersion: async () => 0,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

const SAMPLE_BATTERY = {
  id: 1,
  manufacturer: "EverExceed",
  model_name: "EV12-100",
  product_range: "EV Series",
  chemistry: "VRLA" as const,
  nominal_voltage: 12,
  cell_count: 6,
  nominal_capacity_ah: 100,
  weight_kg: 30,
  dimensions: { length_mm: 330, width_mm: 171, height_mm: 214 },
  design_life_years: 12,
};

const SAMPLE_DISCHARGE_RATES = {
  "1.75": { "60": 85, "180": 35 },
  "1.80": { "60": 78, "180": 32 },
};

describe("createBatteryTools", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should create 7 tool definitions", () => {
    expect(Object.keys(tools)).toHaveLength(7);
    expect(tools.searchBatteries).toBeDefined();
    expect(tools.getBatteryDetail).toBeDefined();
    expect(tools.compareBatteries).toBeDefined();
    expect(tools.listManufacturers).toBeDefined();
    expect(tools.recommendBatteries).toBeDefined();
    expect(tools.advancedBatterySearch).toBeDefined();
    expect(tools.normalizeBatteryTerm).toBeDefined();
  });

  it("should have descriptions on all tools", () => {
    for (const [name, t] of Object.entries(tools)) {
      expect((t as any).description, `${name} missing description`).toBeTruthy();
    }
  });

  it("should have Zod parameter schemas on all tools", () => {
    for (const [name, t] of Object.entries(tools)) {
      expect((t as any).inputSchema, `${name} missing inputSchema`).toBeDefined();
    }
  });
});

describe("searchBatteries tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return minimal battery summaries", async () => {
    mockSearchBatteries.mockResolvedValue({
      batteries: [SAMPLE_BATTERY],
      pagination: { page: 1, limit: 10, total: 1, total_pages: 1 },
    });

    const result = await tools.searchBatteries.execute!(
      { chemistry: "VRLA", limit: 10 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("batteries");
    expect(result).toHaveProperty("total", 1);

    const batteries = (result as any).batteries;
    expect(batteries).toHaveLength(1);

    // Verify minimal fields only (no dimensions, weight, dates)
    const b = batteries[0];
    expect(b).toHaveProperty("id", 1);
    expect(b).toHaveProperty("model_name", "EV12-100");
    expect(b).toHaveProperty("chemistry", "VRLA");
    expect(b).toHaveProperty("nominal_voltage", 12);
    expect(b).toHaveProperty("nominal_capacity_ah", 100);
    expect(b).toHaveProperty("manufacturer", "EverExceed");
    expect(b).not.toHaveProperty("dimensions");
    expect(b).not.toHaveProperty("weight_kg");
    expect(b).not.toHaveProperty("design_life_years");
    // EBATT-990: a basis-less summary carries no rating_note field at all.
    expect(b).not.toHaveProperty("rating_note");
  });

  it("should carry the exact rating_note for a 20-hour printed rating (EBATT-990)", async () => {
    const battery20h = {
      ...SAMPLE_BATTERY,
      model_name: "12-100G",
      rating_basis: { capacity_rate_hours: 20, end_cell_voltage: 1.75, capacity_ref_temp_c: 20 },
    };
    mockSearchBatteries.mockResolvedValue({
      batteries: [battery20h],
      pagination: { page: 1, limit: 10, total: 1, total_pages: 1 },
    });

    const result = await tools.searchBatteries.execute!(
      { chemistry: "VRLA", limit: 10 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).batteries[0].rating_note).toBe(
      "Rated 100 Ah at 20 h to 1.75 V/cell at 20 °C; compared on the printed rating, not a 10-hour rating.",
    );
  });

  it("should pass query params to searchBatteries", async () => {
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 5, total: 0, total_pages: 0 },
    });

    await tools.searchBatteries.execute!(
      { chemistry: "LiFePO4", minCapacity: 50, maxCapacity: 200, limit: 5 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(mockSearchBatteries).toHaveBeenCalledWith(mockDB, EBATT_VISIBILITY, expect.objectContaining({
      chemistry: "LiFePO4",
      min_capacity: 50,
      max_capacity: 200,
      limit: 5,
    }));
  });

  it("should pass both minVoltage and maxVoltage to searchBatteries query", async () => {
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 10, total: 0, total_pages: 0 },
    });

    await tools.searchBatteries.execute!(
      { minVoltage: 6, maxVoltage: 12, limit: 10 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(mockSearchBatteries).toHaveBeenCalledWith(mockDB, EBATT_VISIBILITY, expect.objectContaining({
      min_voltage: 6,
      max_voltage: 12,
    }));
  });

  it("should pass manufacturer as query text search", async () => {
    mockSearchBatteries.mockResolvedValue({
      batteries: [],
      pagination: { page: 1, limit: 10, total: 0, total_pages: 0 },
    });

    await tools.searchBatteries.execute!(
      { manufacturer: "EverExceed", limit: 10 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(mockSearchBatteries).toHaveBeenCalledWith(mockDB, EBATT_VISIBILITY, expect.objectContaining({
      query: "EverExceed",
    }));
  });

  it("should return error object on DB failure", async () => {
    mockSearchBatteries.mockRejectedValue(new Error("D1 connection failed"));

    const result = await tools.searchBatteries.execute!(
      { limit: 10 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error", "D1 connection failed");
  });
});

describe("getBatteryDetail tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return full battery with discharge rates", async () => {
    mockGetBatteryById.mockResolvedValue({
      battery: SAMPLE_BATTERY,
      discharge_rates: SAMPLE_DISCHARGE_RATES,
    });

    const result = await tools.getBatteryDetail.execute!(
      { id: 1 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("battery");
    expect(result).toHaveProperty("discharge_rates");
    expect((result as any).battery.model_name).toBe("EV12-100");
    expect((result as any).discharge_rates["1.75"]["60"]).toBe(85);
  });

  it("should return error when battery not found", async () => {
    mockGetBatteryById.mockResolvedValue(null);

    const result = await tools.getBatteryDetail.execute!(
      { id: 999 },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error");
    expect((result as any).error).toContain("999");
  });
});

describe("compareBatteries tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return multiple batteries for comparison", async () => {
    const battery2 = { ...SAMPLE_BATTERY, id: 2, model_name: "EV12-200", nominal_capacity_ah: 200 };
    mockGetBatteryById
      .mockResolvedValueOnce({ battery: SAMPLE_BATTERY, discharge_rates: SAMPLE_DISCHARGE_RATES })
      .mockResolvedValueOnce({ battery: battery2, discharge_rates: {} });

    const result = await tools.compareBatteries.execute!(
      { ids: [1, 2] },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).batteries).toHaveLength(2);
  });

  it("should report not-found IDs", async () => {
    mockGetBatteryById
      .mockResolvedValueOnce({ battery: SAMPLE_BATTERY, discharge_rates: {} })
      .mockResolvedValueOnce(null);

    const result = await tools.compareBatteries.execute!(
      { ids: [1, 999] },
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).batteries).toHaveLength(1);
    expect((result as any).notFound).toEqual([999]);
  });
});

describe("listManufacturers tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should return manufacturer list", async () => {
    mockGetManufacturers.mockResolvedValue([
      { id: 1, name: "EverExceed", country: "China", website_url: null },
    ]);

    const result = await tools.listManufacturers.execute!(
      {},
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect((result as any).manufacturers).toHaveLength(1);
    expect((result as any).manufacturers[0].name).toBe("EverExceed");
  });

  it("should return error on DB failure", async () => {
    mockGetManufacturers.mockRejectedValue(new Error("Query timeout"));

    const result = await tools.listManufacturers.execute!(
      {},
      { toolCallId: "test", messages: [], abortSignal: undefined as any },
    );

    expect(result).toHaveProperty("error", "Query timeout");
  });
});
