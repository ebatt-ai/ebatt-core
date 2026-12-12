/**
 * Tests for the quote comparison engine (EBATT-046 Phase 1).
 * Covers scoring math, edge cases, currency grouping, tiebreaking, weights.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock server-only before importing engine
vi.mock("server-only", () => ({}));

import { compareQuoteResponses } from "@/lib/quotes/comparison-engine";
import { DEFAULT_WEIGHTS, comparisonWeightsSchema } from "@/lib/quotes/comparison-schemas";
import type { ComparisonWeights } from "@/lib/quotes/comparison-schemas";
import type { QuoteRequestRow, QuoteResponseRow } from "@/lib/quotes/queries";

// --- Test data factories ---

function makeQuoteRequest(overrides: Partial<QuoteRequestRow> = {}): QuoteRequestRow {
  return {
    id: "q-1",
    userId: "u-1",
    buyerName: null,
    buyerCompany: null,
    title: "Test Quote",
    sourceType: "manual",
    sourceDataJson: null,
    chemistry: "VRLA",
    systemVoltage: 48,
    minCapacityAh: 100,
    quantity: 10,
    cellsPerString: null,
    applicationType: null,
    deliveryRegion: null,
    deliveryCountry: null,
    deliveryCity: null,
    requiredByDate: null,
    urgency: "standard",
    requirementsText: null,
    designConstraintsJson: null,
    status: "sent",
    sentAt: 1700000000,
    expiresAt: 1702000000,
    responseCount: 0,
    acceptedResponseId: null,
    acceptedAt: null,
    createdAt: 1700000000,
    updatedAt: 1700000000,
    projectId: null,
    orgId: null,
    siteId: null,
    standardSystemId: null,
    standardSystemVersion: null,
    ...overrides,
  };
}

function makeResponse(overrides: Partial<QuoteResponseRow> = {}): QuoteResponseRow {
  return {
    id: "r-1",
    quoteRequestId: "q-1",
    manufacturerId: 1,
    manufacturerName: "Manufacturer A",
    offeredModelName: "Model X",
    offeredChemistry: "VRLA",
    offeredCapacityAh: 100,
    offeredVoltage: 48,
    unitPriceAmount: 100,
    unitPriceCurrency: "USD",
    totalPriceAmount: 1000,
    quantityOffered: 10,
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

// --- Tests ---

describe("comparison-schemas", () => {
  it("should accept default weights", () => {
    const result = comparisonWeightsSchema.safeParse(DEFAULT_WEIGHTS);
    expect(result.success).toBe(true);
  });

  it("should reject weights not summing to 100", () => {
    const result = comparisonWeightsSchema.safeParse({
      price: 50,
      leadTime: 25,
      warranty: 15,
      compliance: 15,
      chemistryMatch: 10,
    });
    expect(result.success).toBe(false);
  });

  it("should accept custom weights summing to 100", () => {
    const result = comparisonWeightsSchema.safeParse({
      price: 50,
      leadTime: 20,
      warranty: 10,
      compliance: 10,
      chemistryMatch: 10,
    });
    expect(result.success).toBe(true);
  });
});

describe("compareQuoteResponses", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-07T00:00:00Z"));
  });

  describe("basic scoring with 2 responses", () => {
    it("should rank cheaper response higher when all else equal", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", totalPriceAmount: 1500, manufacturerName: "Expensive Co" }),
        makeResponse({ id: "r-2", totalPriceAmount: 1000, manufacturerName: "Cheap Co" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].responseId).toBe("r-2");
      expect(result.scoredResponses[0].isRecommended).toBe(true);
      expect(result.scoredResponses[0].rank).toBe(1);
      expect(result.scoredResponses[1].responseId).toBe("r-1");
      expect(result.scoredResponses[1].isRecommended).toBe(false);
      expect(result.scoredResponses[1].rank).toBe(2);
    });

    it("should compute correct price scores", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", totalPriceAmount: 2000 }),
        makeResponse({ id: "r-2", totalPriceAmount: 1000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const cheap = result.scoredResponses.find((s) => s.responseId === "r-2")!;
      const expensive = result.scoredResponses.find((s) => s.responseId === "r-1")!;

      expect(cheap.scores.price).toBe(100);
      expect(expensive.scores.price).toBe(0);
    });

    it("should score shorter lead time higher", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", leadTimeDays: 60, totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", leadTimeDays: 30, totalPriceAmount: 1000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const fast = result.scoredResponses.find((s) => s.responseId === "r-2")!;
      const slow = result.scoredResponses.find((s) => s.responseId === "r-1")!;

      expect(fast.scores.leadTime).toBe(100);
      expect(slow.scores.leadTime).toBe(0);
    });

    it("should score longer warranty higher", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", warrantyYears: 2, totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", warrantyYears: 5, totalPriceAmount: 1000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const long = result.scoredResponses.find((s) => s.responseId === "r-2")!;
      const short = result.scoredResponses.find((s) => s.responseId === "r-1")!;

      expect(long.scores.warranty).toBe(100);
      expect(short.scores.warranty).toBe(40);
    });
  });

  describe("single response edge case", () => {
    it("should give single response all 100 scores (same price/lead group)", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", meetsSpec: true }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.singleResponse).toBe(true);
      expect(result.scoredResponses).toHaveLength(1);
      expect(result.scoredResponses[0].scores.price).toBe(100);
      expect(result.scoredResponses[0].scores.leadTime).toBe(100);
      expect(result.scoredResponses[0].isRecommended).toBe(true);
      expect(result.scoredResponses[0].rank).toBe(1);
    });
  });

  describe("division by zero guards", () => {
    it("should score all 100 when all responses have same price", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", totalPriceAmount: 1000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.price).toBe(100);
      expect(result.scoredResponses[1].scores.price).toBe(100);
    });

    it("should score all 100 when all responses have same lead time", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", leadTimeDays: 30 }),
        makeResponse({ id: "r-2", leadTimeDays: 30 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.leadTime).toBe(100);
      expect(result.scoredResponses[1].scores.leadTime).toBe(100);
    });
  });

  describe("null value handling", () => {
    it("should score null totalPriceAmount as 0", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", totalPriceAmount: null }),
        makeResponse({ id: "r-2", totalPriceAmount: 1000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const nullPrice = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      expect(nullPrice.scores.price).toBe(0);
    });

    it("should score null warrantyYears as 0", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", warrantyYears: null }),
        makeResponse({ id: "r-2", warrantyYears: 5 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const noWarranty = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      expect(noWarranty.scores.warranty).toBe(0);
    });

    it("should score null meetsSpec as 0", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", meetsSpec: null }),
        makeResponse({ id: "r-2", meetsSpec: true }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const nullSpec = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      const meetsSpec = result.scoredResponses.find((s) => s.responseId === "r-2")!;

      expect(nullSpec.scores.compliance).toBe(0);
      expect(meetsSpec.scores.compliance).toBe(100);
    });

    it("should score all null warranties as 0", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", warrantyYears: null }),
        makeResponse({ id: "r-2", warrantyYears: null }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.warranty).toBe(0);
      expect(result.scoredResponses[1].scores.warranty).toBe(0);
    });
  });

  describe("compliance scoring", () => {
    it("should score meetsSpec true as 100 and false as 0", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", meetsSpec: true }),
        makeResponse({ id: "r-2", meetsSpec: false }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const passes = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      const fails = result.scoredResponses.find((s) => s.responseId === "r-2")!;

      expect(passes.scores.compliance).toBe(100);
      expect(fails.scores.compliance).toBe(0);
    });
  });

  describe("chemistry match scoring", () => {
    it("should score matching chemistry as 100", () => {
      const quote = makeQuoteRequest({ chemistry: "VRLA" });
      const responses = [
        makeResponse({ id: "r-1", offeredChemistry: "VRLA" }),
        makeResponse({ id: "r-2", offeredChemistry: "LiFePO4" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const match = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      const mismatch = result.scoredResponses.find((s) => s.responseId === "r-2")!;

      expect(match.scores.chemistryMatch).toBe(100);
      expect(mismatch.scores.chemistryMatch).toBe(0);
    });

    it("should score all 100 when no chemistry preference", () => {
      const quote = makeQuoteRequest({ chemistry: null });
      const responses = [
        makeResponse({ id: "r-1", offeredChemistry: "VRLA" }),
        makeResponse({ id: "r-2", offeredChemistry: "LiFePO4" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.chemistryMatch).toBe(100);
      expect(result.scoredResponses[1].scores.chemistryMatch).toBe(100);
    });

    it("should score all 100 when chemistry is 'any'", () => {
      const quote = makeQuoteRequest({ chemistry: "any" });
      const responses = [
        makeResponse({ id: "r-1", offeredChemistry: "VRLA" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.chemistryMatch).toBe(100);
    });

    it("should match case-insensitively", () => {
      const quote = makeQuoteRequest({ chemistry: "vrla" });
      const responses = [
        makeResponse({ id: "r-1", offeredChemistry: "VRLA" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].scores.chemistryMatch).toBe(100);
    });
  });

  describe("cross-currency handling", () => {
    it("should flag cross-currency warning when currencies differ", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", unitPriceCurrency: "USD", totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", unitPriceCurrency: "EUR", totalPriceAmount: 900 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.crossCurrencyWarning).toBe(true);
    });

    it("should not flag when all same currency", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", unitPriceCurrency: "USD" }),
        makeResponse({ id: "r-2", unitPriceCurrency: "USD" }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.crossCurrencyWarning).toBe(false);
    });

    it("should score within currency groups independently", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", unitPriceCurrency: "USD", totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", unitPriceCurrency: "USD", totalPriceAmount: 2000 }),
        makeResponse({ id: "r-3", unitPriceCurrency: "EUR", totalPriceAmount: 800 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const usdCheap = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      const usdExpensive = result.scoredResponses.find((s) => s.responseId === "r-2")!;
      const eur = result.scoredResponses.find((s) => s.responseId === "r-3")!;

      // USD group: r-1 = 100, r-2 = 0
      expect(usdCheap.scores.price).toBe(100);
      expect(usdExpensive.scores.price).toBe(0);
      // EUR group: single response = 100
      expect(eur.scores.price).toBe(100);
    });
  });

  describe("tiebreaking", () => {
    it("should tiebreak by price when composite scores are equal", () => {
      const quote = makeQuoteRequest({ chemistry: null });
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1500,
          leadTimeDays: 30,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "A Co",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "B Co",
        }),
      ];

      // With same lead/warranty/compliance, price will differ.
      // But if we force identical composite via all-100-except-price-differs,
      // the tiebreak applies. Let's test with truly identical composites.
      // Use weights that make composite equal despite different prices:
      const weights: ComparisonWeights = {
        price: 0,
        leadTime: 40,
        warranty: 20,
        compliance: 20,
        chemistryMatch: 20,
      };

      const result = compareQuoteResponses(responses, quote, weights);

      // Both have composite = 100 (price weight is 0), tiebreak by price
      expect(result.scoredResponses[0].responseId).toBe("r-2"); // cheaper
      expect(result.scoredResponses[1].responseId).toBe("r-1");
    });

    it("should tiebreak by lead time when price is also tied", () => {
      const quote = makeQuoteRequest({ chemistry: null });
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1000,
          leadTimeDays: 60,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "A Co",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "B Co",
        }),
      ];

      const weights: ComparisonWeights = {
        price: 0,
        leadTime: 0,
        warranty: 40,
        compliance: 30,
        chemistryMatch: 30,
      };

      const result = compareQuoteResponses(responses, quote, weights);

      // Composite equal, same price, tiebreak by lead time
      expect(result.scoredResponses[0].responseId).toBe("r-2"); // faster
    });

    it("should tiebreak by manufacturer name when all else tied", () => {
      const quote = makeQuoteRequest({ chemistry: null });
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "Zebra Corp",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 3,
          meetsSpec: true,
          manufacturerName: "Alpha Inc",
        }),
      ];

      const result = compareQuoteResponses(responses, quote);

      // Everything equal, tiebreak by name alphabetically
      expect(result.scoredResponses[0].manufacturerName).toBe("Alpha Inc");
      expect(result.scoredResponses[1].manufacturerName).toBe("Zebra Corp");
    });
  });

  describe("custom weights", () => {
    it("should change rankings when weights are different", () => {
      const quote = makeQuoteRequest({ chemistry: "VRLA" });
      // r-1 has better warranty (5yr vs 2yr), r-2 has better price ($1000 vs $1500)
      // All other dimensions equal
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1500,
          leadTimeDays: 30,
          warrantyYears: 5,
          meetsSpec: true,
          offeredChemistry: "VRLA",
          manufacturerName: "Premium Co",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 2,
          meetsSpec: true,
          offeredChemistry: "VRLA",
          manufacturerName: "Budget Co",
        }),
      ];

      // Default weights (price=35%) → Budget Co wins (price advantage outweighs warranty)
      const defaultResult = compareQuoteResponses(responses, quote);

      // Warranty-heavy weights → Premium Co wins
      const warrantyWeights: ComparisonWeights = {
        price: 10,
        leadTime: 10,
        warranty: 40,
        compliance: 20,
        chemistryMatch: 20,
      };
      const warrantyResult = compareQuoteResponses(responses, quote, warrantyWeights);

      // Budget wins on default (price-heavy)
      expect(defaultResult.scoredResponses[0].responseId).toBe("r-2");
      // Premium wins on warranty-heavy
      expect(warrantyResult.scoredResponses[0].responseId).toBe("r-1");
    });

    it("should return provided weights in result", () => {
      const quote = makeQuoteRequest();
      const responses = [makeResponse()];
      const customWeights: ComparisonWeights = {
        price: 50,
        leadTime: 20,
        warranty: 10,
        compliance: 10,
        chemistryMatch: 10,
      };

      const result = compareQuoteResponses(responses, quote, customWeights);

      expect(result.weights).toEqual(customWeights);
    });
  });

  describe("recommended flag", () => {
    it("should only give recommended to rank 1", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({ id: "r-1", totalPriceAmount: 1000 }),
        makeResponse({ id: "r-2", totalPriceAmount: 2000 }),
        makeResponse({ id: "r-3", totalPriceAmount: 3000 }),
      ];

      const result = compareQuoteResponses(responses, quote);

      const recommended = result.scoredResponses.filter((s) => s.isRecommended);
      expect(recommended).toHaveLength(1);
      expect(recommended[0].rank).toBe(1);
    });
  });

  describe("result metadata", () => {
    it("should include quote ID and title", () => {
      const quote = makeQuoteRequest({ id: "q-test", title: "My RFQ" });
      const responses = [makeResponse()];

      const result = compareQuoteResponses(responses, quote);

      expect(result.quoteId).toBe("q-test");
      expect(result.quoteTitle).toBe("My RFQ");
    });

    it("should include requestedChemistry", () => {
      const quote = makeQuoteRequest({ chemistry: "LiFePO4" });
      const responses = [makeResponse()];

      const result = compareQuoteResponses(responses, quote);

      expect(result.requestedChemistry).toBe("LiFePO4");
    });

    it("should include comparedAt timestamp", () => {
      const quote = makeQuoteRequest();
      const responses = [makeResponse()];

      const result = compareQuoteResponses(responses, quote);

      expect(result.comparedAt).toBe(Math.floor(new Date("2026-03-07T00:00:00Z").getTime() / 1000));
    });
  });

  describe("composite score calculation", () => {
    it("should compute weighted average correctly", () => {
      const quote = makeQuoteRequest({ chemistry: "VRLA" });
      // Single response: all individual scores are 100
      const responses = [
        makeResponse({
          id: "r-1",
          meetsSpec: true,
          offeredChemistry: "VRLA",
        }),
      ];

      const result = compareQuoteResponses(responses, quote);
      const scored = result.scoredResponses[0];

      // All scores are 100, weighted average = 100
      expect(scored.compositeScore).toBe(100);
    });

    it("should compute correct composite with mixed scores", () => {
      const quote = makeQuoteRequest({ chemistry: "VRLA" });
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 5,
          meetsSpec: true,
          offeredChemistry: "VRLA",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 2000,
          leadTimeDays: 60,
          warrantyYears: 0,
          meetsSpec: false,
          offeredChemistry: "LiFePO4",
        }),
      ];

      const result = compareQuoteResponses(responses, quote);

      // r-1 scores: price=100, leadTime=100, warranty=100, compliance=100, chemistry=100 → composite=100
      // r-2 scores: price=0, leadTime=0, warranty=0, compliance=0, chemistry=0 → composite=0
      const best = result.scoredResponses.find((s) => s.responseId === "r-1")!;
      const worst = result.scoredResponses.find((s) => s.responseId === "r-2")!;

      expect(best.compositeScore).toBe(100);
      expect(worst.compositeScore).toBe(0);
    });
  });

  describe("three responses — full ranking", () => {
    it("should rank 3 responses correctly", () => {
      const quote = makeQuoteRequest({ chemistry: "VRLA" });
      const responses = [
        makeResponse({
          id: "r-1",
          totalPriceAmount: 1500,
          leadTimeDays: 45,
          warrantyYears: 3,
          meetsSpec: true,
          offeredChemistry: "VRLA",
          manufacturerName: "Mid Co",
        }),
        makeResponse({
          id: "r-2",
          totalPriceAmount: 1000,
          leadTimeDays: 30,
          warrantyYears: 5,
          meetsSpec: true,
          offeredChemistry: "VRLA",
          manufacturerName: "Best Co",
        }),
        makeResponse({
          id: "r-3",
          totalPriceAmount: 2000,
          leadTimeDays: 60,
          warrantyYears: 1,
          meetsSpec: false,
          offeredChemistry: "LiFePO4",
          manufacturerName: "Worst Co",
        }),
      ];

      const result = compareQuoteResponses(responses, quote);

      expect(result.scoredResponses[0].responseId).toBe("r-2");
      expect(result.scoredResponses[0].rank).toBe(1);
      expect(result.scoredResponses[0].isRecommended).toBe(true);

      expect(result.scoredResponses[1].rank).toBe(2);
      expect(result.scoredResponses[1].isRecommended).toBe(false);

      expect(result.scoredResponses[2].rank).toBe(3);
      expect(result.scoredResponses[2].isRecommended).toBe(false);
    });
  });

  describe("response passthrough fields", () => {
    it("should include original response data in scored output", () => {
      const quote = makeQuoteRequest();
      const responses = [
        makeResponse({
          id: "r-1",
          unitPriceAmount: 150,
          unitPriceCurrency: "EUR",
          totalPriceAmount: 1500,
          leadTimeDays: 45,
          warrantyYears: 3,
          meetsSpec: true,
          offeredChemistry: "VRLA",
          offeredModelName: "Model Z",
        }),
      ];

      const result = compareQuoteResponses(responses, quote);
      const scored = result.scoredResponses[0];

      expect(scored.unitPriceAmount).toBe(150);
      expect(scored.unitPriceCurrency).toBe("EUR");
      expect(scored.totalPriceAmount).toBe(1500);
      expect(scored.leadTimeDays).toBe(45);
      expect(scored.warrantyYears).toBe(3);
      expect(scored.meetsSpec).toBe(true);
      expect(scored.offeredChemistry).toBe("VRLA");
      expect(scored.offeredModelName).toBe("Model Z");
    });
  });
});
