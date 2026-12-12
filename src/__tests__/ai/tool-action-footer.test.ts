/**
 * Tests for ToolActionFooter action mapping logic.
 * Tests the deterministic action generation per tool name (BUG-FIX-12, BUG-FIX-15).
 * Does NOT test React rendering (jsdom not configured).
 */
import { describe, it, expect, afterEach, vi } from "vitest";
import {
  getActionsForTool,
  collectBatteries,
  formatSelectionCounts,
} from "../../components/ai/cards/tool-action-footer";

describe("ToolActionFooter action mapping", () => {
  describe("calculateIEEE485", () => {
    it("should produce layout, risk, and quote actions", () => {
      const actions = getActionsForTool("calculateIEEE485", {}, {});
      expect(actions).toHaveLength(3);
      expect(actions[0].label).toContain("Layout");
      expect(actions[1].label).toContain("Risk");
      expect(actions[2].label).toContain("Quote");
    });
  });

  describe("optimizeLayout", () => {
    it("should produce room layout, 3D, and risk actions", () => {
      const args = {
        room: { length: 6, width: 4, height: 3 },
        batteryWidth: 0.6,
        batteryDepth: 0.4,
        batteryHeight: 0.2,
        batteryCount: 10,
        systemVoltage: 125,
      };
      const actions = getActionsForTool("optimizeLayout", args, {});
      expect(actions).toHaveLength(3);
      expect(actions[0].label).toBe("View Room Layout");
      expect(actions[0].href).toContain("roomLength=6");
      expect(actions[1].label).toBe("View 3D Layout");
      expect(actions[2].label).toContain("Risk");
    });
  });

  describe("designSubstationBattery", () => {
    it("should produce layout, risk, and quote actions", () => {
      const actions = getActionsForTool("designSubstationBattery", {}, {});
      expect(actions).toHaveLength(3);
    });
  });

  describe("calculateH2Zones", () => {
    it("should produce ventilation action", () => {
      const actions = getActionsForTool("calculateH2Zones", {}, {});
      expect(actions).toHaveLength(1);
      expect(actions[0].label).toBe("Design Ventilation System");
    });
  });

  describe("designVentilationSystem", () => {
    it("should produce H2 zones and quote actions", () => {
      const actions = getActionsForTool("designVentilationSystem", {}, {});
      expect(actions).toHaveLength(2);
    });
  });

  describe("assessDesignRisk", () => {
    it("should produce quote action with primary variant", () => {
      const actions = getActionsForTool("assessDesignRisk", {}, {});
      expect(actions).toHaveLength(1);
      expect(actions[0].variant).toBe("primary");
    });
  });

  describe("compareQuoteResponses", () => {
    it("should produce view quote action with quoteId", () => {
      const actions = getActionsForTool("compareQuoteResponses", {}, { quoteId: "quote-abc-123" });
      expect(actions).toHaveLength(1);
      expect(actions[0].href).toBe("/quotes/quote-abc-123");
    });

    it("should produce no actions without quoteId", () => {
      const actions = getActionsForTool("compareQuoteResponses", {}, {});
      expect(actions).toHaveLength(0);
    });
  });

  describe("error handling", () => {
    it("should return no actions for error results", () => {
      const actions = getActionsForTool("calculateIEEE485", {}, { error: "Something went wrong" });
      expect(actions).toHaveLength(0);
    });
  });

  describe("unknown tools", () => {
    it("should return no actions for unknown tool names", () => {
      const actions = getActionsForTool("unknownTool", {}, {});
      expect(actions).toHaveLength(0);
    });
  });
});

describe("collectBatteries", () => {
  it("should extract recommendation model name", () => {
    const data = {
      recommendation: { battery: { model_name: "MR2-100" } },
      alternatives: [],
    };
    expect(collectBatteries(data)).toEqual(["MR2-100"]);
  });

  it("should extract recommendation + alternatives", () => {
    const data = {
      recommendation: { battery: { model_name: "MR2-100" } },
      alternatives: [
        { battery: { model_name: "ST-12100" } },
        { battery: { model_name: "GEL-200" } },
      ],
    };
    expect(collectBatteries(data)).toEqual(["MR2-100", "ST-12100", "GEL-200"]);
  });

  it("should cap at 3 batteries", () => {
    const data = {
      recommendation: { battery: { model_name: "A" } },
      alternatives: [
        { battery: { model_name: "B" } },
        { battery: { model_name: "C" } },
        { battery: { model_name: "D" } },
        { battery: { model_name: "E" } },
      ],
    };
    expect(collectBatteries(data)).toEqual(["A", "B", "C"]);
  });

  it("should deduplicate model names", () => {
    const data = {
      recommendation: { battery: { model_name: "MR2-100" } },
      alternatives: [
        { battery: { model_name: "MR2-100" } },
        { battery: { model_name: "ST-12100" } },
      ],
    };
    expect(collectBatteries(data)).toEqual(["MR2-100", "ST-12100"]);
  });

  it("should handle null recommendation", () => {
    const data = {
      recommendation: null,
      alternatives: [
        { battery: { model_name: "ST-12100" } },
        { battery: { model_name: "GEL-200" } },
      ],
    };
    expect(collectBatteries(data)).toEqual(["ST-12100", "GEL-200"]);
  });

  it("should return empty array for null data", () => {
    expect(collectBatteries(null)).toEqual([]);
  });

  it("should return empty array for missing battery fields", () => {
    const data = {
      recommendation: { battery: {} },
      alternatives: [{ battery: {} }],
    };
    expect(collectBatteries(data)).toEqual([]);
  });
});

