/**
 * POST /api/v1/quotes/:id/responses/:responseId/reject — Reject a single bid response.
 * Auth-gated (owner only). Quote stays open for other responses.
 * No email on an individual rejection (the buyer's private decision). When the Letter of Intent
 * flow is on, the outcome-only notice for losing bidders is sent by the acceptance path, which
 * auto-rejects the remaining responses in the winner's accept batch.
 * EBATT-047 Phase 2B; comment corrected by EBATT-878.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  rejectQuoteResponse,
  type AcceptanceError,
} from "@/lib/quotes/acceptance-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter: 10 req/min/user
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

const REJECTION_ERROR_STATUS: Record<AcceptanceError, number> = {
  quote_not_found: 404,
  not_owner: 403,
  invalid_quote_status: 409,
  response_not_found: 404,
  response_not_submitted: 409,
  response_expired: 409,
  response_quote_mismatch: 400,
  already_accepted: 409,
};

const REJECTION_ERROR_MESSAGE: Record<AcceptanceError, string> = {
  quote_not_found: "Quote request not found",
  not_owner: "You do not have permission to reject responses for this quote",
  invalid_quote_status:
    "Quote is not in a status that allows rejection",
  response_not_found: "Quote response not found",
  response_not_submitted:
    "Response is not in submitted status and cannot be rejected",
  response_expired: "Response has expired",
  response_quote_mismatch:
    "Response does not belong to the specified quote",
  already_accepted: "A response has already been accepted for this quote",
};

function getErrorType(
  error: AcceptanceError,
): "validation_error" | "authorization_error" {
  if (error === "not_owner") return "authorization_error";
  return "validation_error";
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; responseId: string }> },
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

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before rejecting more responses.",
        { status: 429, requestId },
      );
    }

    const { id, responseId } = await params;

    const rejection = await rejectQuoteResponse(
      env.env.DB,
      id,
      responseId,
      auth.context.userId,
    );

    if (rejection.error) {
      const status = REJECTION_ERROR_STATUS[rejection.error];
      const message = REJECTION_ERROR_MESSAGE[rejection.error];
      return apiError(getErrorType(rejection.error), message, {
        status,
        requestId,
      });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(rejection.result, {
      standard: "EBATT-047",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_rejection_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
