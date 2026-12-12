/**
 * Tests for import validation schemas (EBATT-009).
 * Covers: valid rows, invalid chemistry, missing fields, numeric coercion,
 * optional fields, edge cases.
 */
import { describe, it, expect } from "vitest";
import {
  batteryImportRowSchema,
  dischargeRateImportRowSchema,
} from "@/lib/import-export/schemas";

describe("batteryImportRowSchema", () => {
  const validRow = {
    manufacturer: "EverExceed",
    model_name: "T12V100A",
    chemistry: "VRLA",
    nominal_voltage: "12.0",
    cell_count: "6",
    nominal_capacity_ah: "100",
    length_mm: "407",
    width_mm: "173",
    height_mm: "210",
  };

  it("should validate a row with all required fields", () => {
    const result = batteryImportRowSchema.safeParse(validRow);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.manufacturer).toBe("EverExceed");
      expect(result.data.nominal_voltage).toBe(12.0);
      expect(result.data.cell_count).toBe(6);
      expect(result.data.nominal_capacity_ah).toBe(100);
    }
  });

  it("should accept and coerce optional fields", () => {
    const row = {
      ...validRow,
      product_range: "EE T Range",
      weight_kg: "32.5",
      design_life_years: "12",
    };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.product_range).toBe("EE T Range");
      expect(result.data.weight_kg).toBe(32.5);
      expect(result.data.design_life_years).toBe(12);
    }
  });

  it("should treat empty optional fields as undefined", () => {
    const row = {
      ...validRow,
      product_range: "",
      weight_kg: "",
      design_life_years: "",
    };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.product_range).toBeUndefined();
      expect(result.data.weight_kg).toBeUndefined();
      expect(result.data.design_life_years).toBeUndefined();
    }
  });

  it("should reject invalid chemistry values", () => {
    const row = { ...validRow, chemistry: "AGM" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should accept all valid chemistry types", () => {
    for (const chem of ["VRLA", "LiFePO4", "NiCd", "VLA"]) {
      const row = { ...validRow, chemistry: chem };
      const result = batteryImportRowSchema.safeParse(row);
      expect(result.success).toBe(true);
    }
  });

  it("should reject missing required fields", () => {
    const row = { manufacturer: "Test" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path[0]);
      expect(paths).toContain("model_name");
      expect(paths).toContain("chemistry");
      expect(paths).toContain("nominal_voltage");
    }
  });

  it("should reject empty string for required fields", () => {
    const row = { ...validRow, manufacturer: "" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should reject non-numeric voltage", () => {
    const row = { ...validRow, nominal_voltage: "abc" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should reject negative capacity", () => {
    const row = { ...validRow, nominal_capacity_ah: "-50" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should reject non-integer cell_count", () => {
    const row = { ...validRow, cell_count: "6.5" };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should trim whitespace from string fields", () => {
    const row = {
      ...validRow,
      manufacturer: "  EverExceed  ",
      model_name: " T12V100A ",
    };
    const result = batteryImportRowSchema.safeParse(row);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.manufacturer).toBe("EverExceed");
      expect(result.data.model_name).toBe("T12V100A");
    }
  });
});

describe("dischargeRateImportRowSchema", () => {
  const validRow = {
    model_name: "T12V100A",
    end_voltage_vpc: "1.85",
    duration_minutes: "60",
    amps: "52.3",
  };

  it("should validate a valid discharge rate row", () => {
    const result = dischargeRateImportRowSchema.safeParse(validRow);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.model_name).toBe("T12V100A");
      expect(result.data.end_voltage_vpc).toBe(1.85);
      expect(result.data.duration_minutes).toBe(60);
      expect(result.data.amps).toBe(52.3);
    }
  });

  it("should reject end_voltage_vpc > 5", () => {
    const row = { ...validRow, end_voltage_vpc: "6.0" };
    const result = dischargeRateImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should accept end_voltage_vpc = 0", () => {
    const row = { ...validRow, end_voltage_vpc: "0" };
    const result = dischargeRateImportRowSchema.safeParse(row);

    expect(result.success).toBe(true);
  });

  it("should reject non-integer duration_minutes", () => {
    const row = { ...validRow, duration_minutes: "60.5" };
    const result = dischargeRateImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should reject empty model_name", () => {
    const row = { ...validRow, model_name: "" };
    const result = dischargeRateImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });

  it("should reject negative amps", () => {
    const row = { ...validRow, amps: "-10" };
    const result = dischargeRateImportRowSchema.safeParse(row);

    expect(result.success).toBe(false);
  });
});
