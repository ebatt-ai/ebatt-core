/**
 * EBATT-493 — unit tests for the machine curation pre-fill wire contract
 * (productCurationPrefillEntrySchema + the eleventh kbIngestDumpSchema key).
 * Pure in-memory safeParse assertions — no D1, no mocks (spec §5 case 6).
 *
 * A green happy-path suite would have passed for the F-1 regression too. The
 * negative cases here are the deliverable; case 2 is the cheap part.
 */
import { describe, it, expect } from "vitest";
import {
  kbIngestDumpSchema,
  productCurationPrefillEntrySchema,
} from "@/lib/atlas/kb-ingest-schema";

const validEntry = {
  atlas_product_id: "mfr-26ec54943d0709494703d7cf:1b54f6395839d9db",
  cell_count: 6,
  length_mm: 173.99,
  width_mm: 232.91,
  height_mm: 100,
  weight_kg: 31.7,
  design_life_years: 20,
  product_range: "Xtreme VR",
};

describe("productCurationPrefillEntrySchema (EBATT-493)", () => {
  it("1. a dump omitting product_curation_prefill parses, and the field defaults to []", () => {
    const result = kbIngestDumpSchema.safeParse({ run_id: "kb-run-1" });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.product_curation_prefill).toEqual([]);
    }
  });

  it("2. a well-formed entry parses and every one of the seven machine fields survives", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_curation_prefill: [validEntry],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.product_curation_prefill[0]).toEqual(validEntry);
    }
  });

  it("3. an id plus ONE field is the minimum accepted entry", () => {
    const result = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      cell_count: 6,
    });
    expect(result.success).toBe(true);
  });

  it("4. an entry carrying an unknown key is REJECTED by .strict()", () => {
    const misspelled = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      cel_count: 6,
    });
    expect(misspelled.success).toBe(false);
  });

  it("5. SAFETY: a reviewer-owned column inside an entry is rejected at the wire", () => {
    // The design's safety property, asserted at the wire rather than only at the SQL.
    // A machine write to any of these would erase the record of a human disagreeing
    // with the extractor, so the contract refuses even to carry them.
    for (const reviewerField of [
      { notes: "machine says so" },
      { chemistry_confirmed: true },
      { chemistry_mapped: "VRLA" },
      { corrected_capacity_ah: 77.5 },
      { corrected_nominal_voltage: 12.2 },
    ]) {
      const result = productCurationPrefillEntrySchema.safeParse({
        atlas_product_id: "prod-1",
        cell_count: 6,
        ...reviewerField,
      });
      expect(result.success).toBe(false);
    }
  });

  it("6. an id-only entry is rejected — it would write a row of all-NULLs while the receipt counted 1", () => {
    const result = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain(
        "at least one field besides atlas_product_id",
      );
    }
  });

  it("7. REGRESSION (plan D2): an entry whose only other key is explicitly undefined is ALSO rejected", () => {
    // Zod 3 preserves an explicitly-undefined key for an .optional() field, so an
    // Object.keys(e).length > 1 predicate would pass here and write an all-NULL row.
    // This is the case the value-counting refine exists for; without this test the
    // refine is unprotected against being "simplified" back.
    const result = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      cell_count: undefined,
    });
    expect(result.success).toBe(false);
  });

  it("8. (plan D1) a sub-millimetre dimension is rejected at the wire, not rounded to 0 at the bind", () => {
    // length/width/height_mm are INTEGER columns with CHECK (x IS NULL OR x > 0).
    // .positive() would admit 0.4, the writer's half-up round would make it 0, and D1
    // would answer with a 500 instead of a 400 naming the field.
    for (const field of ["length_mm", "width_mm", "height_mm"]) {
      const tooSmall = productCurationPrefillEntrySchema.safeParse({
        atlas_product_id: "prod-1",
        [field]: 0.4,
      });
      expect(tooSmall.success).toBe(false);

      const smallest = productCurationPrefillEntrySchema.safeParse({
        atlas_product_id: "prod-1",
        [field]: 1,
      });
      expect(smallest.success).toBe(true);
    }
  });

  it("9. weight_kg keeps .positive() — a fractional kilogram is legitimate on a REAL column", () => {
    const fractional = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      weight_kg: 0.4,
    });
    expect(fractional.success).toBe(true);

    const zero = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "prod-1",
      weight_kg: 0,
    });
    expect(zero.success).toBe(false);
  });

  it("10. cell_count and design_life_years must be positive integers", () => {
    for (const field of ["cell_count", "design_life_years"]) {
      expect(
        productCurationPrefillEntrySchema.safeParse({
          atlas_product_id: "prod-1",
          [field]: 6.5,
        }).success,
      ).toBe(false);
      expect(
        productCurationPrefillEntrySchema.safeParse({
          atlas_product_id: "prod-1",
          [field]: 0,
        }).success,
      ).toBe(false);
    }
  });

  it("11. an empty atlas_product_id is rejected", () => {
    const result = productCurationPrefillEntrySchema.safeParse({
      atlas_product_id: "",
      cell_count: 6,
    });
    expect(result.success).toBe(false);
  });

  it("12. a duplicate atlas_product_id across two entries is rejected, and the message names the id", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_curation_prefill: [
        { atlas_product_id: "prod-dup", cell_count: 6 },
        { atlas_product_id: "prod-dup", cell_count: 4 },
      ],
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(JSON.stringify(result.error.issues)).toContain("prod-dup");
    }
  });

  it("13. two DIFFERENT product ids in one dump are accepted", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      product_curation_prefill: [
        { atlas_product_id: "prod-a", cell_count: 6 },
        { atlas_product_id: "prod-b", cell_count: 4 },
      ],
    });
    expect(result.success).toBe(true);
  });

  it("14. kbIngestDumpSchema stays NON-strict at the top level — an unrelated legacy key does not break an existing emitter", () => {
    const result = kbIngestDumpSchema.safeParse({
      run_id: "kb-run-1",
      some_future_atlas_key: [{ anything: true }],
      product_curation_prefill: [{ atlas_product_id: "prod-1", cell_count: 6 }],
    });
    expect(result.success).toBe(true);
  });
});
