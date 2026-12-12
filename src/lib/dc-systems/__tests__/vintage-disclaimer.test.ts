/**
 * EBATT-678 Sprint 4, §4.8 — the row-derived vintage copy.
 *
 * Case 1 pins the custodian case byte-for-byte against the shipped PDF export
 * (A8: the PDF fixture and the content oracle are not edited; this test proves
 * `pricingDisclaimerFor` still reproduces the string they assert).
 */
import { describe, it, expect } from "vitest";
import { PRICING_DISCLAIMER } from "@/components/tools/DcSystemConfigReportPDF";
import {
  DCSC_PAGE_VINTAGE_NOTICE,
  NO_VINTAGE_PRICING_NOTE,
  pricingDisclaimerFor,
} from "@/lib/dc-systems/vintage-disclaimer";

const CUSTODIAN = { dataVintage: "2019-2020" };

describe("pricingDisclaimerFor (EBATT-678)", () => {
  it("returns the shipped PRICING_DISCLAIMER byte-for-byte for two custodian rows", () => {
    expect(pricingDisclaimerFor([CUSTODIAN, CUSTODIAN])).toBe(PRICING_DISCLAIMER);
    expect(pricingDisclaimerFor([CUSTODIAN, null])).toBe(PRICING_DISCLAIMER);
  });

  it("sorts unique vintages ascending and prints the en dash", () => {
    expect(pricingDisclaimerFor([{ dataVintage: "2026" }, CUSTODIAN])).toBe(
      "Vendor catalog data is 2019–2020 and 2026 vintage; all pricing is indicative.",
    );
    expect(pricingDisclaimerFor([{ dataVintage: "2026" }, { dataVintage: "2026" }])).toBe(
      "Vendor catalog data is 2026 vintage; all pricing is indicative.",
    );
  });

  it("falls back to the no-vintage note when no shown row names one", () => {
    expect(pricingDisclaimerFor([null, null])).toBe(NO_VINTAGE_PRICING_NOTE);
    expect(pricingDisclaimerFor([{ dataVintage: "" }, {}])).toBe(NO_VINTAGE_PRICING_NOTE);
    expect(pricingDisclaimerFor([])).toBe(NO_VINTAGE_PRICING_NOTE);
  });

  it("page notice keeps the substrings the page probes assert", () => {
    expect(DCSC_PAGE_VINTAGE_NOTICE).toContain("2019–2020 vintage");
    expect(DCSC_PAGE_VINTAGE_NOTICE).toContain("indicative");
    expect(DCSC_PAGE_VINTAGE_NOTICE).toContain("publisher systems show their own vintage");
  });
});
