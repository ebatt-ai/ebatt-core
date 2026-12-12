/**
 * EBATT-443 Sprint 3 — the AI tool descriptions stop steering to 1.75.
 *
 * Sprint 1 moved the selection engine's per-chemistry default end voltage onto
 * ADR-019's adjudicated table (DEFAULT_EODV_VPC, VRLA 1.85). The AI tool
 * descriptions were still written against the old table, so the model was being
 * told a default the code no longer had.
 *
 * The three-way split these tests pin (plan §3):
 *
 *  - Class A — `recommendBatteries.endVoltagePerCell` is `.optional()`, so its
 *    description is a claim about the engine's default. It must name the
 *    adjudicated value, and must derive it rather than hardcode it.
 *  - Class B — `getDischargeRate.endVoltageVpc` and the datasheet extraction
 *    prompt describe published catalogue columns. 1.75 is a real, correct value
 *    there and must survive any future blanket-replace sweep.
 *  - Class C — recommendation-tools.ts imported DEFAULT_END_VOLTAGE and never
 *    used it.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

// Mock server-only
vi.mock("server-only", () => ({}));

// Mock the calculation engine (imported transitively by calculation-tools)
vi.mock("@/lib/calculations/server/engine-ieee485", () => ({
  calculateIEEE485BatterySize: vi.fn(),
}));

vi.mock("@/lib/batteries/queries", () => ({
  searchBatteries: vi.fn(),
  getBatteryById: vi.fn(),
  getManufacturers: vi.fn(),
}));

vi.mock("@/lib/batteries/selection-engine", () => ({
  selectBatteries: vi.fn(),
  getWeightsForContext: vi.fn(),
}));

vi.mock("@/lib/ai/cache", () => ({
  getCached: async (_kv: unknown, _key: string, _ttl: number, fetcher: () => Promise<unknown>) => fetcher(),
  generateCacheKey: (name: string, params: unknown) => `test:${name}:${JSON.stringify(params)}`,
  getCatalogVersion: async () => 0,
  CACHE_TTL: { BATTERY_SEARCH: 3600, BATTERY_DETAIL: 3600, COMPARE_BATTERIES: 3600, MANUFACTURERS: 86400, CALCULATION: 300, DISCHARGE_RATE: 3600 },
}));

// Mock the ai helpers. `tool()` is identity so the returned object exposes the
// raw Zod inputSchema; datasheet-tools imports generateObject at module load.
vi.mock("ai", () => ({
  tool: (t: unknown) => t,
  generateObject: vi.fn(),
}));

import { createBatteryTools } from "@/lib/ai/tools/battery-tools";
import { createCalculationTools } from "@/lib/ai/tools/calculation-tools";
import { buildExtractionPrompt } from "@/lib/ai/tools/datasheet-tools";
import { DEFAULT_END_VOLTAGE } from "@/lib/batteries/selection-schemas";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

const mockDB = { prepare: vi.fn() } as unknown as AIEnv["DB"];
const mockEnv: AIEnv = { ANTHROPIC_API_KEY: "test-key", DB: mockDB };

/** Read a parameter's `.describe()` text off a factory-returned tool. */
function paramDescription(t: unknown, param: string): string {
  const schema = (t as { inputSchema?: { shape?: Record<string, { description?: string }> } }).inputSchema;
  const description = schema?.shape?.[param]?.description;
  expect(description, `no description reachable for parameter "${param}"`).toBeTypeOf("string");
  return description as string;
}

describe("EBATT-443 Class A: recommendBatteries.endVoltagePerCell states the adjudicated default", () => {
  let tools: ReturnType<typeof createBatteryTools>;

  beforeEach(() => {
    vi.clearAllMocks();
    tools = createBatteryTools(mockEnv, testActor());
  });

  it("names the value computed from DEFAULT_END_VOLTAGE.VRLA, not a hardcoded literal", () => {
    // Computed from the import on purpose: if ADR-019's adjudicated table ever
    // moves, this assertion moves with it instead of silently going stale.
    const description = paramDescription(tools.recommendBatteries, "endVoltagePerCell");
    expect(description).toContain(String(DEFAULT_END_VOLTAGE.VRLA));
  });

  it("no longer asserts the pre-Sprint-1 default of 1.75", () => {
    // The falsifier. Without this leg the test above would also pass on a string
    // that merely mentioned both numbers.
    const description = paramDescription(tools.recommendBatteries, "endVoltagePerCell");
    expect(description).not.toContain("1.75");
  });

  it("still describes the parameter as having a default", () => {
    // Guards against a "fix" that deletes the default sentence instead of
    // correcting it — the parameter really is optional and really does default.
    const description = paramDescription(tools.recommendBatteries, "endVoltagePerCell");
    expect(description.toLowerCase()).toContain("default");
  });
});

describe("EBATT-443 Class B: catalogue-column descriptions keep 1.75 and disclaim a default", () => {
  it("getDischargeRate.endVoltageVpc keeps 1.75 and states it has no default", () => {
    // endVoltageVpc is a required z.number() used verbatim as a key into the
    // battery's published discharge_rates map. Sweeping 1.75 out of here would
    // make the lookup miss on every datasheet publishing a 1.75 column.
    const tools = createCalculationTools(mockEnv, testActor());
    const description = paramDescription(tools.getDischargeRate, "endVoltageVpc");
    expect(description).toContain("1.75");
    expect(description).toContain("no default");
  });

  it("the datasheet extraction prompt keeps 1.75 and forbids assuming a default", () => {
    const prompt = buildExtractionPrompt({ manufacturer_name: "Test" });
    expect(prompt).toContain("1.75");
    expect(prompt).toContain("Never assume a default");
  });
});

describe("EBATT-443 Class C: recommendation-tools.ts no longer imports DEFAULT_END_VOLTAGE", () => {
  it("has no reference to the symbol", () => {
    // A source-text assertion is justified here and only here: an unused import
    // has no runtime signature to observe. `tsc --noEmit` is the companion proof
    // that the import was genuinely dead.
    const source = readFileSync(
      new URL("../../lib/ai/tools/recommendation-tools.ts", import.meta.url),
      "utf-8",
    );
    expect(source).not.toContain("DEFAULT_END_VOLTAGE");
  });
});
