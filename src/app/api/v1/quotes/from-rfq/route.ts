/**
 * GET  /api/v1/quotes/from-rfq — seller preview of a routable RFQ (EBATT-664 Sprint 6).
 * POST /api/v1/quotes/from-rfq — create a draft quote from that RFQ.
 *
 * ADR-048, ADR-052 and amendments A4/A6/A8. Authorisation, pricing and the batched write live in
 * `src/lib/quotes/quote-create.ts`; this module owns only the HTTP contract: the 503/401 guards,
 * the request shape (`createQuoteFromRfqSchema`, A6 refine included) and the status mapping.
 * A4: a POST by an unauthorised seller is 404, not 403, and the message never distinguishes
 * `seller_not_authorised` from `rfq_not_found`.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  createQuoteFromRfq,
  loadQuotePreview,
  type QuoteCreateError,
} from "@/lib/quotes/quote-create";
import { createQuoteFromRfqSchema } from "@/lib/quotes/quote-schemas";
import { CHARGE_ERRORS } from "@/lib/engineering-charge/copy";
import {
  CREDIT_LINE_LIMIT_MESSAGE,
  withEngineeringCredit,
} from "@/lib/engineering-charge/credit";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function quoteCreateError(result: QuoteCreateError, requestId: string): Response {
  switch (result.kind) {
    case "actor_without_org":
    case "actor_read_only":
      return apiError("authorization_error", "Not allowed to quote this RFQ", {
        status: 403,
        requestId,
      });
    case "seller_not_authorised":
    case "rfq_not_found":
      return apiError("validation_error", "RFQ not found", { status: 404, requestId });
    case "buyer_org_missing":
    case "self_quote":
      return apiError("validation_error", "The RFQ cannot be quoted", {
        status: 409,
        requestId,
      });
    case "market_not_found":
      return apiError("validation_error", "Unknown market", { status: 400, requestId });
    case "market_mismatch":
      return apiError("validation_error", "The market does not match the RFQ", {
        status: 400,
        requestId,
      });
  }
}

export async function GET(request: NextRequest): Promise<Response> {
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

    const rfqId = request.nextUrl.searchParams.get("rfqId")?.trim() ?? "";
    if (rfqId.length === 0) {
      return apiError("validation_error", "rfqId is required", { requestId });
    }

    const preview = await loadQuotePreview(env.DB, rfqId, auth.context.actor);
    if ("kind" in preview) return quoteCreateError(preview, requestId);

    return apiSuccess(preview, {
      standard: "EBATT-664",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "quote_from_rfq_preview_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to load the RFQ preview", { requestId });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = createQuoteFromRfqSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid quote data", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const credited = await withEngineeringCredit(
      env.DB,
      validation.data,
      auth.context.actor?.org?.id ?? "",
    );
    if (!credited.ok) {
      if (credited.reason === "credit_currency_mismatch") {
        return apiError("validation_error", CHARGE_ERRORS.creditCurrency(credited.expectedCurrency), {
          status: 409,
          requestId,
          details: { code: "credit_currency_mismatch" },
        });
      }
      return apiError(
        "validation_error",
        credited.reason === "credit_line_limit" ? CREDIT_LINE_LIMIT_MESSAGE : CHARGE_ERRORS.body,
        { requestId, details: { code: credited.reason } },
      );
    }

    const result = await createQuoteFromRfq(
      env.DB,
      credited.input,
      auth.context.actor,
      auth.context.userId,
    );
    if ("kind" in result) return quoteCreateError(result, requestId);

    return apiSuccess(result, {
      standard: "EBATT-664",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
      status: 201,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "quote_from_rfq_create_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "Unable to create the quote", { requestId });
  }
}
