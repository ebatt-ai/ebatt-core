// src/lib/ai/tools/atlas-recommendation-tools.ts
// EBATT-238 — assistant tool that wraps the Sprint-1 Atlas reader.
// Factory mirrors createValidationTools(env): no userId (the KB is global;
// tier-gating is handled at the chat-route auth boundary).
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { queryAtlasRecommendations } from "@/lib/atlas/recommendation-queries";
import {
  DEFAULT_MIN_CONFIDENCE,
  MAX_RECOMMENDATIONS,
  type AtlasRecommendationOutput,
  type AtlasRecommendationReason,
} from "@/lib/atlas/recommendation-types";

export function createAtlasRecommendationTools(env: AIEnv) {
  return {
    recommendAtlasManufacturer: tool({
      description:
        "Recommend a battery manufacturer/product backed by the Atlas knowledge base's confidence scores. ONLY returns manufacturers approved in Atlas (never unapproved ones). Use when the user asks which manufacturer/product is most trustworthy, reputable, or proven for an application. Returns ranked recommendations with a 0-100 confidence score, its component breakdown, and the evidence basis — or an explicit empty result when no approved manufacturer clears the confidence threshold.",
      inputSchema: z.object({
        application: z
          .enum([
            "telecom_dc",
            "data_centre_ups",
            "substation_backup",
            "off_grid",
            "solar_storage_hybrid",
            "building_backup",
          ])
          .optional()
          .describe(
            "Application type to filter product-level scores (atlas_products.application_type).",
          ),
        chemistry: z
          .enum([
            "lead_acid",
            "vrla",
            "lifepo4",
            "nmc",
            "lto",
            "sodium_ion",
            "nickel_cadmium",
            "flow_vanadium",
            "flow_iron",
            "other",
          ])
          .optional()
          .describe(
            "Battery chemistry to filter on (atlas_confidence_scores.chemistry).",
          ),
        minConfidence: z
          .number()
          .min(0)
          .max(100)
          .default(DEFAULT_MIN_CONFIDENCE)
          .describe(
            "Minimum confidence score (0-100) a recommendation must clear.",
          ),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_RECOMMENDATIONS)
          .default(MAX_RECOMMENDATIONS)
          .describe("Maximum number of recommendations to return."),
      }),
      execute: async (params): Promise<AtlasRecommendationOutput> => {
        const query = {
          application: params.application ?? null,
          chemistry: params.chemistry ?? null,
          minConfidence: params.minConfidence,
        };
        try {
          const recommendations = await queryAtlasRecommendations(env.DB, {
            application: params.application,
            chemistry: params.chemistry,
            minConfidence: params.minConfidence,
            limit: params.limit,
          });
          let reason: AtlasRecommendationReason = "ok";
          let message: string;
          if (recommendations.length === 0) {
            reason = "no_approved_match";
            message =
              "No approved Atlas-backed recommendation is available for this query yet. " +
              "Ask a clarifying question or request that an admin investigate a specific manufacturer.";
          } else {
            const top = recommendations[0];
            message =
              `Top approved recommendation: ${top.manufacturerName}` +
              (top.productModel ? ` (${top.productModel})` : "") +
              ` — confidence ${Math.round(top.scoreValue)}/100.`;
          }
          return { recommendations, reason, query, message };
        } catch (err) {
          return {
            recommendations: [],
            reason: "empty_kb",
            query,
            message:
              err instanceof Error
                ? `Atlas recommendation unavailable: ${err.message}`
                : "Atlas recommendation unavailable.",
          };
        }
      },
    }),
  };
}
