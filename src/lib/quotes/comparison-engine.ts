/**
 * Deterministic quote comparison and recommendation engine (EBATT-046 Phase 1).
 * Scores manufacturer bid responses on 5 criteria and ranks by composite score.
 *
 * All scoring is TypeScript arithmetic — no AI per strategic guardrail.
 */
import "server-only";

import type { QuoteRequestRow, QuoteResponseRow } from "./queries";
import type {
  ComparisonWeights,
  ComparisonResult,
  ScoredResponse,
} from "./comparison-schemas";
import { DEFAULT_WEIGHTS } from "./comparison-schemas";

/** Round to 2 decimal places. */
function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Score price for responses within a single currency group.
 * Lower price = higher score. All same price → all 100.
 */
function scorePricesInGroup(
  responses: QuoteResponseRow[],
): Map<string, number> {
  const scores = new Map<string, number>();
  const prices = responses
    .map((r) => r.totalPriceAmount)
    .filter((p): p is number => p != null);

  if (prices.length === 0) {
    for (const r of responses) scores.set(r.id, 0);
    return scores;
  }

  const minPrice = Math.min(...prices);
  const maxPrice = Math.max(...prices);
  const range = maxPrice - minPrice;

  for (const r of responses) {
    if (r.totalPriceAmount == null) {
      scores.set(r.id, 0);
    } else if (range === 0) {
      scores.set(r.id, 100);
    } else {
      scores.set(
        r.id,
        round2(100 * (1 - (r.totalPriceAmount - minPrice) / range)),
      );
    }
  }

  return scores;
}

/**
 * Score lead time. Shorter = better. All same → all 100.
 */
function scoreLeadTimes(responses: QuoteResponseRow[]): Map<string, number> {
  const scores = new Map<string, number>();
  const days = responses.map((r) => r.leadTimeDays);
  const minDays = Math.min(...days);
  const maxDays = Math.max(...days);
  const range = maxDays - minDays;

  for (const r of responses) {
    if (range === 0) {
      scores.set(r.id, 100);
    } else {
      scores.set(
        r.id,
        round2(100 * (1 - (r.leadTimeDays - minDays) / range)),
      );
    }
  }

  return scores;
}

/**
 * Score warranty. Longer = better. Null = 0.
 */
function scoreWarranties(responses: QuoteResponseRow[]): Map<string, number> {
  const scores = new Map<string, number>();
  const years = responses
    .map((r) => r.warrantyYears)
    .filter((y): y is number => y != null);

  if (years.length === 0) {
    for (const r of responses) scores.set(r.id, 0);
    return scores;
  }

  const maxYears = Math.max(...years);

  for (const r of responses) {
    if (r.warrantyYears == null || maxYears === 0) {
      scores.set(r.id, 0);
    } else {
      scores.set(r.id, round2(100 * (r.warrantyYears / maxYears)));
    }
  }

  return scores;
}

/**
 * Score compliance. meetsSpec === true → 100, otherwise → 0.
 */
function scoreCompliance(responses: QuoteResponseRow[]): Map<string, number> {
  const scores = new Map<string, number>();
  for (const r of responses) {
    scores.set(r.id, r.meetsSpec === true ? 100 : 0);
  }
  return scores;
}

/**
 * Score chemistry match. Match → 100, mismatch → 0, no preference → 100.
 */
function scoreChemistryMatch(
  responses: QuoteResponseRow[],
  requestedChemistry: string | null,
): Map<string, number> {
  const scores = new Map<string, number>();

  if (!requestedChemistry || requestedChemistry === "any") {
    for (const r of responses) scores.set(r.id, 100);
    return scores;
  }

  const requested = requestedChemistry.toLowerCase();
  for (const r of responses) {
    scores.set(
      r.id,
      r.offeredChemistry.toLowerCase() === requested ? 100 : 0,
    );
  }

  return scores;
}

/**
 * Check if responses use multiple currencies.
 */
function hasMixedCurrencies(responses: QuoteResponseRow[]): boolean {
  const currencies = new Set(responses.map((r) => r.unitPriceCurrency));
  return currencies.size > 1;
}

