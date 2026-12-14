/**
 * AI Battery Recommendation tool tests (EBATT-049 Sprint 3).
 * Tests chemistry mapping, user battery scoring, project type mapping,
 * tool creation, card helpers, system prompt content, and ToolResultCard routing.
 */
import { describe, it, expect, vi } from "vitest";

// EBATT-936: recommendation-tools now imports the readiness module chain, which imports
// "server-only"; stub it exactly as the readiness suites do.
vi.mock("server-only", () => ({}));

import { BATTERY_ASSISTANT_PROMPT } from "../lib/ai/system-prompts";
import {
  mapChemistryToEnum,
  scoreUserBattery,
  mapProjectTypeToApplication,
  createRecommendationTools,
} from "../lib/ai/tools/recommendation-tools";
import type { AIEnv } from "../lib/ai/provider";
import {
  formatSelectionMessage,
  getSourceBadgeClasses,
  getSourceLabel,
} from "../components/ai/cards/recommendation-cards";
import { TOOL_DISPLAY_NAMES } from "../components/ai/ToolResultCard";
import type { UserBatteryRow } from "../lib/user-batteries/schemas";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";
import { TOOL_DATA_FAILURE_SENTENCE } from "@/lib/ai/tool-failure";

function createMockEnv(): AIEnv {
  return {
    ANTHROPIC_API_KEY: "test-key",
    DB: {
      prepare: vi.fn(),
      batch: vi.fn(),
      dump: vi.fn(),
      exec: vi.fn(),
    } as unknown as AIEnv["DB"],
  };
}

/** EBATT-983: a data layer that throws an APICallError-shaped object on first use. */
function createThrowingDb(): AIEnv["DB"] {
  const throwOnPrepare = (): never => {
    throw Object.assign(new Error("invalid x-api-key"), { statusCode: 401 });
  };
  return {
    prepare: vi.fn(throwOnPrepare),
    batch: vi.fn(),
    dump: vi.fn(),
    exec: vi.fn(),
  } as unknown as AIEnv["DB"];
}

function createMockUserBattery(overrides: Partial<UserBatteryRow> = {}): UserBatteryRow {
  return {
    id: "ub-001",
    user_id: "user-1",
    source_extraction_id: null,
    manufacturer: "TestMfr",
    model_name: "TestBat-100",
    product_range: null,
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    weight_kg: 30,
    length_mm: 300,
    width_mm: 175,
    height_mm: 225,
    design_life_years: 10,
    datasheet_r2_key: null,
    created_at: Date.now(),
    updated_at: Date.now(),
    ...overrides,
  };
}

// --- Chemistry Mapping Tests ---

describe("mapChemistryToEnum", () => {
  it("maps VRLA variants", () => {
    expect(mapChemistryToEnum("VRLA")).toBe("VRLA");
    expect(mapChemistryToEnum("vrla")).toBe("VRLA");
    expect(mapChemistryToEnum("AGM")).toBe("VRLA");
    expect(mapChemistryToEnum("agm")).toBe("VRLA");
    expect(mapChemistryToEnum("Gel")).toBe("VRLA");
    expect(mapChemistryToEnum("sealed lead acid")).toBe("VRLA");
    expect(mapChemistryToEnum("Sealed Lead-Acid")).toBe("VRLA");
    expect(mapChemistryToEnum("valve regulated")).toBe("VRLA");
  });

  it("maps VLA variants", () => {
    expect(mapChemistryToEnum("VLA")).toBe("VLA");
    expect(mapChemistryToEnum("vla")).toBe("VLA");
    expect(mapChemistryToEnum("flooded")).toBe("VLA");
    expect(mapChemistryToEnum("vented lead acid")).toBe("VLA");
  });

  it("maps LiFePO4 variants", () => {
    expect(mapChemistryToEnum("LiFePO4")).toBe("LiFePO4");
    expect(mapChemistryToEnum("lifepo4")).toBe("LiFePO4");
    expect(mapChemistryToEnum("LFP")).toBe("LiFePO4");
    expect(mapChemistryToEnum("lithium iron phosphate")).toBe("LiFePO4");
    expect(mapChemistryToEnum("lithium")).toBe("LiFePO4");
    expect(mapChemistryToEnum("li-ion")).toBe("LiFePO4");
  });

  it("maps NiCd variants", () => {
    expect(mapChemistryToEnum("NiCd")).toBe("NiCd");
    expect(mapChemistryToEnum("nicd")).toBe("NiCd");
    expect(mapChemistryToEnum("nickel cadmium")).toBe("NiCd");
    expect(mapChemistryToEnum("nicad")).toBe("NiCd");
  });

  it("returns null for unknown chemistry", () => {
    expect(mapChemistryToEnum("unknown")).toBeNull();
    expect(mapChemistryToEnum("")).toBeNull();
    expect(mapChemistryToEnum("NMC")).toBeNull();
    expect(mapChemistryToEnum("sodium-ion")).toBeNull();
  });

  it("handles whitespace", () => {
    expect(mapChemistryToEnum("  VRLA  ")).toBe("VRLA");
    expect(mapChemistryToEnum(" agm ")).toBe("VRLA");
  });
});

