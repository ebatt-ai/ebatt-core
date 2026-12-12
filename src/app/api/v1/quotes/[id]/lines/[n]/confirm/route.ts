/**
 * POST /api/v1/quotes/{id}/lines/{n}/confirm — confirm one line of a draft quote
 * (EBATT-664 Sprint 6; ADR-048, amendments A9 and A11).
 *
 * The draft condition, the seller check and the write live inside `confirmQuoteLine` (the UPDATE
 * only matches a draft line, A11); this module owns only the HTTP contract: the 503/401 guards, the
 * positive-integer `n` validation (Next 16 delivers `params` as a Promise) and the status mapping.
 * `not_seller` is 403 here (spec §4.8, RA-664f): this is the one write that names an existing quote.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { confirmQuoteLine, type ConfirmQuoteError } from "@/lib/quotes/quote-view";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function confirmError(error: ConfirmQuoteError, requestId: string): Response {
  switch (error) {
    case "quote_not_found":
    case "line_not_found":
      return apiError("validation_error", "Quote line not found", { status: 404, requestId });
    case "not_seller":
    case "read_only":
      return apiError("authorization_error", "Only the seller may confirm a line", {
        status: 403,
        requestId,
      });
    case "not_draft":
      return apiError("validation_error", "Only a draft quote can be confirmed", {
        status: 409,
        requestId,
      });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; n: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const { id, n } = await params;
    if (!/^\d+$/.test(n) || !Number.isSafeInteger(Number(n)) || Number(n) < 1) {
      return apiError("validation_error", "Invalid line number", { requestId });
    }

    const result = await confirmQuoteLine(env.DB, id, Number(n), auth.context.actor);
    if (!result.ok) return confirmError(result.error, requestId);

    return apiSuccess(
      { quote: result.view },
      {
        standard: "EBATT-664",
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "quote_line_confirm_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
