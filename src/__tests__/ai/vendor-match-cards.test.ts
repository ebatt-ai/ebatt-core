/**
 * BUG-FIX-123: regression test pinning the formatPrice unit semantics.
 * price_amount is whole units of currency_code, NOT cents. A row stored as
 * 4200 AUD must render as '4,200 AUD', NEVER '42.00 AUD'.
 */
import { describe, it, expect } from "vitest";
import { formatPrice } from "@/components/ai/cards/vendor-match-cards";

describe("formatPrice (BUG-FIX-123)", () => {
  it("renders 4200 AUD as whole units, not cents", () => {
    const out = formatPrice(4200, "AUD");
    expect(out).toBe("4,200 AUD");
    expect(out).not.toBe("42.00 AUD");
  });

  it("renders 380 AUD as whole units", () => {
    expect(formatPrice(380, "AUD")).toBe("380 AUD");
  });

  it("renders 5800 AUD as whole units", () => {
    expect(formatPrice(5800, "AUD")).toBe("5,800 AUD");
  });

  it("returns 'POA' when amount is null", () => {
    expect(formatPrice(null, "AUD")).toBe("POA");
    expect(formatPrice(null, null)).toBe("POA");
  });

  it("omits currency suffix when currency is null", () => {
    expect(formatPrice(4200, null)).toBe("4,200");
  });
});
