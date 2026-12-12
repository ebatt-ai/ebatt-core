/**
 * Tests for cabinet search functionality.
 * EBATT-058 Sprint 2.
 */
import { describe, it, expect } from "vitest";
import type { CabinetSearchParams } from "@/lib/cabinets/queries";

/**
 * Since searchCabinets requires D1, we test the query-building logic
 * by verifying the CabinetSearchParams interface and search schema validation.
 */

import { searchCabinetsQuerySchema } from "@/lib/cabinets/schemas";

describe("searchCabinetsQuerySchema", () => {
  it("should accept empty params", () => {
    const result = searchCabinetsQuerySchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept valid text query", () => {
    const result = searchCabinetsQuerySchema.safeParse({ query: "NEMA 3R" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.query).toBe("NEMA 3R");
    }
  });

  it("should reject query longer than 100 chars", () => {
    const result = searchCabinetsQuerySchema.safeParse({ query: "a".repeat(101) });
    expect(result.success).toBe(false);
  });

  it("should accept valid category filter", () => {
    const result = searchCabinetsQuerySchema.safeParse({ category: "telecom" });
    expect(result.success).toBe(true);
  });

  it("should reject invalid category", () => {
    const result = searchCabinetsQuerySchema.safeParse({ category: "invalid" });
    expect(result.success).toBe(false);
  });

  it("should accept valid mounting_type filter", () => {
    const result = searchCabinetsQuerySchema.safeParse({ mounting_type: "floor_standing" });
    expect(result.success).toBe(true);
  });

  it("should reject invalid mounting_type", () => {
    const result = searchCabinetsQuerySchema.safeParse({ mounting_type: "ceiling" });
    expect(result.success).toBe(false);
  });

  it("should coerce numeric dimension filters from strings", () => {
    const result = searchCabinetsQuerySchema.safeParse({
      min_width_mm: "400",
      max_width_mm: "800",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.min_width_mm).toBe(400);
      expect(result.data.max_width_mm).toBe(800);
    }
  });

  it("should reject negative dimension values", () => {
    const result = searchCabinetsQuerySchema.safeParse({ min_width_mm: "-1" });
    expect(result.success).toBe(false);
  });

  it("should accept combined query + category + dimensions", () => {
    const result = searchCabinetsQuerySchema.safeParse({
      query: "Vertiv",
      category: "substation",
      min_height_mm: "1800",
      max_height_mm: "2200",
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.query).toBe("Vertiv");
      expect(result.data.category).toBe("substation");
      expect(result.data.min_height_mm).toBe(1800);
      expect(result.data.max_height_mm).toBe(2200);
    }
  });
});

describe("CabinetSearchParams interface", () => {
  it("should construct valid search params with all fields", () => {
    const params: CabinetSearchParams = {
      query: "test",
      category: "telecom",
      mounting_type: "floor_standing",
      min_width_mm: 400,
      max_width_mm: 800,
      min_height_mm: 1500,
      max_height_mm: 2200,
    };
    expect(params.query).toBe("test");
    expect(params.category).toBe("telecom");
    expect(params.mounting_type).toBe("floor_standing");
    expect(params.min_width_mm).toBe(400);
  });

  it("should allow empty params object", () => {
    const params: CabinetSearchParams = {};
    expect(params.query).toBeUndefined();
    expect(params.category).toBeUndefined();
  });
});
