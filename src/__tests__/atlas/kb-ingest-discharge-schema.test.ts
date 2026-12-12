/**
 * EBATT-492 Sprint 1 — unit tests for the machine discharge-rate wire contract
 * (productDischargeRatesEntrySchema + the tenth kbIngestDumpSchema key).
 * Pure in-memory safeParse assertions — no D1, no mocks (spec §5 Sprint 1, cases 1-7).
 */
import { describe, it, expect } from "vitest";
import {
  kbIngestDumpSchema,
  productDischargeRatesEntrySchema,
} from "@/lib/atlas/kb-ingest-schema";

const validRates = [
  { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
  { end_voltage_vpc: 1.8, duration_minutes: 120, amps: 50 },
  { end_voltage_vpc: 1.85, duration_minutes: 30, amps: 200 },
];

function rate(duration_minutes: number) {
  return { end_voltage_vpc: 1.75, duration_minutes, amps: 100 };
}

describe("productDischargeRatesEntrySchema (EBATT-492)", () => {
  it("1. a dump omitting product_discharge_rates parses, and the field defaults to []", () => {
    const result = kbIngestDumpSchema.safeParse({ run_id: "kb-run-1" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.product_discharge_rates).toEqual([]);
    }
  });

  it("2. a well-formed entry with 3 rates parses; product id and all three row fields survive", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_discharge_rates: [
        { atlas_product_id: "prod-1", rates: validRates },
      ],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      const entry = result.data.product_discharge_rates[0];
      expect(entry.atlas_product_id).toBe("prod-1");
      expect(entry.rates).toEqual(validRates);
    }
  });

  it("3. an entry carrying an unknown key is REJECTED by .strict() (DP-8 loud failure)", () => {
    const misspelled = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      dischage_rates: validRates,
    });
    expect(misspelled.success).toBe(false);

    const curationAttempt = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      rates: validRates,
      chemistry_confirmed: true,
    });
    expect(curationAttempt.success).toBe(false);
  });

  it("4. end_voltage_vpc: 0 is ACCEPTED (LITHIUM_EODV_SENTINEL must survive)", () => {
    const result = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-lifepo4",
      rates: [{ end_voltage_vpc: 0, duration_minutes: 60, amps: 100 }],
    });
    expect(result.success).toBe(true);
  });

  it("5. rates of length 200 is accepted and 201 is rejected (bound is PER PRODUCT)", () => {
    const at200 = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      rates: Array.from({ length: 200 }, (_, i) => rate(i + 1)),
    });
    expect(at200.success).toBe(true);

    const at201 = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      rates: Array.from({ length: 201 }, (_, i) => rate(i + 1)),
    });
    expect(at201.success).toBe(false);
  });

  it("6. two rates sharing (end_voltage_vpc, duration_minutes) are rejected, naming pair and product", () => {
    const result = productDischargeRatesEntrySchema.safeParse({
      atlas_product_id: "prod-dup",
      rates: [
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 100 },
        { end_voltage_vpc: 1.75, duration_minutes: 60, amps: 90 },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues).toHaveLength(1);
      const message = result.error.issues[0].message;
      expect(message).toContain("1.75:60");
      expect(message).toContain("prod-dup");
    }
  });

  it("7. the nine pre-existing dump keys still parse, and an unknown TOP-LEVEL key is still stripped", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      citations: [],
      evidence_chunks: [],
      manufacturers: [],
      products: [],
      certificates: [],
      reference_projects: [],
      incidents: [],
      confidence_scores: [],
      audit_log: [],
      not_a_real_key: { anything: true },
    });
    // .strict() was scoped to the new entry schema only — kbIngestDumpSchema still strips.
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).not.toHaveProperty("not_a_real_key");
      expect(result.data.product_discharge_rates).toEqual([]);
    }
  });

  it("8. two entries sharing one atlas_product_id are rejected, naming the id; distinct ids parse", () => {
    // Review B-1: the writer replaces one product at a time, so a repeated id would let
    // entry 2's scoped DELETE erase entry 1's rows while the count summed both.
    const duplicate = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_discharge_rates: [
        { atlas_product_id: "prod-dup", rates: [rate(60)] },
        { atlas_product_id: "prod-dup", rates: [rate(120)] },
      ],
    });
    expect(duplicate.success).toBe(false);
    if (!duplicate.success) {
      expect(duplicate.error.issues).toHaveLength(1);
      expect(duplicate.error.issues[0].message).toContain("prod-dup");
    }

    const distinct = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_discharge_rates: [
        { atlas_product_id: "prod-1", rates: [rate(60)] },
        { atlas_product_id: "prod-2", rates: [rate(60)] },
      ],
    });
    expect(distinct.success).toBe(true);
  });
});
