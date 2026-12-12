import { describe, it, expect } from "vitest";
import {
  formatCurrency,
  formatLeadTime,
  getChemistryMatch,
  getResponseStatusColor,
  formatValidUntil,
} from "../components/quotes/QuoteResponseList";

describe("formatCurrency", () => {
  it("should format USD with dollar sign and two decimals", () => {
    expect(formatCurrency(1234.56, "USD")).toBe("$1,234.56");
  });

  it("should format EUR with euro sign", () => {
    expect(formatCurrency(999, "EUR")).toBe("\u20AC999.00");
  });

  it("should format GBP with pound sign", () => {
    expect(formatCurrency(50.1, "GBP")).toBe("\u00A350.10");
  });

  it("should format CNY with yen sign", () => {
    expect(formatCurrency(10000, "CNY")).toBe("\u00A510,000.00");
  });

  it("should format AUD with A$ prefix", () => {
    expect(formatCurrency(250, "AUD")).toBe("A$250.00");
  });

  it("should format NZD with NZ$ prefix", () => {
    expect(formatCurrency(75.5, "NZD")).toBe("NZ$75.50");
  });

  it("should fall back to currency code for unknown currencies", () => {
    expect(formatCurrency(100, "CHF")).toBe("CHF 100.00");
  });

  it("should handle zero amount", () => {
    expect(formatCurrency(0, "USD")).toBe("$0.00");
  });

  it("should handle large numbers with thousand separators", () => {
    expect(formatCurrency(1234567.89, "USD")).toBe("$1,234,567.89");
  });

  it("should round floating point correctly", () => {
    // 0.1 + 0.2 = 0.30000000000000004 in IEEE 754
    expect(formatCurrency(0.1 + 0.2, "USD")).toBe("$0.30");
  });
});

describe("formatLeadTime", () => {
  it("should format 1 day as singular", () => {
    expect(formatLeadTime(1)).toBe("1 day");
  });

  it("should format days under 7 as plural days", () => {
    expect(formatLeadTime(5)).toBe("5 days");
  });

  it("should format exactly 7 days as 1 week", () => {
    expect(formatLeadTime(7)).toBe("1 week");
  });

  it("should format 14 days as 2 weeks", () => {
    expect(formatLeadTime(14)).toBe("2 weeks");
  });

  it("should round up partial weeks", () => {
    expect(formatLeadTime(10)).toBe("2 weeks");
  });

  it("should round 8 days up to 2 weeks", () => {
    expect(formatLeadTime(8)).toBe("2 weeks");
  });

  it("should format 21 days as 3 weeks", () => {
    expect(formatLeadTime(21)).toBe("3 weeks");
  });
});

describe("getChemistryMatch", () => {
  it("should return match when chemistries are equal", () => {
    expect(getChemistryMatch("VRLA", "VRLA")).toBe("match");
  });

  it("should return match case-insensitively", () => {
    expect(getChemistryMatch("vrla", "VRLA")).toBe("match");
  });

  it("should return mismatch when chemistries differ", () => {
    expect(getChemistryMatch("LiFePO4", "VRLA")).toBe("mismatch");
  });

  it("should return no_preference when requested is null", () => {
    expect(getChemistryMatch("VRLA", null)).toBe("no_preference");
  });

  it("should return no_preference when requested is 'any'", () => {
    expect(getChemistryMatch("VRLA", "any")).toBe("no_preference");
  });
});

describe("getResponseStatusColor", () => {
  it("should return blue for submitted status", () => {
    const result = getResponseStatusColor("submitted");
    expect(result.label).toBe("Submitted");
    expect(result.text).toBe("text-blue-300");
  });

  it("should return amber for under_review status", () => {
    const result = getResponseStatusColor("under_review");
    expect(result.label).toBe("Under Review");
    expect(result.text).toBe("text-amber-300");
  });

  it("should return green for accepted status", () => {
    const result = getResponseStatusColor("accepted");
    expect(result.label).toBe("Accepted");
    expect(result.text).toBe("text-green-300");
  });

  it("should return red for rejected status", () => {
    const result = getResponseStatusColor("rejected");
    expect(result.label).toBe("Rejected");
    expect(result.text).toBe("text-red-300");
  });

  it("should return gray for withdrawn status", () => {
    const result = getResponseStatusColor("withdrawn");
    expect(result.label).toBe("Withdrawn");
    expect(result.text).toBe("text-gray-400");
  });

  it("should return red for expired status", () => {
    const result = getResponseStatusColor("expired");
    expect(result.label).toBe("Expired");
    expect(result.text).toBe("text-red-300");
  });

  it("should return fallback for unknown status", () => {
    const result = getResponseStatusColor("unknown_status");
    expect(result.label).toBe("unknown_status");
    expect(result.text).toBe("text-slate-300");
  });
});

describe("formatValidUntil", () => {
  it("should return null for null input", () => {
    expect(formatValidUntil(null)).toBeNull();
  });

  it("should format unix timestamp to readable date string", () => {
    // 2026-06-15T12:00:00Z = 1781611200 (noon UTC avoids timezone date shift)
    const result = formatValidUntil(1781611200);
    expect(result).toContain("Jun");
    expect(result).toContain("2026");
  });

  it("should return a non-null string for valid timestamp", () => {
    // 2026-01-01T12:00:00Z = 1767268800
    const result = formatValidUntil(1767268800);
    expect(result).not.toBeNull();
    expect(result).toContain("2026");
  });
});