/**
 * Compare and rank quote responses.
 *
 * @param responses - Manufacturer bid responses to compare
 * @param quote - The original quote request (for chemistry matching)
 * @param weights - Optional custom scoring weights (must sum to 100)
 * @returns ComparisonResult with scored and ranked responses
 */
export function compareQuoteResponses(
  responses: QuoteResponseRow[],
  quote: QuoteRequestRow,
  weights?: ComparisonWeights,
): ComparisonResult {
  const w = weights ?? (DEFAULT_WEIGHTS as ComparisonWeights);
  const isSingle = responses.length === 1;
  const crossCurrency = hasMixedCurrencies(responses);

  // Score each criterion
  const priceScores = new Map<string, number>();

  if (crossCurrency) {
    // Group by currency and score within groups
    const groups = new Map<string, QuoteResponseRow[]>();
    for (const r of responses) {
      const group = groups.get(r.unitPriceCurrency) ?? [];
      group.push(r);
      groups.set(r.unitPriceCurrency, group);
    }
    for (const group of groups.values()) {
      const groupScores = scorePricesInGroup(group);
      for (const [id, score] of groupScores) {
        priceScores.set(id, score);
      }
    }
  } else {
    const scores = scorePricesInGroup(responses);
    for (const [id, score] of scores) {
      priceScores.set(id, score);
    }
  }

  const leadTimeScores = scoreLeadTimes(responses);
  const warrantyScores = scoreWarranties(responses);
  const complianceScores = scoreCompliance(responses);
  const chemistryScores = scoreChemistryMatch(responses, quote.chemistry);

  // Compute composite scores
  const scored: ScoredResponse[] = responses.map((r) => {
    const scores = {
      price: priceScores.get(r.id) ?? 0,
      leadTime: leadTimeScores.get(r.id) ?? 0,
      warranty: warrantyScores.get(r.id) ?? 0,
      compliance: complianceScores.get(r.id) ?? 0,
      chemistryMatch: chemistryScores.get(r.id) ?? 0,
    };

    const composite = round2(
      (scores.price * w.price +
        scores.leadTime * w.leadTime +
        scores.warranty * w.warranty +
        scores.compliance * w.compliance +
        scores.chemistryMatch * w.chemistryMatch) /
        100,
    );

    return {
      responseId: r.id,
      manufacturerName: r.manufacturerName,
      compositeScore: composite,
      rank: 0, // set after sorting
      isRecommended: false, // set after sorting
      scores,
      unitPriceAmount: r.unitPriceAmount,
      unitPriceCurrency: r.unitPriceCurrency,
      totalPriceAmount: r.totalPriceAmount,
      leadTimeDays: r.leadTimeDays,
      warrantyYears: r.warrantyYears,
      meetsSpec: r.meetsSpec,
      offeredChemistry: r.offeredChemistry,
      offeredModelName: r.offeredModelName,
    };
  });

  // Sort by composite score (desc), tiebreak: price (lower wins),
  // then lead time (shorter wins), then manufacturer name (alphabetical)
  scored.sort((a, b) => {
    if (b.compositeScore !== a.compositeScore) {
      return b.compositeScore - a.compositeScore;
    }
    // Tiebreak 1: lower total price wins
    const aPrice = a.totalPriceAmount ?? Infinity;
    const bPrice = b.totalPriceAmount ?? Infinity;
    if (aPrice !== bPrice) return aPrice - bPrice;
    // Tiebreak 2: shorter lead time wins
    if (a.leadTimeDays !== b.leadTimeDays) {
      return a.leadTimeDays - b.leadTimeDays;
    }
    // Tiebreak 3: alphabetical manufacturer name
    return a.manufacturerName.localeCompare(b.manufacturerName);
  });

  // Assign ranks and recommended flag
  for (let i = 0; i < scored.length; i++) {
    scored[i].rank = i + 1;
  }
  if (scored.length > 0) {
    scored[0].isRecommended = true;
  }

  return {
    quoteId: quote.id,
    quoteTitle: quote.title,
    requestedChemistry: quote.chemistry,
    scoredResponses: scored,
    weights: w,
    crossCurrencyWarning: crossCurrency,
    singleResponse: isSingle,
    comparedAt: Math.floor(Date.now() / 1000),
  };
}