describe("recommendBatteries actions", () => {
  const mockOutput = {
    recommendation: { battery: { model_name: "MR2-100" } },
    alternatives: [
      { battery: { model_name: "ST-12100" } },
    ],
  };

  it("should generate per-battery Size, Layout, Quote actions", () => {
    const actions = getActionsForTool("recommendBatteries", {}, mockOutput);
    expect(actions).toHaveLength(6); // 2 batteries × 3 actions
    expect(actions[0]).toEqual({
      id: "size-MR2-100",
      label: "Size MR2-100",
      message: "Run IEEE 485 sizing with MR2-100",
      variant: "primary",
    });
    expect(actions[1].label).toBe("Layout MR2-100");
    expect(actions[2].label).toBe("Quote MR2-100");
    expect(actions[3].label).toBe("Size ST-12100");
    expect(actions[3].variant).toBe("secondary");
    expect(actions[4].label).toBe("Layout ST-12100");
    expect(actions[5].label).toBe("Quote ST-12100");
  });

  it("should set primary variant only on first battery sizing button", () => {
    const actions = getActionsForTool("recommendBatteries", {}, mockOutput);
    const primaryActions = actions.filter((a) => a.variant === "primary");
    expect(primaryActions).toHaveLength(1);
    expect(primaryActions[0].id).toBe("size-MR2-100");
  });

  it("should fall back to generic buttons when no batteries extracted", () => {
    // EBATT-956 §5: no "Size recommended battery" claim when nothing qualified;
    // the two generic actions remain and neither claims a recommended battery.
    const actions = getActionsForTool("recommendBatteries", {}, { recommendation: null, alternatives: [] });
    expect(actions).toHaveLength(2);
    expect(actions.map((a) => a.id)).toEqual(["layout-generic", "quote-generic"]);
    expect(actions[0].label).toBe("Optimize room layout");
    expect(actions[1].label).toBe("Request quote");
    expect(actions.some((a) => a.id === "size-generic")).toBe(false);
    for (const action of actions) {
      expect(`${action.label} ${action.message ?? ""}`).not.toContain("recommended battery");
    }
  });

  it("should return empty for error output", () => {
    const actions = getActionsForTool("recommendBatteries", {}, { error: "failed" });
    expect(actions).toHaveLength(0);
  });
});

describe("formatSelectionCounts", () => {
  it("should state the four counts that add up for new-shape metadata", () => {
    expect(
      formatSelectionCounts({
        candidatesEvaluated: 76,
        candidatesFiltered: 40,
        candidatesInRange: 35,
        candidatesChecked: 30,
        candidatesQualified: 2,
        candidatesExcluded: 28,
      }),
    ).toBe("2 qualified, 28 excluded, 30 checked (35 in range)");
  });

  it("should render the legacy line for pre-spec metadata without printing undefined", () => {
    const line = formatSelectionCounts({ candidatesEvaluated: 76, candidatesFiltered: 76 });
    expect(line).toBe("76 candidates evaluated, 76 passed filters");
    expect(line).not.toContain("undefined");
  });
});

describe("advancedBatterySearch actions", () => {
  it("should generate same structure as recommendBatteries", () => {
    const mockOutput = {
      recommendation: { battery: { model_name: "ABC-50" } },
      alternatives: [],
    };
    const actions = getActionsForTool("advancedBatterySearch", {}, mockOutput);
    expect(actions).toHaveLength(3); // 1 battery × 3 actions
    expect(actions[0].label).toBe("Size ABC-50");
    expect(actions[1].label).toBe("Layout ABC-50");
    expect(actions[2].label).toBe("Quote ABC-50");
  });

  it("should cap at 3 batteries (9 action buttons)", () => {
    const mockOutput = {
      recommendation: { battery: { model_name: "A" } },
      alternatives: [
        { battery: { model_name: "B" } },
        { battery: { model_name: "C" } },
        { battery: { model_name: "D" } },
      ],
    };
    const actions = getActionsForTool("advancedBatterySearch", {}, mockOutput);
    expect(actions).toHaveLength(9); // 3 batteries × 3 actions
  });
});

describe("optimizeLayout batteryId (EBATT-635)", () => {
  const args = {
    room: { length: 6, width: 4, height: 3 },
    batteryWidth: 0.6,
    batteryDepth: 0.4,
    batteryHeight: 0.2,
    batteryCount: 10,
    systemVoltage: 125,
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([42, "42"])("should carry batteryId=42 in both layout hrefs for %j", (batteryId) => {
    const actions = getActionsForTool("optimizeLayout", { ...args, batteryId }, {});
    expect(actions[0].href).toContain("batteryId=42");
    expect(actions[1].href).toContain("batteryId=42");
  });

  it.each(["abc", 0, -3, undefined, "042", "4.2"])("should omit batteryId for invalid value %j", (batteryId) => {
    const actions = getActionsForTool("optimizeLayout", { ...args, batteryId }, {});
    expect(actions[0].href).not.toContain("batteryId");
    expect(actions[1].href).not.toContain("batteryId");
  });

  it("should carry batteryId from the stored prefill for generateSpatialLayout", () => {
    vi.stubGlobal("sessionStorage", { getItem: () => JSON.stringify({ ...args, batteryId: 42 }) });
    const actions = getActionsForTool("generateSpatialLayout", {}, {});
    expect(actions[0].href).toContain("batteryId=42");
    expect(actions[1].href).toContain("batteryId=42");
  });
});
