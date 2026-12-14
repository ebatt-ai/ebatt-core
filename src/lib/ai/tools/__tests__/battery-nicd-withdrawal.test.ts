/**
 * EBATT-992 Sprint 3 — the three battery Assistant tools answer a NiCd request
 * with the no-catalogue note before touching the cache, visibility or D1, and
 * their descriptions say NiCd is no longer offered.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("server-only", () => ({}));

// The calculation engine is imported transitively; the NiCd path must not reach it.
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
vi.mock("@/lib/batteries/selection-engine", async () => {
  const actual = await vi.importActual("@/lib/batteries/selection-engine");
  return {
    ...actual,
    selectBatteries: (...args: unknown[]) => mockSelectBatteries(...args),
  };
});

const mockGetCached = vi.fn();
const mockGenerateCacheKey = vi.fn();
const mockGetCatalogVersion = vi.fn();
vi.mock("@/lib/ai/cache", () => ({
  getCached: (...args: unknown[]) => mockGetCached(...args),
  generateCacheKey: (...args: unknown[]) => mockGenerateCacheKey(...args),
  getCatalogVersion: (...args: unknown[]) => mockGetCatalogVersion(...args),
  CACHE_TTL: {
    BATTERY_SEARCH: 3600,
    BATTERY_DETAIL: 3600,
    COMPARE_BATTERIES: 3600,
    MANUFACTURERS: 86400,
    CALCULATION: 300,
  },
}));

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import {
  createBatteryTools,
  NICD_NOT_OFFERED,
} from "@/lib/ai/tools/battery-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = {
  prepare: vi.fn(() => {
    throw new Error("D1 must not be touched for a NiCd request");
  }),
} as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

const toolContext = { toolCallId: "test", messages: [] };

const ZERO_METADATA = {
  candidatesEvaluated: 0,
  candidatesFiltered: 0,
  processingTimeMs: 0,
};

describe("battery tools — NiCd is no longer offered (EBATT-992)", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should answer searchBatteries with the note and touch nothing", async () => {
    const result = await tools.searchBatteries.execute!(
      { chemistry: "NiCd", limit: 5 },
      toolContext,
    );

    expect(result).toEqual({ batteries: [], total: 0, note: NICD_NOT_OFFERED });
    expect(mockGetCatalogVersion).not.toHaveBeenCalled();
    expect(mockGetCached).not.toHaveBeenCalled();
    expect(mockGenerateCacheKey).not.toHaveBeenCalled();
    expect(mockSearchBatteries).not.toHaveBeenCalled();
    expect(mockSelectBatteries).not.toHaveBeenCalled();
    expect(mockDB.prepare).not.toHaveBeenCalled();
  });

  it("should answer advancedBatterySearch with the note and zero counts, touching nothing", async () => {
    const result = await tools.advancedBatterySearch.execute!(
      { systemVoltage: 48, chemistry: "NiCd", minCapacityAh: 100, backupTimeMinutes: 60, maxResults: 5 },
      toolContext,
    );

    expect(result).toEqual({
      recommendation: null,
      alternatives: [],
      note: NICD_NOT_OFFERED,
      metadata: ZERO_METADATA,
    });
    expect(mockGetCatalogVersion).not.toHaveBeenCalled();
    expect(mockGetCached).not.toHaveBeenCalled();
    expect(mockGenerateCacheKey).not.toHaveBeenCalled();
    expect(mockSelectBatteries).not.toHaveBeenCalled();
    expect(mockDB.prepare).not.toHaveBeenCalled();
  });

  it("should answer recommendBatteries with the note and zero counts, touching nothing", async () => {
    const result = await tools.recommendBatteries.execute!(
      { requiredCapacityAh: 100, systemVoltage: 48, chemistry: "NiCd", dischargeTimeMinutes: 60, maxResults: 5 },
      toolContext,
    );

    expect(result).toEqual({
      recommendation: null,
      alternatives: [],
      note: NICD_NOT_OFFERED,
      metadata: ZERO_METADATA,
    });
    expect(mockGetCatalogVersion).not.toHaveBeenCalled();
    expect(mockGetCached).not.toHaveBeenCalled();
    expect(mockGenerateCacheKey).not.toHaveBeenCalled();
    expect(mockSelectBatteries).not.toHaveBeenCalled();
    expect(mockDB.prepare).not.toHaveBeenCalled();
  });

  it("should say NiCd is no longer offered in all three chemistry descriptions", async () => {
    for (const name of ["searchBatteries", "advancedBatterySearch", "recommendBatteries"] as const) {
      const schema = tools[name].inputSchema as unknown as {
        shape: { chemistry: { description?: string } };
      };
      expect(schema.shape.chemistry.description).toContain(
        "NiCd is no longer offered in the catalogue.",
      );
    }
  });
});