// --- User Battery Scoring Tests ---

describe("scoreUserBattery", () => {
  it("scores a battery with perfect voltage compatibility", () => {
    const battery = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 100 });
    const result = scoreUserBattery(battery, 48, 100);

    expect(result.score).toBeGreaterThan(0);
    expect(result.config.cellsInSeries).toBe(4); // 48V / 12V = 4
    expect(result.config.stringsInParallel).toBe(1); // 100Ah / 100Ah = 1
    expect(result.config.totalUnits).toBe(4);
  });

  it("returns config for multiple parallel strings when undersized", () => {
    const battery = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 50 });
    const result = scoreUserBattery(battery, 48, 100);

    expect(result.config.stringsInParallel).toBe(2); // 100Ah / 50Ah = 2
    expect(result.config.totalUnits).toBe(8); // 4 series * 2 parallel
  });

  it("scores higher for batteries with 10-30% capacity margin", () => {
    // Battery providing 10-30% margin
    const goodFit = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 120 });
    const goodResult = scoreUserBattery(goodFit, 48, 100);

    // Battery providing exactly 100% (0% margin)
    const exactFit = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 100 });
    const exactResult = scoreUserBattery(exactFit, 48, 100);

    expect(goodResult.score).toBeGreaterThan(exactResult.score);
  });

  it("includes voltage match in composite score", () => {
    // Perfect voltage match (48 / 12 = 4 exactly)
    const compatible = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 100 });
    const result = scoreUserBattery(compatible, 48, 100);

    // Score should include voltage match component (40% weight)
    expect(result.score).toBeGreaterThanOrEqual(40);
  });

  it("handles 2V cells for 125V system", () => {
    const battery = createMockUserBattery({ nominal_voltage: 2, nominal_capacity_ah: 200 });
    const result = scoreUserBattery(battery, 125, 200);

    // 125V / 2V = 62.5 — not exactly divisible
    // Ratio 62.5, Math.round = 63, diff = 0.5 > 0.01 — NOT compatible
    // This should give 0 voltage match
    expect(result.config.cellsInSeries).toBe(63);
  });
});

// --- Project Type Mapping Tests ---

describe("mapProjectTypeToApplication", () => {
  it("maps standard project types", () => {
    expect(mapProjectTypeToApplication("substation")).toBe("substation");
    expect(mapProjectTypeToApplication("telecom")).toBe("telecom");
    expect(mapProjectTypeToApplication("ups")).toBe("ups");
    expect(mapProjectTypeToApplication("industrial")).toBe("industrial");
    expect(mapProjectTypeToApplication("renewable")).toBe("renewable");
  });

  it("maps data_center to ups", () => {
    expect(mapProjectTypeToApplication("data_center")).toBe("ups");
  });

  it("returns undefined for unknown types", () => {
    expect(mapProjectTypeToApplication("other")).toBeUndefined();
    expect(mapProjectTypeToApplication("residential")).toBeUndefined();
  });
});

// --- Tool Creation Tests ---

