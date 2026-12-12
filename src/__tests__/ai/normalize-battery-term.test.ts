/**
 * Tests for normalizeBatteryTerm AI tool execute function.
 * EBATT-006D Sprint 1.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", async () => {
  const actual = await vi.importActual("@/lib/batteries/selection-engine");
  return {
    ...actual,
    selectBatteries: vi.fn(),
  };
});

vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300 },
}));

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

const toolContext = { toolCallId: "test", messages: [], abortSignal: undefined as any };

describe("normalizeBatteryTerm tool", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("should resolve 'agm' to VRLA with related chemistry terms", async () => {
    const result = await tools.normalizeBatteryTerm.execute!(
      { term: "agm" },
      toolContext,
    );

    const data = result as any;
    expect(data.result.matched).toBe(true);
    expect(data.result.canonical).toBe("VRLA");
    expect(data.result.category).toBe("chemistry");
    expect(data.result.mapTo.value).toBe("VRLA");
    expect(data.relatedTerms).toBeDefined();
    expect(data.relatedTerms.length).toBeGreaterThan(0);
    // Related terms should be other chemistry terms (not VRLA itself)
    const relatedCanonicals = data.relatedTerms.map((t: any) => t.canonical);
    expect(relatedCanonicals).not.toContain("VRLA");
  });

  it("should resolve 'data center' to UPS with related application terms", async () => {
    const result = await tools.normalizeBatteryTerm.execute!(
      { term: "data center" },
      toolContext,
    );

    const data = result as any;
    expect(data.result.matched).toBe(true);
    expect(data.result.canonical).toBe("UPS");
    expect(data.result.category).toBe("application");
  });

  it("should return suggestions for unmatched terms", async () => {
    const result = await tools.normalizeBatteryTerm.execute!(
      { term: "quantum" },
      toolContext,
    );

    const data = result as any;
    expect(data.result.matched).toBe(false);
    expect(data.relatedTerms).toBeDefined();
  });

  it("should handle empty result gracefully", async () => {
    const result = await tools.normalizeBatteryTerm.execute!(
      { term: "xyznotaword123" },
      toolContext,
    );

    const data = result as any;
    expect(data.result.matched).toBe(false);
    expect(data.result.canonical).toBe("");
  });

  it("should resolve 'ieee 485' as compliance term", async () => {
    const result = await tools.normalizeBatteryTerm.execute!(
      { term: "ieee 485" },
      toolContext,
    );

    const data = result as any;
    expect(data.result.matched).toBe(true);
    expect(data.result.canonical).toBe("IEEE 485");
    expect(data.result.category).toBe("compliance");
  });
});
