/**
 * AI tool for comparing and ranking manufacturer quote responses (EBATT-046 Phase 2).
 * Factory pattern: createComparisonTools(env, userId) — userId via closure injection.
 * Wraps the deterministic comparison engine — no AI for arithmetic.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import {
  getQuoteRequestById,
  getQuoteResponsesByQuoteId,
} from "@/lib/quotes/queries";
import { compareQuoteResponses } from "@/lib/quotes/comparison-engine";
import type { ComparisonWeights } from "@/lib/quotes/comparison-schemas";

export function createComparisonTools(env: AIEnv, userId: string) {
  return {
    compareQuoteResponses: tool({
      description:
        "Compare and rank manufacturer bid responses for a quote request. " +
        "Scores each response on price, lead time, warranty, compliance, and chemistry match. " +
        "Returns ranked results with composite scores and a 'Recommended' designation for the best option. " +
        "Use when the user asks to compare quotes, find the best bid, or evaluate manufacturer responses.",
      inputSchema: z.object({
        quoteId: z
          .string()
          .describe("The quote request ID to compare responses for"),
        weights: z
          .object({
            price: z.number().describe("Weight for price score (default 35)"),
            leadTime: z.number().describe("Weight for lead time score (default 25)"),
            warranty: z.number().describe("Weight for warranty score (default 15)"),
            compliance: z.number().describe("Weight for spec compliance score (default 15)"),
            chemistryMatch: z.number().describe("Weight for chemistry match score (default 10)"),
          })
          .optional()
          .describe("Optional custom scoring weights (must sum to 100). Omit for defaults: price 35, leadTime 25, warranty 15, compliance 15, chemistryMatch 10."),
      }),
      execute: async ({ quoteId, weights }) => {
        try {
          const db = env.DB;
          if (!db) {
            return { error: "Database not available" };
          }

          const quote = await getQuoteRequestById(db, quoteId, userId);
          if (!quote) {
            return { error: "Quote request not found or access denied" };
          }

          const responses = await getQuoteResponsesByQuoteId(db, quoteId);
          if (responses.length === 0) {
            return { error: "No manufacturer responses to compare for this quote" };
          }

          // Validate custom weights sum if provided
          let validatedWeights: ComparisonWeights | undefined;
          if (weights) {
            const sum = weights.price + weights.leadTime + weights.warranty +
              weights.compliance + weights.chemistryMatch;
            if (sum !== 100) {
              return { error: `Weights must sum to 100 (currently ${sum})` };
            }
            validatedWeights = weights;
          }

          const result = compareQuoteResponses(responses, quote, validatedWeights);

          // Return comparison result for chat card display
          return {
            quoteId: result.quoteId,
            quoteTitle: result.quoteTitle,
            requestedChemistry: result.requestedChemistry,
            scoredResponses: result.scoredResponses,
            weights: result.weights,
            crossCurrencyWarning: result.crossCurrencyWarning,
            singleResponse: result.singleResponse,
            responseCount: result.scoredResponses.length,
          };
        } catch (err) {
          return {
            error: err instanceof Error ? err.message : "Comparison failed",
          };
        }
      },
    }),
  };
}