describe("createRecommendationTools", () => {
  it("returns object with recommendProjectBatteries tool", () => {
    const env = createMockEnv();
    const tools = createRecommendationTools(env, testActor("user-1"));

    expect(tools).toHaveProperty("recommendProjectBatteries");
    expect(typeof tools.recommendProjectBatteries).toBe("object");
  });

  it("tool has description", () => {
    const env = createMockEnv();
    const tools = createRecommendationTools(env, testActor("user-1"));
    const toolDef = tools.recommendProjectBatteries as unknown as { description: string };

    expect(toolDef.description).toContain("Recommend batteries");
    expect(toolDef.description).toContain("project");
  });

  // EBATT-983: a data failure returns eBatt's data sentence, never the caught text.
  it("returns the data sentence and logs data_operation when the data layer throws", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const tools = createRecommendationTools(
        { ANTHROPIC_API_KEY: "test-key", DB: createThrowingDb() },
        testActor("user-1"),
      );
      const result = await tools.recommendProjectBatteries.execute!(
        {
          requirements: {
            requiredCapacityAh: 400,
            dcVoltage: 48,
            chemistryPreference: "VRLA",
            backupDuration: { hours: 4, minutes: 0 },
          },
          includeUserBatteries: false,
          maxResults: 5,
        },
        { toolCallId: "ra983h", messages: [] },
      );

      const serialized = JSON.stringify(result);
      expect(result).toEqual({ error: TOOL_DATA_FAILURE_SENTENCE });
      expect(serialized).not.toContain("x-api-key");
      const lines = spy.mock.calls.map(([line]) => JSON.parse(String(line)) as Record<string, unknown>);
      expect(lines).toContainEqual({
        event: "ai_tool_error",
        tool: "recommendProjectBatteries",
        kind: "data",
        code: "data_operation",
        detail: "invalid x-api-key",
      });
    } finally {
      spy.mockRestore();
    }
  });
});

// --- Card Helper Tests ---

describe("formatSelectionMessage", () => {
  it("formats catalog battery selection", () => {
    const msg = formatSelectionMessage("EverExceed 12EV100", "catalog", 42);
    expect(msg).toBe("Selected battery: EverExceed 12EV100 (catalog) — ID: 42");
  });

  it("formats user battery selection", () => {
    const msg = formatSelectionMessage("My Custom Battery", "user", "ub-001");
    expect(msg).toBe("Selected battery: My Custom Battery (user) — ID: ub-001");
  });
});

describe("getSourceBadgeClasses", () => {
  it("returns blue classes for catalog", () => {
    const classes = getSourceBadgeClasses("catalog");
    expect(classes).toContain("--rim");
  });

  it("returns purple classes for user", () => {
    const classes = getSourceBadgeClasses("user");
    expect(classes).toContain("--ink-2");
  });
});

describe("getSourceLabel", () => {
  it("returns Catalog for catalog source", () => {
    expect(getSourceLabel("catalog")).toBe("Catalog");
  });

  it("returns Your Battery for user source", () => {
    expect(getSourceLabel("user")).toBe("Your Battery");
  });
});

// --- System Prompt Tests ---

describe("system prompt", () => {
  it("includes recommendProjectBatteries guidance", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("recommendProjectBatteries");
  });

  it("includes battery recommendations section", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Battery Recommendations");
  });

  it("includes guidance on when to invoke", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("analyzeProjectSpec");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("clarifying questions");
  });

  it("mentions Select This Battery button", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Select This Battery");
  });
});

// --- ToolResultCard Routing Tests ---

describe("ToolResultCard routing", () => {
  it("has display name for recommendProjectBatteries", () => {
    expect(TOOL_DISPLAY_NAMES).toHaveProperty("recommendProjectBatteries");
    expect(TOOL_DISPLAY_NAMES.recommendProjectBatteries).toBe("Recommending batteries for project");
  });
});

// --- Output Shape Validation Tests ---

