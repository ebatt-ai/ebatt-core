/**
 * ADR-0009's negative guard, landed by EBATT-509 (plan item P02) rather than by
 * P06, the item that will introduce the design-life constraint.
 *
 * WHY HERE AND NOT THERE: a guard shipping in the same commit as the capability
 * it constrains is written to agree with whatever that commit produced. Landing
 * it four items earlier is what makes it a guard rather than a description. It
 * passes trivially today and must keep passing.
 *
 * WHY IT MATTERS: `extractKeyParameters` merges extracted params WHOLESALE into
 * the AI preamble (`project-context.ts:216-256`) and `suggestProjectTemplate`
 * surfaces a 20-year substation default (`project-template-tools.ts:20-54`,
 * `project-documents/templates/substation.ts`). A model-supplied design-life
 * minimum would therefore exclude every 10-12 year range and ship the original
 * complaint back as a feature.
 *
 * SCOPE: this test READS the tool schemas. It edits nothing under
 * `src/lib/ai/tools/` — plan item P06's brief says any spec editing that
 * directory has left the plan's surface, and that holds for this one too.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { z } from "zod";

// EBATT-BUGFIX-1531: battery reads resolve the tenant's catalog_scope; answer it without D1.
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenantById: vi.fn(async (id: string) => ({ id, catalogScope: "tenant_plus_global" })),
}));

vi.mock("server-only", () => ({}));

vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
  getBatteries: vi.fn(),
}));

const mockSelectBatteries = vi.fn();
vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: (...args: unknown[]) => mockSelectBatteries(...args),
  getWeightsForContext: vi.fn(),
  computeConfiguration: vi.fn(),
  calculateCapacityFitScore: vi.fn(),
}));

vi.mock("@/lib/user-batteries/queries", () => ({
  getUserBatteries: vi.fn().mockResolvedValue([]),
}));

// Cache passthrough (fetcher always called).
vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  getCatalogVersion: async () => 0,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300 },
}));

vi.mock("ai", () => ({
  tool: (t: unknown) => t,
  generateObject: vi.fn(),
}));

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import { effectInner } from "@/lib/ai/tools/tool-ownership-registry";

const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: {} as AIEnv["DB"] };

const DESIGN_LIFE_PATTERN = /design[_-]?life|designlife/i;

/**
 * Every declared key of a zod schema, dotted, recursing through the wrappers a
 * tool parameter can hide behind. `z.record(...)` declares no keys — that is the
 * hole G4 closes behaviourally. Leaf types return [].
 */
function declaredKeys(schema: unknown, prefix = ""): string[] {
  if (schema instanceof z.ZodObject) {
    return Object.entries(schema.shape as Record<string, unknown>).flatMap(([k, v]) => [
      `${prefix}${k}`,
      ...declaredKeys(v, `${prefix}${k}.`),
    ]);
  }
  if (schema instanceof z.ZodOptional || schema instanceof z.ZodNullable) {
    return declaredKeys(schema.unwrap(), prefix);
  }
  if (schema instanceof z.ZodDefault) return declaredKeys(schema._def.innerType, prefix);
  const inner = effectInner(schema);
  if (inner !== undefined) return declaredKeys(inner, prefix);
  if (schema instanceof z.ZodArray) return declaredKeys(schema.element, `${prefix}[].`);
  if (schema instanceof z.ZodUnion) {
    return (schema.options as unknown[]).flatMap((o) => declaredKeys(o, prefix));
  }
  return [];
}

/** `toolName.key` for every declared key that looks like a design-life parameter. */
function designLifeKeys(tools: Record<string, { inputSchema: unknown }>): string[] {
  return Object.entries(tools).flatMap(([name, t]) =>
    declaredKeys(t.inputSchema)
      .filter((k) => DESIGN_LIFE_PATTERN.test(k))
      .map((k) => `${name}.${k}`),
  );
}

/** Every key of a value, recursing through plain objects and arrays. */
function deepKeys(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(deepKeys);
  if (value === null || typeof value !== "object") return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([k, v]) => [k, ...deepKeys(v)]);
}

