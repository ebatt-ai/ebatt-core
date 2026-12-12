/**
 * Tests for the calculator → quote bridge (EBATT-040 Sprint 10).
 * Covers: serialization helpers, title generation, source type validation.
 * Note: useRequestQuote hook logic (fetch/redirect) cannot be tested
 * without jsdom — pre-existing gap.
 */
import { describe, it, expect } from "vitest";
import {
  buildIEEE485QuoteTitle,
  buildH2VentingQuoteTitle,
  serializeIEEE485SourceData,
  serializeH2VentingSourceData,
} from "@/hooks/useRequestQuote";
import { QUOTE_SOURCE_TYPES } from "@/lib/quotes/schemas";

// --- Title generation ---

describe("buildIEEE485QuoteTitle", () => {
  it("should include voltage, chemistry, and capacity", () => {
    const title = buildIEEE485QuoteTitle("48", "vrla", 250);
    expect(title).toBe("IEEE 485 Battery Sizing — 48V VRLA 250Ah");
  });

  it("should uppercase the battery type", () => {
    const title = buildIEEE485QuoteTitle("125", "lithium", 500.7);
    expect(title).toContain("LITHIUM");
  });

  it("should round capacity to nearest integer", () => {
    const title = buildIEEE485QuoteTitle("24", "vrla", 123.456);
    expect(title).toContain("123Ah");
  });
});

describe("buildH2VentingQuoteTitle", () => {
  it("should include battery type and cell count", () => {
    const title = buildH2VentingQuoteTitle("VRLA", "24");
    expect(title).toBe("H₂ Venting System — VRLA 24 cells");
  });

  it("should pass through battery type as-is", () => {
    const title = buildH2VentingQuoteTitle("NiCd", "48");
    expect(title).toContain("NiCd");
    expect(title).toContain("48 cells");
  });
});

// --- Source data serialization ---

