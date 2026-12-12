import { describe, it, expect } from "vitest";
import { listCabinetsQuerySchema } from "@/lib/cabinets/schemas";
import { CABINET_CATEGORIES, CABINET_CATEGORY_LABELS } from "@/lib/cabinets/types";

describe("listCabinetsQuerySchema", () => {
  it("should accept valid category", () => {
    const result = listCabinetsQuerySchema.safeParse({ category: "telecom" });
    expect(result.success).toBe(true);
  });

  it("should accept undefined category", () => {
    const result = listCabinetsQuerySchema.safeParse({});
    expect(result.success).toBe(true);
  });

  it("should accept all valid categories", () => {
    for (const cat of CABINET_CATEGORIES) {
      const result = listCabinetsQuerySchema.safeParse({ category: cat });
      expect(result.success).toBe(true);
    }
  });

  it("should reject invalid category", () => {
    const result = listCabinetsQuerySchema.safeParse({
      category: "invalid_category",
    });
    expect(result.success).toBe(false);
  });
});

describe("CABINET_CATEGORIES", () => {
  it("should have 4 categories", () => {
    expect(CABINET_CATEGORIES).toHaveLength(4);
  });

  it("should have labels for all categories", () => {
    for (const cat of CABINET_CATEGORIES) {
      expect(CABINET_CATEGORY_LABELS[cat]).toBeTruthy();
    }
  });
});
