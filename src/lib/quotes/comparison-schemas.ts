/**
 * Zod schemas and types for quote comparison engine (EBATT-046 Phase 1).
 * Defines scoring weights, scored response shape, and comparison result.
 */
import { z } from "zod";

/** Default scoring weights — configurable via API query param. */
export const DEFAULT_WEIGHTS = {
  price: 35,
  leadTime: 25,
  warranty: 15,
  compliance: 15,
  chemistryMatch: 10,
} as const;

export const comparisonWeightsSchema = z.object({
  price: z.number().min(0).max(100).default(DEFAULT_WEIGHTS.price),
  leadTime: z.number().min(0).max(100).default(DEFAULT_WEIGHTS.leadTime),
  warranty: z.number().min(0).max(100).default(DEFAULT_WEIGHTS.warranty),
  compliance: z.number().min(0).max(100).default(DEFAULT_WEIGHTS.compliance),
  chemistryMatch: z.number().min(0).max(100).default(DEFAULT_WEIGHTS.chemistryMatch),
}).refine(
  (w) => w.price + w.leadTime + w.warranty + w.compliance + w.chemistryMatch === 100,
  { message: "Weights must sum to 100" },
);

export type ComparisonWeights = z.infer<typeof comparisonWeightsSchema>;

export interface ScoredResponse {
  responseId: string;
  manufacturerName: string;
  compositeScore: number;
  rank: number;
  isRecommended: boolean;
  scores: {
    price: number;
    leadTime: number;
    warranty: number;
    compliance: number;
    chemistryMatch: number;
  };
  unitPriceAmount: number;
  unitPriceCurrency: string;
  totalPriceAmount: number | null;
  leadTimeDays: number;
  warrantyYears: number | null;
  meetsSpec: boolean | null;
  offeredChemistry: string;
  offeredModelName: string;
}

export interface ComparisonResult {
  quoteId: string;
  quoteTitle: string;
  requestedChemistry: string | null;
  scoredResponses: ScoredResponse[];
  weights: ComparisonWeights;
  crossCurrencyWarning: boolean;
  singleResponse: boolean;
  comparedAt: number;
}
