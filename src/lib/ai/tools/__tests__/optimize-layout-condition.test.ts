/**
 * Tests for the optimizeLayout `condition` input (EBATT-811 Sprint 3).
 * The Condition is accepted by the tool schema and forwarded to the layout engine only when
 * supplied, so an omitted Condition keeps the call's existing shape.
 */
import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

// Mock calculation engine (imported transitively via tool registry)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

// Mock battery queries (imported transitively via battery-tools)
vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
}));

// Mock cache — passthrough
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock ai tool helper
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
}));

// Mock the optimize engine so the forwarded input can be inspected.
vi.mock("@/lib/spatial/layout-optimizer", () => ({
  optimizeLayout: vi.fn(() => ({
    candidates: [],
    roomAnalysis: {
      recommendedArrangement: "LINEAR",
      usableArea: 1,
      maxBatteryCount: 1,
    },
    bestCandidate: null,
  })),
}));

import { optimizeLayout } from "@/lib/spatial/layout-optimizer";
import { createSpatialTools } from "@/lib/ai/tools/spatial-tools";
import type { AIEnv } from "@/lib/ai/provider";

const mockOptimizeLayout = vi.mocked(optimizeLayout);
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: { prepare: vi.fn() } as unknown as AIEnv["DB"] };

interface SchemaLike {
  safeParse: (v: unknown) => { success: boolean };
}
interface OptimizeLayoutToolLike {
  inputSchema: SchemaLike;
  execute: (params: Record<string, unknown>, opts: unknown) => Promise<unknown>;
}

const base = {
  room: { length: 6, width: 4, height: 3, obstacles: [] },
  batteryWidth: 0.6,
  batteryDepth: 0.4,
  batteryHeight: 0.2,
  batteryCount: 10,
  systemVoltage: 480,
};
const opts = { toolCallId: "t1", messages: [] };

describe("optimizeLayout condition input (EBATT-811 S3)", () => {
  const optimizeLayoutTool = createSpatialTools(mockEnv).optimizeLayout as unknown as OptimizeLayoutToolLike;

  it.each([
    ["omitted", base],
    ["Condition 1", { ...base, condition: 1 }],
    ["Condition 2", { ...base, condition: 2 }],
    ["Condition 3", { ...base, condition: 3 }],
  ])("should accept the input with the condition %s", (_label, input) => {
    expect(optimizeLayoutTool.inputSchema.safeParse(input).success).toBe(true);
  });

  it("should reject Condition 4", () => {
    expect(optimizeLayoutTool.inputSchema.safeParse({ ...base, condition: 4 }).success).toBe(false);
  });

  it("should forward the condition to the layout optimizer engine", async () => {
    mockOptimizeLayout.mockClear();
    await optimizeLayoutTool.execute({ ...base, condition: 2 }, opts);
    expect(mockOptimizeLayout).toHaveBeenCalledTimes(1);
    expect(mockOptimizeLayout.mock.calls[0][0].condition).toBe(2);
  });

  it("should keep the absent-condition call shape unchanged", async () => {
    mockOptimizeLayout.mockClear();
    await optimizeLayoutTool.execute(base, opts);
    expect(mockOptimizeLayout).toHaveBeenCalledTimes(1);
    expect("condition" in mockOptimizeLayout.mock.calls[0][0]).toBe(false);
  });
});