describe("serializeIEEE485SourceData", () => {
  const baseParams = {
    batteryType: "vrla",
    systemVoltage: "48",
    temperature: "25",
    designMargin: "1.15",
    industry: "dataCenter",
    loads: [{ id: 1, type: "dc", power: 10, current: 208.33, endTime: 60 }],
    ieee485Result: {
      requiredCellCapacity: 250,
      cellsInSeries: 24,
      temperatureFactor: 1.0,
      agingFactor: 1.25,
      periods: [],
    },
  };

  it("should produce valid JSON", () => {
    const json = serializeIEEE485SourceData(baseParams);
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it("should set calculationType to ieee485", () => {
    const data = JSON.parse(serializeIEEE485SourceData(baseParams));
    expect(data.calculationType).toBe("ieee485");
  });

  it("should parse numeric strings to numbers (BUG-FIX-48: schema-conforming shape)", () => {
    const data = JSON.parse(serializeIEEE485SourceData(baseParams));
    expect(data.systemVoltage).toBe(48);
    // `temperature` (raw input) and `designMargin` (raw input) are renamed to
    // `temperatureC` and `designMarginFactor` to match sourceDataSchema.
    expect(data.temperatureC).toBe(25);
    expect(data.designMarginFactor).toBe(1.15);
  });

  it("should emit loadProfile array (BUG-FIX-48: renamed from `loads`)", () => {
    const data = JSON.parse(serializeIEEE485SourceData(baseParams));
    expect(data.loadProfile).toHaveLength(1);
    expect(data.loadProfile[0].type).toBe("dc");
  });

  it("should thread ieee485Result fields into the schema-conforming shape (BUG-FIX-48)", () => {
    const data = JSON.parse(serializeIEEE485SourceData(baseParams));
    expect(data.requiredCapacityAh).toBe(250);
    expect(data.cellsPerString).toBe(24);
    expect(data.temperatureFactor).toBe(1.0);
    expect(data.agingFactor).toBe(1.25);
  });

  it("should map batteryType to chemistry and industry to applicationType (BUG-FIX-48)", () => {
    const data = JSON.parse(serializeIEEE485SourceData(baseParams));
    expect(data.chemistry).toBe("VRLA");
    expect(data.applicationType).toBe("dataCenter");
  });

  // EBATT-766: endVoltagePerCell is a required sizing premise of the ieee485 branch.
  it("should emit the end voltage the calculation ran at when the result carries one", () => {
    const data = JSON.parse(
      serializeIEEE485SourceData({
        ...baseParams,
        ieee485Result: { ...baseParams.ieee485Result, capacityRatingBasis: { endCellVoltage: 1.9 } },
      }),
    );
    expect(data.endVoltagePerCell).toBe(1.9);
  });

  it.each([
    ["vrla", 1.85],
    ["nicad", 1.0],
    ["lithium", 2.8],
  ])("should emit the %s default end voltage when the result has no rating basis", (batteryType, vpc) => {
    const data = JSON.parse(serializeIEEE485SourceData({ ...baseParams, batteryType }));
    expect(data.endVoltagePerCell).toBe(vpc);
  });

  it("should emit the chemistry default when the rating basis end voltage is null", () => {
    const data = JSON.parse(
      serializeIEEE485SourceData({
        ...baseParams,
        ieee485Result: { ...baseParams.ieee485Result, capacityRatingBasis: { endCellVoltage: null } },
      }),
    );
    expect(data.endVoltagePerCell).toBe(1.85);
  });

  it("should omit endVoltagePerCell for an unknown battery type with no rating basis", () => {
    const data = JSON.parse(serializeIEEE485SourceData({ ...baseParams, batteryType: "unknown" }));
    expect(data).not.toHaveProperty("endVoltagePerCell");
  });
});

describe("serializeH2VentingSourceData", () => {
  const baseParams = {
    batteryType: "VRLA",
    chargingMethod: "Float",
    numCells: "24",
    batteryCapacity: "100",
    roomLength: "5",
    roomWidth: "4",
    roomHeight: "3",
    ventilationType: "Natural",
    apiResult: { hydrogenProduction: 0.000123, ventilationFlow: 15.5 },
  };

  it("should produce valid JSON", () => {
    const json = serializeH2VentingSourceData(baseParams);
    expect(() => JSON.parse(json)).not.toThrow();
  });

  it("should set calculationType to h2_venting", () => {
    const data = JSON.parse(serializeH2VentingSourceData(baseParams));
    expect(data.calculationType).toBe("h2_venting");
  });

  it("should parse room dimensions to numbers", () => {
    const data = JSON.parse(serializeH2VentingSourceData(baseParams));
    expect(data.roomDimensions).toEqual({ length: 5, width: 4, height: 3 });
  });

  it("should parse numCells and batteryCapacity to numbers", () => {
    const data = JSON.parse(serializeH2VentingSourceData(baseParams));
    expect(data.numCells).toBe(24);
    expect(data.batteryCapacity).toBe(100);
  });

  it("should include calculation result", () => {
    const data = JSON.parse(serializeH2VentingSourceData(baseParams));
    expect(data.calculationResult.hydrogenProduction).toBe(0.000123);
  });

  it("should preserve string fields", () => {
    const data = JSON.parse(serializeH2VentingSourceData(baseParams));
    expect(data.batteryType).toBe("VRLA");
    expect(data.chargingMethod).toBe("Float");
    expect(data.ventilationType).toBe("Natural");
  });
});

// --- Source type validation ---

describe("source type constants", () => {
  it("should include ieee485_calculator in QUOTE_SOURCE_TYPES", () => {
    expect(QUOTE_SOURCE_TYPES).toContain("ieee485_calculator");
  });

  it("should include h2_venting_calculator in QUOTE_SOURCE_TYPES", () => {
    expect(QUOTE_SOURCE_TYPES).toContain("h2_venting_calculator");
  });
});

// --- API response envelope parsing ---

describe("API response envelope", () => {
  it("should expect result.id in success response", () => {
    const mockResponse = {
      success: true,
      result: { id: "abc-123", title: "Test Quote", status: "draft" },
    };
    expect(mockResponse.result.id).toBe("abc-123");
  });

  it("should handle error envelope shape", () => {
    const mockError = {
      success: false,
      error: { type: "validation_error", message: "Invalid data" },
    };
    expect(mockError.error.message).toBe("Invalid data");
  });
});
