import { describe, it, expect } from "vitest";
import { serializeIEEE485SourceData } from "@/hooks/useRequestQuote";
import { sourceDataSchema } from "@/lib/quotes/schemas";

/**
 * BUG-FIX-48 — pin the calculator-UI -> quote-source bridge so the JSON it
 * emits parses cleanly through `sourceDataSchema` and carries the RFQ fields
 * QuoteSourceCard renders. The previous implementation emitted an off-schema
 * blob (batteryType, designMargin, industry, calculationResult) that Zod's
 * discriminated union silently stripped.
 */
describe("serializeIEEE485SourceData (BUG-FIX-48)", () => {
  const baseInput = {
    batteryType: "vrla",
    systemVoltage: "125",
    temperature: "25",
    designMargin: "1.10",
    industry: "substation",
    loads: [
      { id: 1, type: "dc", power: 5000, current: 40, startTime: 0, endTime: 120, duration: 120, powerFactor: 1, inverterEfficiency: 1, description: "step1" },
    ],
    ieee485Result: {
      requiredCellCapacity: 220,
      cellsInSeries: 60,
      temperatureFactor: 1.0,
      agingFactor: 1.25,
    },
  };

  it("emits a payload that parses cleanly through sourceDataSchema", () => {
    const json = serializeIEEE485SourceData(baseInput);
    const parsed = JSON.parse(json);
    const result = sourceDataSchema.safeParse(parsed);
    expect(result.success).toBe(true);
  });

  it("populates the new RFQ fields manufacturers need", () => {
    const json = serializeIEEE485SourceData(baseInput);
    const parsed = JSON.parse(json);
    expect(parsed.calculationType).toBe("ieee485");
    expect(parsed.chemistry).toBe("VRLA");
    expect(parsed.systemVoltage).toBe(125);
    expect(parsed.temperatureC).toBe(25);
    expect(parsed.applicationType).toBe("substation");
    expect(parsed.durationMinutes).toBe(120);
    expect(Array.isArray(parsed.loadProfile)).toBe(true);
    expect(parsed.loadProfile).toHaveLength(1);
  });

  it("threads through ieee485Result fields when present", () => {
    const json = serializeIEEE485SourceData(baseInput);
    const parsed = JSON.parse(json);
    expect(parsed.requiredCapacityAh).toBe(220);
    expect(parsed.cellsPerString).toBe(60);
    expect(parsed.temperatureFactor).toBe(1.0);
    expect(parsed.agingFactor).toBe(1.25);
  });

  it("omits ieee485Result-derived fields when result is undefined", () => {
    const json = serializeIEEE485SourceData({
      ...baseInput,
      ieee485Result: undefined,
    });
    const parsed = JSON.parse(json);
    expect(parsed.requiredCapacityAh).toBeUndefined();
    expect(parsed.cellsPerString).toBeUndefined();
    expect(parsed.temperatureFactor).toBeUndefined();
    expect(parsed.agingFactor).toBeUndefined();
    // RFQ fields still present
    expect(parsed.chemistry).toBe("VRLA");
    expect(parsed.applicationType).toBe("substation");
  });

  it("derives durationMinutes from the max load endTime", () => {
    const json = serializeIEEE485SourceData({
      ...baseInput,
      loads: [
        { endTime: 30 },
        { endTime: 480 },
        { endTime: 60 },
      ] as { endTime?: number }[],
    });
    const parsed = JSON.parse(json);
    expect(parsed.durationMinutes).toBe(480);
  });

  it("omits durationMinutes when loads is empty", () => {
    const json = serializeIEEE485SourceData({
      ...baseInput,
      loads: [],
    });
    const parsed = JSON.parse(json);
    expect(parsed.durationMinutes).toBeUndefined();
    // loadProfile still emitted; an empty one fails the premise check (EBATT-766)
    expect(parsed.loadProfile).toEqual([]);
  });

  it("maps lithium batteryType to LiFePO4 chemistry", () => {
    const json = serializeIEEE485SourceData({
      ...baseInput,
      batteryType: "lithium",
    });
    const parsed = JSON.parse(json);
    expect(parsed.chemistry).toBe("LiFePO4");
  });

  it("maps nicad batteryType to NiCd chemistry", () => {
    const json = serializeIEEE485SourceData({
      ...baseInput,
      batteryType: "nicad",
    });
    const parsed = JSON.parse(json);
    expect(parsed.chemistry).toBe("NiCd");
  });
});
