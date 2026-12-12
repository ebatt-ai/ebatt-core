/**
 * Tests for AI datasheet extraction Zod schemas (EBATT-038).
 */
import { describe, it, expect } from "vitest";
import {
  extractedBatterySchema,
  extractedDischargeRateSchema,
  extractedDatasheetSchema,
  approveExtractionSchema,
} from "@/lib/import-export/extraction-schemas";

describe("extractedBatterySchema", () => {
  const validBattery = {
    model_name: "EV 12V100",
    chemistry: "VRLA",
    nominal_voltage: 12,
    cell_count: 6,
    nominal_capacity_ah: 100,
    length_mm: 330,
    width_mm: 173,
    height_mm: 220,
  };

  it("should accept a valid battery with required fields only", () => {
    const result = extractedBatterySchema.safeParse(validBattery);
    expect(result.success).toBe(true);
  });

  it("should accept a battery with all optional fields", () => {
    const result = extractedBatterySchema.safeParse({
      ...validBattery,
      product_range: "EverExceed Standard",
      weight_kg: 32.5,
      design_life_years: 15,
      source_page: 3,
      extraction_notes: "Dimensions converted from inches",
    });
    expect(result.success).toBe(true);
  });

  it("should reject empty model_name", () => {
    const result = extractedBatterySchema.safeParse({
      ...validBattery,
      model_name: "",
    });
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry", () => {
    const result = extractedBatterySchema.safeParse({
      ...validBattery,
      chemistry: "AGM",
    });
    expect(result.success).toBe(false);
  });

  it("should accept all valid chemistry values", () => {
    for (const chem of ["VRLA", "VLA", "LiFePO4", "NiCd"]) {
      const result = extractedBatterySchema.safeParse({
        ...validBattery,
        chemistry: chem,
      });
      expect(result.success).toBe(true);
    }
  });

  it("should accept any numeric voltage/capacity (range enforced by prompt, not schema)", () => {
    // positive()/min()/max() removed — Anthropic structured output rejects minimum/maximum on numbers
    expect(
      extractedBatterySchema.safeParse({ ...validBattery, nominal_voltage: -12 }).success,
    ).toBe(true);
    expect(
      extractedBatterySchema.safeParse({ ...validBattery, nominal_capacity_ah: 0 }).success,
    ).toBe(true);
  });

  it("should reject non-integer cell_count", () => {
    const result = extractedBatterySchema.safeParse({
      ...validBattery,
      cell_count: 6.5,
    });
    expect(result.success).toBe(false);
  });

  it("should reject non-integer dimensions", () => {
    const result = extractedBatterySchema.safeParse({
      ...validBattery,
      length_mm: 330.5,
    });
    expect(result.success).toBe(false);
  });
});

describe("extractedDischargeRateSchema", () => {
  const validRate = {
    model_name: "EV 12V100",
    end_voltage_vpc: 1.75,
    duration_minutes: 60,
    amps: 85.2,
  };

  it("should accept a valid discharge rate", () => {
    const result = extractedDischargeRateSchema.safeParse(validRate);
    expect(result.success).toBe(true);
  });

  it("should accept rate with source_page", () => {
    const result = extractedDischargeRateSchema.safeParse({
      ...validRate,
      source_page: 5,
    });
    expect(result.success).toBe(true);
  });

  it("should accept any numeric values (range enforced by prompt, not schema)", () => {
    // positive()/min()/max() removed — Anthropic structured output rejects minimum/maximum on numbers
    expect(
      extractedDischargeRateSchema.safeParse({ ...validRate, end_voltage_vpc: 5.1 }).success,
    ).toBe(true);
    expect(
      extractedDischargeRateSchema.safeParse({ ...validRate, end_voltage_vpc: -0.1 }).success,
    ).toBe(true);
    expect(
      extractedDischargeRateSchema.safeParse({ ...validRate, amps: 0 }).success,
    ).toBe(true);
  });

  it("should reject non-integer duration", () => {
    const result = extractedDischargeRateSchema.safeParse({
      ...validRate,
      duration_minutes: 30.5,
    });
    expect(result.success).toBe(false);
  });
});

describe("extractedDatasheetSchema", () => {
  const validDatasheet = {
    manufacturer: { name: "EnerSys" },
    batteries: [
      {
        model_name: "PowerSafe VE 200",
        chemistry: "VRLA",
        nominal_voltage: 2,
        cell_count: 1,
        nominal_capacity_ah: 200,
        length_mm: 103,
        width_mm: 206,
        height_mm: 395,
      },
    ],
    dischargeRates: [
      {
        model_name: "PowerSafe VE 200",
        end_voltage_vpc: 1.75,
        duration_minutes: 60,
        amps: 170,
      },
    ],
    confidence: 0.87,
    warnings: [],
  };

  it("should accept a valid full extraction result", () => {
    const result = extractedDatasheetSchema.safeParse(validDatasheet);
    expect(result.success).toBe(true);
  });

  it("should accept extraction with optional manufacturer fields", () => {
    const result = extractedDatasheetSchema.safeParse({
      ...validDatasheet,
      manufacturer: {
        name: "EnerSys",
        country: "US",
        website_url: "https://www.enersys.com",
      },
      pageCount: 12,
    });
    expect(result.success).toBe(true);
  });

  it("should accept empty batteries and discharge rates", () => {
    const result = extractedDatasheetSchema.safeParse({
      ...validDatasheet,
      batteries: [],
      dischargeRates: [],
    });
    expect(result.success).toBe(true);
  });

  it("should accept any numeric confidence (range enforced by prompt, not schema)", () => {
    // min/max removed — Anthropic structured output rejects minimum/maximum on numbers
    expect(
      extractedDatasheetSchema.safeParse({ ...validDatasheet, confidence: 1.5 }).success,
    ).toBe(true);
    expect(
      extractedDatasheetSchema.safeParse({ ...validDatasheet, confidence: -0.1 }).success,
    ).toBe(true);
  });

  it("should reject empty manufacturer name", () => {
    const result = extractedDatasheetSchema.safeParse({
      ...validDatasheet,
      manufacturer: { name: "" },
    });
    expect(result.success).toBe(false);
  });

  it("should accept warnings array with messages", () => {
    const result = extractedDatasheetSchema.safeParse({
      ...validDatasheet,
      warnings: [
        "Page 5: discharge table partially cut off",
        "Dimensions may be in inches — converted to mm",
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.warnings).toHaveLength(2);
    }
  });
});

describe("approveExtractionSchema", () => {
  const validApproval = {
    batteries: [
      {
        model_name: "EV 12V100",
        chemistry: "VRLA",
        nominal_voltage: 12,
        cell_count: 6,
        nominal_capacity_ah: 100,
        length_mm: 330,
        width_mm: 173,
        height_mm: 220,
      },
    ],
    dischargeRates: [
      {
        model_name: "EV 12V100",
        end_voltage_vpc: 1.75,
        duration_minutes: 60,
        amps: 85,
      },
    ],
  };

  it("should accept valid approval payload", () => {
    const result = approveExtractionSchema.safeParse(validApproval);
    expect(result.success).toBe(true);
  });

  it("should reject empty batteries array", () => {
    const result = approveExtractionSchema.safeParse({
      ...validApproval,
      batteries: [],
    });
    expect(result.success).toBe(false);
  });

  it("should accept empty discharge rates", () => {
    const result = approveExtractionSchema.safeParse({
      ...validApproval,
      dischargeRates: [],
    });
    expect(result.success).toBe(true);
  });
});