describe("recommendation output shape", () => {
  const mockOutput = {
    recommendations: [
      {
        batteryId: 1,
        source: "catalog" as const,
        modelName: "EverExceed 12EV100",
        manufacturer: "EverExceed",
        chemistry: "VRLA",
        nominalVoltage: 12,
        capacityAh: 100,
        score: { composite: 85.5, capacityFit: 90, voltageMatch: 100 },
        configuration: { cellsInSeries: 10, stringsInParallel: 1, totalUnits: 10 },
        rationale: "Excellent capacity match with single string configuration.",
        warnings: [],
        rank: 1,
      },
      {
        batteryId: "ub-001",
        source: "user" as const,
        modelName: "Custom Battery",
        manufacturer: null,
        chemistry: "LiFePO4",
        nominalVoltage: 3.2,
        capacityAh: 200,
        score: { composite: 72.3, capacityFit: 80, voltageMatch: 100 },
        configuration: { cellsInSeries: 38, stringsInParallel: 1, totalUnits: 38 },
        rationale: "Compatible voltage with good capacity margin.",
        warnings: ["Chemistry mismatch: project prefers VRLA, battery is LiFePO4"],
        rank: 2,
      },
    ],
    totalCatalogEvaluated: 42,
    totalUserEvaluated: 3,
    message: "Found 2 battery recommendations for your 125V DC VRLA system.",
  };

  it("has recommendations array", () => {
    expect(Array.isArray(mockOutput.recommendations)).toBe(true);
    expect(mockOutput.recommendations.length).toBe(2);
  });

  it("each recommendation has required fields", () => {
    for (const rec of mockOutput.recommendations) {
      expect(rec).toHaveProperty("batteryId");
      expect(rec).toHaveProperty("source");
      expect(rec).toHaveProperty("modelName");
      expect(rec).toHaveProperty("chemistry");
      expect(rec).toHaveProperty("nominalVoltage");
      expect(rec).toHaveProperty("capacityAh");
      expect(rec).toHaveProperty("score");
      expect(rec).toHaveProperty("configuration");
      expect(rec).toHaveProperty("rationale");
      expect(rec).toHaveProperty("warnings");
      expect(rec).toHaveProperty("rank");
    }
  });

  it("score has composite, capacityFit, voltageMatch", () => {
    const score = mockOutput.recommendations[0].score;
    expect(score).toHaveProperty("composite");
    expect(score).toHaveProperty("capacityFit");
    expect(score).toHaveProperty("voltageMatch");
    expect(typeof score.composite).toBe("number");
  });

  it("configuration has cells, strings, total", () => {
    const config = mockOutput.recommendations[0].configuration;
    expect(config).toHaveProperty("cellsInSeries");
    expect(config).toHaveProperty("stringsInParallel");
    expect(config).toHaveProperty("totalUnits");
    expect(config.totalUnits).toBe(config.cellsInSeries * config.stringsInParallel);
  });

  it("source is catalog or user", () => {
    expect(["catalog", "user"]).toContain(mockOutput.recommendations[0].source);
    expect(["catalog", "user"]).toContain(mockOutput.recommendations[1].source);
  });

  it("has evaluation counts", () => {
    expect(typeof mockOutput.totalCatalogEvaluated).toBe("number");
    expect(typeof mockOutput.totalUserEvaluated).toBe("number");
    expect(mockOutput.totalCatalogEvaluated).toBeGreaterThan(0);
  });

  it("has message string", () => {
    expect(typeof mockOutput.message).toBe("string");
    expect(mockOutput.message.length).toBeGreaterThan(0);
  });
});

// --- Edge Case Tests ---

describe("edge cases", () => {
  describe("mapChemistryToEnum edge cases", () => {
    it("handles case variations", () => {
      expect(mapChemistryToEnum("VRLA")).toBe("VRLA");
      expect(mapChemistryToEnum("Vrla")).toBe("VRLA"); // case-insensitive via toLowerCase
      expect(mapChemistryToEnum("LIFEPO4")).toBe("LiFePO4");
    });

    it("maps valve-regulated with hyphen", () => {
      expect(mapChemistryToEnum("valve-regulated")).toBe("VRLA");
    });
  });

  describe("scoreUserBattery edge cases", () => {
    it("handles very large capacity requirements", () => {
      const battery = createMockUserBattery({ nominal_voltage: 12, nominal_capacity_ah: 10 });
      const result = scoreUserBattery(battery, 48, 1000);

      // Would need 100 parallel strings: 1000/10 = 100
      expect(result.config.stringsInParallel).toBe(100);
      // Score should be low due to parallel string penalty
      expect(result.score).toBeLessThan(80);
    });

    it("handles null weight_kg gracefully", () => {
      const battery = createMockUserBattery({ weight_kg: null });
      const result = scoreUserBattery(battery, 48, 100);

      expect(result.score).toBeGreaterThanOrEqual(0);
      expect(result.config.cellsInSeries).toBe(4);
    });
  });
});
