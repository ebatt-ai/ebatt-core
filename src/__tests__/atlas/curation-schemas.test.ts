/**
 * EBATT-315 Sprint 3 — parse/reject tests for the curation Zod contracts.
 * Pure in-memory safeParse — the behavioral acceptance for a validation module.
 */
import { describe, it, expect } from "vitest";
import {
  MAPPED_CHEMISTRIES,
  curationUpsertSchema,
  productDischargeRateSchema,
  productDischargeRatesPutSchema,
} from "@/lib/atlas/curation-schemas";

const validRate = { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 42 };

describe("curationUpsertSchema", () => {
  it("should reject a non-integer length_mm (STRICT-compat guard) but accept an integer", () => {
    expect(curationUpsertSchema.safeParse({ length_mm: 12.5 }).success).toBe(false);
    expect(curationUpsertSchema.safeParse({ length_mm: 12 }).success).toBe(true);
  });

  it("should default chemistry_confirmed to false when omitted", () => {
    const parsed = curationUpsertSchema.parse({});
    expect(parsed.chemistry_confirmed).toBe(false);
  });

  it("should accept a valid chemistry_mapped and reject an unmapped chemistry", () => {
    for (const chem of MAPPED_CHEMISTRIES) {
      expect(curationUpsertSchema.safeParse({ chemistry_mapped: chem }).success).toBe(true);
    }
    expect(curationUpsertSchema.safeParse({ chemistry_mapped: "NMC" }).success).toBe(false);
  });

  it("should reject non-positive / non-integer integer fields", () => {
    expect(curationUpsertSchema.safeParse({ cell_count: 0 }).success).toBe(false);
    expect(curationUpsertSchema.safeParse({ cell_count: -1 }).success).toBe(false);
    expect(curationUpsertSchema.safeParse({ design_life_years: 10 }).success).toBe(true);
  });

  it("should round-trip a fully-populated curation object", () => {
    const full = {
      cell_count: 12,
      length_mm: 500,
      width_mm: 200,
      height_mm: 300,
      weight_kg: 45.5,
      design_life_years: 20,
      product_range: "PowerSafe SBS",
      corrected_nominal_voltage: 12,
      corrected_capacity_ah: 100,
      chemistry_mapped: "VRLA" as const,
      chemistry_confirmed: true,
      notes: "reviewer note",
    };
    const parsed = curationUpsertSchema.parse(full);
    expect(parsed).toEqual(full);
  });
});

describe("productDischargeRateSchema", () => {
  it("should reject a zero or negative duration_minutes and accept a valid positive-int row", () => {
    expect(productDischargeRateSchema.safeParse({ ...validRate, duration_minutes: 0 }).success).toBe(false);
    expect(productDischargeRateSchema.safeParse({ ...validRate, duration_minutes: -5 }).success).toBe(false);
    expect(productDischargeRateSchema.safeParse({ ...validRate, duration_minutes: 1.5 }).success).toBe(false);
    expect(productDischargeRateSchema.safeParse(validRate).success).toBe(true);
  });
});

describe("productDischargeRatesPutSchema", () => {
  it("should cap discharge-rate PUT arrays at 200 rows", () => {
    const rows = (n: number) => Array.from({ length: n }, () => ({ ...validRate }));
    expect(productDischargeRatesPutSchema.safeParse({ rates: rows(200) }).success).toBe(true);
    expect(productDischargeRatesPutSchema.safeParse({ rates: rows(201) }).success).toBe(false);
  });
});
