/**
 * The buyer's view of GET /api/v1/quotes/:id/compare (EBATT-774, PRD Q6): each response's score
 * and the weights that produced it, parsed together so that no surface can show a score without
 * them. Used by QuoteResponseList (the quote page) and QuoteComparisonDownload (the PDF).
 */
import type { ComparisonScore } from "./ComparisonScoreBadge";
import type { ComparisonWeights, ScoredResponse } from "@/lib/quotes/comparison-schemas";

/** The five criteria, in the order the engine weights them (comparison-schemas.ts DEFAULT_WEIGHTS). */
export const CRITERIA = ["price", "leadTime", "warranty", "compliance", "chemistryMatch"] as const;
export type Criterion = (typeof CRITERIA)[number];

export const CRITERION_LABELS: Record<Criterion, string> = {
  price: "Price",
  leadTime: "Lead time",
  warranty: "Warranty",
  compliance: "Compliance",
  chemistryMatch: "Chemistry",
};

/** Separator between criteria in the weights line and the sub-score line. */
const SEPARATOR = " · ";

export interface ComparisonView {
  /** Keyed by quote response id. */
  scores: Record<string, ComparisonScore>;
  /** The weights the engine used for exactly these scores (the response's `result.weights`). */
  weights: ComparisonWeights;
}

type ScoredEntry = Pick<ScoredResponse, "responseId" | "compositeScore" | "rank" | "isRecommended"> & {
  scores: unknown;
};

/** "Price 35% · Lead time 25% · Warranty 15% · Compliance 15% · Chemistry 10%". */
export function formatWeightsLine(weights: ComparisonWeights): string {
  return CRITERIA.map((c) => `${CRITERION_LABELS[c]} ${weights[c]}%`).join(SEPARATOR);
}

/** One offer's sub-scores, each rounded to a whole point: "Price 100 · Lead time 0 · …". */
export function formatSubScoresLine(scores: ComparisonScore["scores"]): string {
  return CRITERIA.map((c) => `${CRITERION_LABELS[c]} ${Math.round(scores[c])}`).join(SEPARATOR);
}

function isCriterionRecord(value: unknown): value is Record<Criterion, number> {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return CRITERIA.every((c) => typeof record[c] === "number" && Number.isFinite(record[c]));
}

/**
 * Parses a /compare response body. Returns null unless it carries both a scoredResponses array
 * and five finite weights; a scored response whose sub-scores are not five finite numbers is
 * left out, so it shows no badge rather than a badge without a breakdown.
 */
export function toComparisonView(body: unknown): ComparisonView | null {
  const result = (body as { result?: { scoredResponses?: unknown; weights?: unknown } } | null)?.result;
  if (!result || !Array.isArray(result.scoredResponses) || !isCriterionRecord(result.weights)) {
    return null;
  }
  const scores: Record<string, ComparisonScore> = {};
  for (const entry of result.scoredResponses as ScoredEntry[]) {
    if (!isCriterionRecord(entry?.scores)) continue;
    scores[entry.responseId] = {
      compositeScore: entry.compositeScore,
      rank: entry.rank,
      isRecommended: entry.isRecommended,
      scores: entry.scores,
    };
  }
  return { scores, weights: result.weights };
}
