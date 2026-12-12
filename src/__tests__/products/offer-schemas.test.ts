/**
 * EBATT-689 Sprint 3 (SPEC §5 Sprint 3 V1–V5, plan §4.3/§13.4): the POST /api/v1/offers body schema.
 *
 * Pure zod, no DB: the contract for the write sprint (Sprint 4/5) is pinned here so the writer and
 * the POST route cannot drift from it. Proves both product forms, `.strict()` on the input and the
 * product/territory objects, the stock/validity refinements, and the integer-minor-unit and
 * currency vocabularies (ADR-052 decision 1).
 */
import { describe, expect, it } from "vitest";
import { INCOTERMS } from "@/lib/quotes/incoterms";
import { OFFER_CURRENCIES } from "@/lib/products/offer-types";
import { offerInputSchema } from "@/lib/products/schemas";

const VALID = { product: { id: "prd_x" }, currency: "AUD", incoterm: "FOB", originCountry: "CN" };

describe("offerInputSchema (V1–V5)", () => {
  it("V1: both product forms parse, and the defaults are stored-shape values", () => {
    const byId = offerInputSchema.safeParse(VALID);
    expect(byId.success).toBe(true);
    if (byId.success) {
      expect(byId.data.priceBasis).toBe("unit");
      expect(byId.data.moq).toBe(1);
      expect(byId.data.visibility).toBe("public");
    }

    const byBrand = offerInputSchema.safeParse({
      product: { brand: "Eltek", modelNumber: "241122.125", category: "rectifier_module", name: "Flatpack" },
      currency: "AUD", incoterm: "FOB", originCountry: "CN",
    });
    expect(byBrand.success).toBe(true);
    if (byBrand.success) expect(byBrand.data.product).toMatchObject({ brand: "Eltek", category: "rectifier_module" });
  });

  it("V2: an unknown key is rejected on the input and on either product form", () => {
    expect(offerInputSchema.safeParse({ ...VALID, extra: true }).success).toBe(false);
    expect(
      offerInputSchema.safeParse({ product: { id: "prd_x", extra: true }, currency: "AUD", incoterm: "FOB", originCountry: "CN" }).success,
    ).toBe(false);
    expect(
      offerInputSchema.safeParse({
        product: { brand: "Eltek", modelNumber: "M-1", category: "battery", name: "B", extra: true },
        currency: "AUD", incoterm: "FOB", originCountry: "CN",
      }).success,
    ).toBe(false);
  });

  it("V3: stock needs its date; money is a non-negative integer in a known currency", () => {
    const undated = offerInputSchema.safeParse({ ...VALID, stockQty: 5 });
    expect(undated.success).toBe(false);
    if (!undated.success) expect(undated.error.issues.map((issue) => issue.path.join("."))).toContain("stockAsOf");

    expect(
      offerInputSchema.safeParse({ ...VALID, stockQty: 5, stockAsOf: "2026-11-13T00:00:00Z" }).success,
    ).toBe(true);
    expect(offerInputSchema.safeParse({ ...VALID, priceMinor: 1.5 }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...VALID, priceMinor: -1 }).success).toBe(false);
    expect(offerInputSchema.safeParse({ product: { id: "prd_x" }, currency: "XYZ", incoterm: "FOB", originCountry: "CN" }).success).toBe(false);
    expect(OFFER_CURRENCIES).toContain("AUD");
  });

  it("V4: validFrom must be strictly before validUntil", () => {
    for (const [validFrom, validUntil] of [
      ["2026-11-13T00:00:00Z", "2026-11-13T00:00:00Z"],
      ["2026-12-01T00:00:00Z", "2026-11-13T00:00:00Z"],
    ]) {
      const result = offerInputSchema.safeParse({ ...VALID, validFrom, validUntil });
      expect(result.success).toBe(false);
      if (!result.success) expect(result.error.issues.map((issue) => issue.path.join("."))).toContain("validUntil");
    }
    expect(
      offerInputSchema.safeParse({
        ...VALID, validFrom: "2026-11-13T00:00:00Z", validUntil: "2026-12-13T00:00:00Z",
      }).success,
    ).toBe(true);
  });

  it("V5: territories are upper-case ISO country codes, at most 50, with no unknown key", () => {
    expect(offerInputSchema.safeParse({ ...VALID, territories: [{ country: "au", region: null }] }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...VALID, territories: [{ country: "AU", region: "NSW" }] }).success).toBe(true);
    expect(
      offerInputSchema.safeParse({
        ...VALID, territories: Array.from({ length: 51 }, () => ({ country: "AU", region: null })),
      }).success,
    ).toBe(false);
    expect(
      offerInputSchema.safeParse({ ...VALID, territories: [{ country: "AU", region: null, extra: true }] }).success,
    ).toBe(false);
  });

  it("V6 (EBATT-805): incoterm and originCountry are required and vocabulary-checked", () => {
    const { incoterm: _term, ...noIncoterm } = VALID;
    const missingTerm = offerInputSchema.safeParse(noIncoterm);
    expect(missingTerm.success).toBe(false);
    if (!missingTerm.success) expect(missingTerm.error.issues.map((issue) => issue.path.join("."))).toContain("incoterm");

    const { originCountry: _origin, ...noOrigin } = VALID;
    const missingOrigin = offerInputSchema.safeParse(noOrigin);
    expect(missingOrigin.success).toBe(false);
    if (!missingOrigin.success) expect(missingOrigin.error.issues.map((issue) => issue.path.join("."))).toContain("originCountry");

    expect(offerInputSchema.safeParse({ ...VALID, originCountry: "cn" }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...VALID, originCountry: "CHN" }).success).toBe(false);
    expect(offerInputSchema.safeParse({ ...VALID, incoterm: "XYZ" }).success).toBe(false);

    for (const term of INCOTERMS) {
      expect(offerInputSchema.safeParse({ ...VALID, incoterm: term }).success, term).toBe(true);
    }
    expect(offerInputSchema.safeParse({ ...VALID, originCountry: "AU" }).success).toBe(true);
  });
});
