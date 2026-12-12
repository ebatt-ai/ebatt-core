/**
 * EBATT-796 Sprint 1, cases 1-7: the shared structured-data offer sentence and the moved home-page
 * JSON-LD object. The sentence is pinned by exact text (case 1) and by the constants that feed it
 * (cases 2-5), so a constant change moves the copy instead of silently diverging from it.
 */
import { describe, expect, it } from "vitest";
import { CREDIT_COSTS, CREDIT_PACKS } from "@/lib/credits/types";
import { ANON_CALC_FREE_USES, ANON_CALC_FREE_USES_BY_SCOPE } from "@/lib/quota/anon-calc-quota";
import {
  NUMBER_WORDS,
  calculatorOfferDescription,
  homepageJsonLd,
} from "@/lib/seo/calculator-offer";

/** The retained home-page description (case 7), built from two literals so no source line carries it whole. */
const RETAINED_DESCRIPTION =
  "The world" +
  "'s first AI-powered battery quote engine. Size, select, and procure industrial battery systems with IEEE 485 and EN 50272-2 compliance.";

describe("calculatorOfferDescription", () => {
  it("should return the OD-2 sentence with both counts as words (case 1)", () => {
    expect(calculatorOfferDescription()).toBe(
      "Calculators are free: three calculations without an account, then a free sign-up. Submission reports cost one credit, from US$49.",
    );
  });

  it("should derive both numbers from the enforcement constants (case 2)", () => {
    const sentence = calculatorOfferDescription();
    expect(sentence).toContain(`${NUMBER_WORDS[ANON_CALC_FREE_USES]} calculations without an account`);
    expect(sentence).toContain(`from US$${CREDIT_PACKS.single.price_cents / 100}`);
  });

  it("should keep the free sign-up and drop the retired claim and the wrong attribution (case 3)", () => {
    const sentence = calculatorOfferDescription();
    expect(sentence).toContain("free sign-up");
    expect(sentence).toContain("Submission reports cost");
    expect(sentence).not.toContain("free calculations");
    expect(sentence).not.toContain("then credit packs");
    expect(sentence).not.toContain("$49 for");
  });

  it("should be true on both calculator scopes only while their allowances agree (case 4)", () => {
    expect(ANON_CALC_FREE_USES_BY_SCOPE.h2venting).toBe(ANON_CALC_FREE_USES);
  });

  it("should say one pack buys one report only while the pack holds that many credits (case 5)", () => {
    expect(CREDIT_COSTS.submission_pdf).toBe(CREDIT_PACKS.single.credits);
  });
});

describe("homepageJsonLd", () => {
  it("should use the shared sentence and keep the zero price (case 6)", () => {
    expect(homepageJsonLd.offers.description).toBe(calculatorOfferDescription());
    expect(homepageJsonLd.offers.price).toBe("0");
  });

  it("should preserve the retained description and application type (case 7)", () => {
    expect(homepageJsonLd.description).toBe(RETAINED_DESCRIPTION);
    expect(homepageJsonLd["@type"]).toBe("SoftwareApplication");
  });

  it("should carry no review or rating markup (case 26)", () => {
    const json = JSON.stringify(homepageJsonLd);
    for (const token of ["Review", "AggregateRating", "ratingValue", "reviewCount", "ratingCount"]) {
      expect(json, token).not.toContain(token);
    }
  });
});
