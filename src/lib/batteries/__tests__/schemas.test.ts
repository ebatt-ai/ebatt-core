/**
 * Tests for battery Zod validation schemas (EBATT-022).
 */
import { describe, it, expect } from "vitest";
import {
  batteryListQuerySchema,
  batterySearchSchema,
  batteryRowSchema,
  manufacturerSchema,
  paginationSchema,
  BATTERY_CHEMISTRIES,
} from "../schemas";

describe("batteryListQuerySchema", () => {
  it("should accept valid query with all fields", () => {
    const result = batteryListQuerySchema.safeParse({
      chemistry: "VRLA",
      manufacturer: "EverExceed",
      min_capacity: 100,
      max_capacity: 1000,
      voltage: 2,
      page: 2,
      limit: 25,
      sort: "nominal_capacity_ah",
      order: "desc",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.chemistry).toBe("VRLA");
      expect(result.data.page).toBe(2);
      expect(result.data.limit).toBe(25);
      expect(result.data.sort).toBe("nominal_capacity_ah");
      expect(result.data.order).toBe("desc");
    }
  });

  it("should apply defaults for missing optional fields", () => {
    const result = batteryListQuerySchema.safeParse({});
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(1);
      expect(result.data.limit).toBe(50);
      expect(result.data.sort).toBe("model_name");
      expect(result.data.order).toBe("asc");
      expect(result.data.chemistry).toBeUndefined();
    }
  });

  it("should coerce string numbers from query params", () => {
    const result = batteryListQuerySchema.safeParse({
      page: "3",
      limit: "10",
      min_capacity: "100",
      voltage: "12",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.page).toBe(3);
      expect(result.data.limit).toBe(10);
      expect(result.data.min_capacity).toBe(100);
      expect(result.data.voltage).toBe(12);
    }
  });

  it("should reject invalid chemistry values", () => {
    const result = batteryListQuerySchema.safeParse({
      chemistry: "Lithium-Ion",
    });
    expect(result.success).toBe(false);
  });

  it("should reject page < 1", () => {
    const result = batteryListQuerySchema.safeParse({ page: 0 });
    expect(result.success).toBe(false);
  });

  it("should reject limit > 100", () => {
    const result = batteryListQuerySchema.safeParse({ limit: 101 });
    expect(result.success).toBe(false);
  });

  it("should reject invalid sort fields", () => {
    const result = batteryListQuerySchema.safeParse({ sort: "id" });
    expect(result.success).toBe(false);
  });

  it("should accept all valid chemistry values", () => {
    for (const chem of BATTERY_CHEMISTRIES) {
      const result = batteryListQuerySchema.safeParse({ chemistry: chem });
      expect(result.success).toBe(true);
    }
  });
});

describe("batterySearchSchema", () => {
  it("should accept valid search with text query", () => {
    const result = batterySearchSchema.safeParse({
      query: "OPzV",
      chemistry: "VRLA",
      min_capacity: 100,
      max_capacity: 3000,
    });
    expect(result.success).toBe(true);
  });

  it("should reject query exceeding 200 chars", () => {
    const result = batterySearchSchema.safeParse({
      query: "x".repeat(201),
    });
    expect(result.success).toBe(false);
  });

  it("should accept voltage range filters", () => {
    const result = batterySearchSchema.safeParse({
      min_voltage: 2,
      max_voltage: 12,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.min_voltage).toBe(2);
      expect(result.data.max_voltage).toBe(12);
    }
  });

  it("should accept end_voltage_vpc filter", () => {
    const result = batterySearchSchema.safeParse({
      end_voltage_vpc: 1.85,
    });
    expect(result.success).toBe(true);
  });

  it("should reject end_voltage_vpc > 2", () => {
    const result = batterySearchSchema.safeParse({
      end_voltage_vpc: 2.5,
    });
    expect(result.success).toBe(false);
  });
});

describe("batteryRowSchema", () => {
  const validRow = {
    id: 1,
    manufacturer: "EverExceed",
    model_name: "SR100-2",
    product_range: "EE Standard",
    chemistry: "VRLA" as const,
    nominal_voltage: 2,
    cell_count: 1,
    nominal_capacity_ah: 100,
    weight_kg: 8.5,
    dimensions: { length_mm: 171, width_mm: 111, height_mm: 330 },
    design_life_years: 20,
  };

  it("should accept a valid battery row", () => {
    const result = batteryRowSchema.safeParse(validRow);
    expect(result.success).toBe(true);
  });

  it("should accept nullable fields as null", () => {
    const result = batteryRowSchema.safeParse({
      ...validRow,
      product_range: null,
      weight_kg: null,
      design_life_years: null,
    });
    expect(result.success).toBe(true);
  });

  it("should reject missing required fields", () => {
    const { model_name: _model_name, ...missing } = validRow;
    const result = batteryRowSchema.safeParse(missing);
    expect(result.success).toBe(false);
  });

  it("should reject invalid chemistry", () => {
    const result = batteryRowSchema.safeParse({
      ...validRow,
      chemistry: "Wet",
    });
    expect(result.success).toBe(false);
  });
});

describe("paginationSchema", () => {
  it("should accept valid pagination", () => {
    const result = paginationSchema.safeParse({
      page: 1,
      limit: 50,
      total: 95,
      total_pages: 2,
    });
    expect(result.success).toBe(true);
  });

  it("should accept zero results", () => {
    const result = paginationSchema.safeParse({
      page: 1,
      limit: 50,
      total: 0,
      total_pages: 0,
    });
    expect(result.success).toBe(true);
  });
});

describe("manufacturerSchema", () => {
  it("should accept a valid manufacturer", () => {
    const result = manufacturerSchema.safeParse({
      id: 1,
      name: "EverExceed",
      country: "China",
      website_url: "https://www.everexceed.com",
    });
    expect(result.success).toBe(true);
  });

  it("should accept nullable country and website", () => {
    const result = manufacturerSchema.safeParse({
      id: 1,
      name: "Unknown MFG",
      country: null,
      website_url: null,
    });
    expect(result.success).toBe(true);
  });
});
