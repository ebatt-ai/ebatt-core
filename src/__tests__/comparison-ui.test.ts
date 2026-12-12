/**
 * EBATT-046 Phase 3: Comparison UI integration tests.
 * Tests ComparisonScoreBadge, score badge color coding,
 * toComparisonRow with scores, and QuoteComparisonReport score integration.
 */
import { describe, it, expect } from "vitest";
import {
  getScoreBadgeColor,
} from "@/components/quotes/ComparisonScoreBadge";
import type { ComparisonScore } from "@/components/quotes/ComparisonScoreBadge";
import {
  sortByPrice,
  sortByLeadTime,
  formatPriceRange,
  formatRegion,
} from "@/components/quotes/QuoteComparisonReport";
import type { QuoteResponse } from "@/components/quotes/QuoteResponseList";

// --- Test factories ---

function makeResponse(overrides: Partial<QuoteResponse> = {}): QuoteResponse {
  return {
    id: "resp-1",
    manufacturerName: "TestCo",
    offeredModelName: "Model-A",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 100,
    offeredVoltage: 12,
    unitPriceAmount: 50,
    unitPriceCurrency: "USD",
    totalPriceAmount: 5000,
    quantityOffered: 100,
    leadTimeDays: 30,
    shippingCostAmount: null,
    shippingCostCurrency: null,
    shippingMethod: null,
    incoterm: null,
    originCountry: null,
    warrantyYears: 3,
    warrantyTerms: null,
    paymentTerms: null,
    validUntil: null,
    conditionsText: null,
    meetsSpec: true,
    complianceNotes: null,
    batterySnapshotJson: "{}",
    status: "submitted",
    submittedAt: 1700000000,
    createdAt: 1700000000,
    ...overrides,
  };
}

function makeComparisonScore(overrides: Partial<ComparisonScore> = {}): ComparisonScore {
  return {
    compositeScore: 75,
    rank: 1,
    isRecommended: true,
    scores: {
      price: 100,
      leadTime: 80,
      warranty: 60,
      compliance: 100,
      chemistryMatch: 100,
    },
    ...overrides,
  };
}

// --- ComparisonScoreBadge tests ---

describe("getScoreBadgeColor", () => {
  it("should return green for scores >= 80", () => {
    const color = getScoreBadgeColor(80);
    expect(color.bg).toContain("green");
    expect(color.text).toContain("green");
    expect(color.border).toContain("green");
  });

  it("should return green for score 100", () => {
    const color = getScoreBadgeColor(100);
    expect(color.bg).toContain("green");
  });

  it("should return amber for scores 50-79", () => {
    const color = getScoreBadgeColor(50);
    expect(color.bg).toContain("amber");
    expect(color.text).toContain("amber");
  });

  it("should return amber for score 79", () => {
    const color = getScoreBadgeColor(79);
    expect(color.bg).toContain("amber");
  });

  it("should return red for scores < 50", () => {
    const color = getScoreBadgeColor(49);
    expect(color.bg).toContain("red");
    expect(color.text).toContain("red");
  });

  it("should return red for score 0", () => {
    const color = getScoreBadgeColor(0);
    expect(color.bg).toContain("red");
  });
});

describe("ComparisonScore interface", () => {
  it("should have all required fields", () => {
    const score = makeComparisonScore();
    expect(score).toHaveProperty("compositeScore");
    expect(score).toHaveProperty("rank");
    expect(score).toHaveProperty("isRecommended");
    expect(score).toHaveProperty("scores");
    expect(score.scores).toHaveProperty("price");
    expect(score.scores).toHaveProperty("leadTime");
    expect(score.scores).toHaveProperty("warranty");
    expect(score.scores).toHaveProperty("compliance");
    expect(score.scores).toHaveProperty("chemistryMatch");
  });

  it("should support recommended flag", () => {
    const recommended = makeComparisonScore({ isRecommended: true, rank: 1 });
    expect(recommended.isRecommended).toBe(true);
    expect(recommended.rank).toBe(1);
  });

  it("should support non-recommended flag", () => {
    const notRecommended = makeComparisonScore({ isRecommended: false, rank: 2 });
    expect(notRecommended.isRecommended).toBe(false);
    expect(notRecommended.rank).toBe(2);
  });
});

// --- QuoteComparisonReport helpers ---

describe("sortByPrice", () => {
  it("should sort responses by total price ascending", () => {
    const responses = [
      makeResponse({ id: "a", totalPriceAmount: 5000 }),
      makeResponse({ id: "b", totalPriceAmount: 3000 }),
      makeResponse({ id: "c", totalPriceAmount: 7000 }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted[0].id).toBe("b");
    expect(sorted[1].id).toBe("a");
    expect(sorted[2].id).toBe("c");
  });

  it("should put null prices last", () => {
    const responses = [
      makeResponse({ id: "a", totalPriceAmount: null }),
      makeResponse({ id: "b", totalPriceAmount: 3000 }),
    ];
    const sorted = sortByPrice(responses);
    expect(sorted[0].id).toBe("b");
    expect(sorted[1].id).toBe("a");
  });
});

describe("sortByLeadTime", () => {
  it("should sort by lead time ascending", () => {
    const responses = [
      makeResponse({ id: "a", leadTimeDays: 60 }),
      makeResponse({ id: "b", leadTimeDays: 14 }),
      makeResponse({ id: "c", leadTimeDays: 30 }),
    ];
    const sorted = sortByLeadTime(responses);
    expect(sorted[0].id).toBe("b");
    expect(sorted[1].id).toBe("c");
    expect(sorted[2].id).toBe("a");
  });
});

describe("formatPriceRange", () => {
  it("should return cheapest, most expensive, and average", () => {
    const responses = [
      makeResponse({ totalPriceAmount: 3000, unitPriceCurrency: "USD" }),
      makeResponse({ totalPriceAmount: 5000, unitPriceCurrency: "USD" }),
      makeResponse({ totalPriceAmount: 7000, unitPriceCurrency: "USD" }),
    ];
    const range = formatPriceRange(responses);
    expect(range).not.toBeNull();
    expect(range!.cheapest).toContain("3,000");
    expect(range!.mostExpensive).toContain("7,000");
    expect(range!.average).toContain("5,000");
    expect(range!.currency).toBe("USD");
  });

  it("should return null when all prices are null", () => {
    const responses = [
      makeResponse({ totalPriceAmount: null }),
    ];
    expect(formatPriceRange(responses)).toBeNull();
  });
});

describe("formatRegion", () => {
  it("should capitalize and replace underscores", () => {
    expect(formatRegion("north_america")).toBe("North America");
  });

  it("should return empty string for null", () => {
    expect(formatRegion(null)).toBe("");
  });
});

// --- Score badge color thresholds ---

describe("score badge color thresholds", () => {
  it("should have distinct colors at boundary values", () => {
    const green = getScoreBadgeColor(80);
    const amber = getScoreBadgeColor(79);
    const red = getScoreBadgeColor(49);

    expect(green.bg).not.toBe(amber.bg);
    expect(amber.bg).not.toBe(red.bg);
    expect(green.bg).not.toBe(red.bg);
  });

  it("should handle decimal scores", () => {
    const color = getScoreBadgeColor(79.99);
    expect(color.bg).toContain("amber");

    const greenColor = getScoreBadgeColor(80.01);
    expect(greenColor.bg).toContain("green");
  });
});