const opts = { toolCallId: "test", messages: [], abortSignal: undefined as unknown as AbortSignal };

describe("EBATT-509 — design life is not a model-callable parameter (ADR-0009)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("G1 — should declare no design-life parameter on any battery tool, at any depth", () => {
    expect(designLifeKeys(createBatteryTools(mockEnv, testActor()))).toEqual([]);
  });

  it("G2 — should declare no design-life parameter on any recommendation tool", () => {
    expect(designLifeKeys(createRecommendationTools(mockEnv, testActor("u1")))).toEqual([]);
  });

  it("G3 — the walker should find keys that are known to be present (non-vacuity)", () => {
    const batteryTools = createBatteryTools(mockEnv, testActor());
    const recommendationTools = createRecommendationTools(mockEnv, testActor("u1"));
    // Load-bearing: a walker that silently returns [] would pass G1/G2 forever.
    expect(Object.keys(batteryTools)).toHaveLength(7);
    expect(Object.keys(recommendationTools)).toHaveLength(1);
    expect(declaredKeys(batteryTools.searchBatteries.inputSchema)).toContain("chemistry");
    const recKeys = declaredKeys(recommendationTools.recommendProjectBatteries.inputSchema);
    expect(recKeys).toEqual(expect.arrayContaining(["requirements", "includeUserBatteries", "maxResults"]));
  });

  it("G3b — the walker should recurse through optional, default, array and nested objects", () => {
    const synthetic = z.object({
      outer: z.object({ designLifeYears: z.number() }).optional(),
      list: z.array(z.object({ design_life: z.number() })).default([]),
    });
    const keys = declaredKeys(synthetic);
    expect(keys).toEqual(expect.arrayContaining(["outer.designLifeYears", "list.[].design_life"]));
    expect(keys.filter((k) => DESIGN_LIFE_PATTERN.test(k))).toEqual([
      "outer.designLifeYears",
      "list.[].design_life",
    ]);
  });

  it("G3c — the pattern should match the spellings a design-life parameter would use", () => {
    for (const k of ["designLife", "design_life", "design-life", "minDesignLifeYears", "DESIGNLIFE"]) {
      expect(DESIGN_LIFE_PATTERN.test(k), k).toBe(true);
    }
    for (const k of ["chemistry", "maxResults", "dischargeTimeMinutes"]) {
      expect(DESIGN_LIFE_PATTERN.test(k), k).toBe(false);
    }
  });

  it("G4 — a design-life key in `requirements` should not reach the selection input (behavioural)", async () => {
    mockSelectBatteries.mockResolvedValue({
      recommendation: null,
      alternatives: [],
      excluded: [],
      metadata: {
        criteriaUsed: { requiredCapacityAh: 400, systemVoltage: 48, chemistry: "VRLA", dischargeTimeMinutes: 240, maxResults: 5 },
        candidatesEvaluated: 0,
        candidatesFiltered: 0,
        processingTimeMs: 1,
        voltageConfigurationsConsidered: [],
      },
    });
    const { recommendProjectBatteries } = createRecommendationTools(mockEnv, testActor("u1"));

    const result = await recommendProjectBatteries.execute!(
      {
        requirements: {
          dcVoltage: 48,
          chemistryPreference: "VRLA",
          requiredCapacityAh: 400,
          backupDuration: { hours: 4, minutes: 0 },
          designLifeYears: 20,
          design_life_years: 20,
          minDesignLife: 20,
        },
        includeUserBatteries: false,
        maxResults: 5,
      },
      opts,
    );

    // execute catches and returns `{ error }`, so without these two assertions
    // the key check below could pass on a call that never happened.
    expect(result).not.toHaveProperty("error");
    expect(mockSelectBatteries).toHaveBeenCalledTimes(1);
    const selectionInput = mockSelectBatteries.mock.calls[0][2];
    expect(selectionInput).toMatchObject({ systemVoltage: 48 });
    expect(deepKeys(selectionInput).filter((k) => DESIGN_LIFE_PATTERN.test(k))).toEqual([]);
  });
});
