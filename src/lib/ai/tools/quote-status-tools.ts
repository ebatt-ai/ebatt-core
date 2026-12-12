/**
 * AI tool for querying quote request status (EBATT-040 Sprint 13).
 * Separate file from quote-tools.ts (284 lines — no headroom).
 * Same factory pattern with closure-based userId injection.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import {
  getQuoteRequests,
  getQuoteRequestById,
} from "@/lib/quotes/queries";
import type { QuoteRequestRow } from "@/lib/quotes/queries";

/** Minimal quote summary for token efficiency — excludes sourceDataJson. */
interface QuoteStatusSummary {
  id: string;
  title: string;
  status: string;
  chemistry: string | null;
  systemVoltage: number | null;
  quantity: number;
  urgency: string;
  responseCount: number;
  createdAt: number;
  expiresAt: number | null;
}

function toSummary(row: QuoteRequestRow): QuoteStatusSummary {
  return {
    id: row.id,
    title: row.title,
    status: row.status,
    chemistry: row.chemistry,
    systemVoltage: row.systemVoltage,
    quantity: row.quantity,
    urgency: row.urgency,
    responseCount: row.responseCount,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  };
}

/**
 * Create quote status tools with injected env bindings and userId.
 * Merged separately in the chat route handler where userId is available.
 */
export function createQuoteStatusTools(env: AIEnv, userId: string) {
  return {
    getQuoteStatus: tool({
      description:
        "Look up the user's quote requests and their current status, including manufacturer response counts. Provide a quoteId for a specific quote, or omit it to list all quotes.",
      inputSchema: z.object({
        quoteId: z
          .string()
          .uuid()
          .optional()
          .describe(
            "Specific quote ID to check. If omitted, returns a summary of all the user's quotes.",
          ),
      }),
      execute: async (
        input,
      ): Promise<
        | { quote: QuoteStatusSummary; message: string }
        | { quotes: QuoteStatusSummary[]; total: number; message: string }
        | { error: string }
      > => {
        try {
          if (input.quoteId) {
            const quote = await getQuoteRequestById(
              env.DB,
              input.quoteId,
              userId,
            );
            if (!quote) {
              return { error: "Quote not found or not owned by you." };
            }
            return {
              quote: toSummary(quote),
              message: `Quote "${quote.title}" is currently ${quote.status} with ${quote.responseCount} manufacturer response(s).`,
            };
          }

          const result = await getQuoteRequests(env.DB, userId, {
            page: 1,
            limit: 20,
          });
          const summaries = result.quotes.map(toSummary);
          return {
            quotes: summaries,
            total: result.pagination.total,
            message:
              summaries.length === 0
                ? "You have no quote requests yet."
                : `Found ${result.pagination.total} quote(s).`,
          };
        } catch (err) {
          return {
            error: `Failed to retrieve quote status: ${err instanceof Error ? err.message : String(err)}`,
          };
        }
      },
    }),
  };
}
