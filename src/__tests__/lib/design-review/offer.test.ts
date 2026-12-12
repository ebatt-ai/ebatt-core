import { describe, expect, it } from "vitest";
import {
  DESIGN_REVIEW_CURRENCY,
  evaluateDesignReviewOffer,
  getDesignReviewOffer,
  REVIEWED_DESIGN_ENABLED_ENV,
  REVIEWED_DESIGN_PRICE_MINOR_ENV,
} from "@/lib/design-review/offer";
import {
  DESIGN_REVIEW_TERMS,
  DESIGN_REVIEW_TERMS_LEGAL_STATUS,
  DESIGN_REVIEW_TERMS_VERSION,
} from "@/lib/design-review/terms";

const PRICE_LITERAL = "12345";

describe("evaluateDesignReviewOffer", () => {
  it("reports switched_off before it looks at anything else", () => {
    const offer = evaluateDesignReviewOffer({
      enabled: false,
      termsVersion: "terms@1",
      priceRaw: PRICE_LITERAL,
    });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("switched_off");
    expect(offer.priceMinor).toBe(12345);
  });

  it("stays off with draft terms even when enabled with a price", () => {
    const offer = evaluateDesignReviewOffer({
      enabled: true,
      termsVersion: "draft-0",
      priceRaw: PRICE_LITERAL,
    });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("terms_draft");
  });

  it("reports price_unset when no price is supplied", () => {
    const offer = evaluateDesignReviewOffer({
      enabled: true,
      termsVersion: "terms@1",
      priceRaw: undefined,
    });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("price_unset");
    expect(offer.priceMinor).toBeNull();
  });

  it("reports price_unset when the price is zero", () => {
    const offer = evaluateDesignReviewOffer({
      enabled: true,
      termsVersion: "terms@1",
      priceRaw: "0",
    });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("price_unset");
  });

  it.each(["1.5", "abc", "-5", "0500"])(
    "reports price_unset for the non-price string %s",
    (priceRaw) => {
      const offer = evaluateDesignReviewOffer({
        enabled: true,
        termsVersion: "terms@1",
        priceRaw,
      });
      expect(offer.onSale).toBe(false);
      expect(offer.reason).toBe("price_unset");
      expect(offer.priceMinor).toBeNull();
    },
  );

  it("is on sale with enabled, non-draft terms and a positive safe integer", () => {
    const offer = evaluateDesignReviewOffer({
      enabled: true,
      termsVersion: "terms@1",
      priceRaw: PRICE_LITERAL,
    });
    expect(offer).toEqual({
      onSale: true,
      reason: null,
      priceMinor: 12345,
      currency: "USD",
      termsVersion: "terms@1",
    });
  });
});

describe("getDesignReviewOffer", () => {
  it("is off when the switch is absent", () => {
    const offer = getDesignReviewOffer({});
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("switched_off");
  });

  it.each(["TRUE", "1", "true "])("is off for the non-exact switch value %j", (value) => {
    const offer = getDesignReviewOffer({ [REVIEWED_DESIGN_ENABLED_ENV]: value });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("switched_off");
  });

  it("is off with draft terms even when switched on with a price", () => {
    const offer = getDesignReviewOffer({
      [REVIEWED_DESIGN_ENABLED_ENV]: "true",
      [REVIEWED_DESIGN_PRICE_MINOR_ENV]: PRICE_LITERAL,
    });
    expect(offer.onSale).toBe(false);
    expect(offer.reason).toBe("terms_draft");
    expect(offer.currency).toBe(DESIGN_REVIEW_CURRENCY);
  });
});

describe("draft terms", () => {
  it("pin the draft version, the draft legal status and the quote-free text", () => {
    expect(DESIGN_REVIEW_TERMS_VERSION.startsWith("draft")).toBe(true);
    expect(DESIGN_REVIEW_TERMS.version).toBe(DESIGN_REVIEW_TERMS_VERSION);
    expect(DESIGN_REVIEW_TERMS.legalStatus).toBe("draft");
    expect(DESIGN_REVIEW_TERMS_LEGAL_STATUS).toBe("draft");
    expect(DESIGN_REVIEW_TERMS.sections.length).toBeGreaterThan(0);

    const text = DESIGN_REVIEW_TERMS.sections
      .map((section) => `${section.heading} ${section.body}`)
      .join(" ");
    expect(/(?:US\$|USD|\$)\s*\d|\d+(?:\.\d{2})?\s*(?:USD|dollars?)/i.test(text)).toBe(false);
  });
});
