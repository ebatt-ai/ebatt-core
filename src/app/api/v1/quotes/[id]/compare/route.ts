/**
 * GET /api/v1/quotes/:id/compare — Compare and rank manufacturer bid responses.
 * Auth-gated; the RFQ must be visible to the caller's scope (creator, or the acting org per
 * `project_access`; EBATT-681), returns ComparisonResult with scored/ranked responses.
 * Optional ?weights= query param for custom scoring weights (JSON).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getQuoteRequestById,
  getQuoteResponsesByQuoteId,
} from "@/lib/quotes/queries";
import { compareQuoteResponses } from "@/lib/quotes/comparison-engine";
import { comparisonWeightsSchema } from "@/lib/quotes/comparison-schemas";
import { projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// Statuses where comparison is meaningful
const COMPARABLE_STATUSES = new Set([
  "sent",
  "responses_received",
  "completed",
]);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as Record<string | symbol, unknown>)[
      Symbol.for("__cloudflare-context__")
    ] as { env: Env } | undefined;

    if (!env?.env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env.env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id } = await params;
    const quote = await getQuoteRequestById(
      env.env.DB,
      id,
      projectScope(auth.context),
    );

    if (!quote) {
      return apiError("validation_error", "Quote request not found", {
        status: 404,
        requestId,
      });
    }

    if (!COMPARABLE_STATUSES.has(quote.status)) {
      return apiError(
        "validation_error",
        "Quote must be in sent, responses_received, or completed status to compare",
        { status: 409, requestId },
      );
    }

    const responses = await getQuoteResponsesByQuoteId(env.env.DB, id);

    if (responses.length === 0) {
      return apiError(
        "validation_error",
        "No manufacturer responses to compare",
        { status: 404, requestId },
      );
    }

    // Parse optional custom weights from query param
    let weights;
    const weightsParam = request.nextUrl.searchParams.get("weights");
    if (weightsParam) {
      try {
        const parsed = JSON.parse(weightsParam);
        const validated = comparisonWeightsSchema.safeParse(parsed);
        if (!validated.success) {
          return apiError("validation_error", "Invalid weights: " + validated.error.issues[0].message, {
            requestId,
          });
        }
        weights = validated.data;
      } catch {
        return apiError("validation_error", "Invalid weights JSON", {
          requestId,
        });
      }
    }

    const comparison = compareQuoteResponses(responses, quote, weights);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(comparison, {
      standard: "EBATT-046",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_comparison_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
