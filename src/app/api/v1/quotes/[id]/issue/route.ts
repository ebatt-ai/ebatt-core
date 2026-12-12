/**
 * POST /api/v1/quotes/{id}/issue — issue a firm draft quote to its buyer
 * (EBATT-666 Sprint 2; ADR-048, amendments A5, A7 and A10).
 *
 * The draft, seller and firmness conditions live inside `issueQuote`'s guarded UPDATE (A5); this
 * module owns only the HTTP contract: the 503/401 guards, the `q_` id check and the status mapping.
 *
 * A7: `not_seller` answers 404 here, unlike the confirm route's 403
 * (`…/lines/[n]/confirm/route.ts`). A buyer — or a same-tenant caller who is not a party — must not
 * learn that a quote id exists, and the confirm route's 403 exists only because that write names an
 * existing quote the caller is already acting on.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { issueQuote, type IssueQuoteError } from "@/lib/quotes/quote-issue";
import { isSyntheticRequest } from "@/lib/usage/synthetic";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function issueError(error: IssueQuoteError, requestId: string): Response {
  switch (error) {
    case "quote_not_found":
    case "not_seller":
      return apiError("validation_error", "Quote not found", { status: 404, requestId });
    case "read_only":
      return apiError("authorization_error", "Your role may not issue quotes", {
        status: 403,
        requestId,
      });
    case "not_draft":
      return apiError("validation_error", "Only a draft quote can be issued", {
        status: 409,
        requestId,
      });
    case "not_firm":
      return apiError("validation_error", "Only a firm quote can be issued", {
        status: 409,
        requestId,
      });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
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

    const { id } = await params;
    // A non-generic id cannot name a quote; answer before any read (no DB call).
    if (!id.startsWith("q_")) {
      return apiError("validation_error", "Quote not found", { status: 404, requestId });
    }

    const usage = {
      tenantId: auth.context.tenantId,
      userId: auth.context.userId,
      email: auth.context.email,
      isOperatorOrgMember: auth.context.actor?.isOperatorStaff === true,
      synthetic: isSyntheticRequest(request.headers),
    };
    const result = await issueQuote(env.DB, id, auth.context.actor, undefined, usage);
    if (!result.ok) return issueError(result.error, requestId);

    return apiSuccess(
      { quote: result.view },
      {
        standard: "EBATT-666",
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "quote_issue_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { status: 500, requestId });
  }
}
