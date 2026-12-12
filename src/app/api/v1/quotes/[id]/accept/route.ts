/**
 * POST /api/v1/quotes/:id/accept — Accept a manufacturer's bid response.
 * Auth-gated (owner only). On success: accepts response, auto-rejects others,
 * completes quote with PO number, fires email notifications.
 * EBATT-047 Phase 2A.
 *
 * EBATT-668 Sprint 4: a `q_` id is a generic quote; it is accepted through the server seam
 * `src/lib/ee-bridge/quotes.ts` (EBATT-915) before the legacy JSON body parse, needs no body and
 * writes only the guarded `quotes` UPDATE. Every other id takes the legacy EBATT-047 path unchanged.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { acceptGenericQuote, type AcceptQuoteError } from "@/lib/ee-bridge/quotes";
import {
  acceptQuoteResponse,
  getAcceptedResponse,
  type AcceptanceError,
} from "@/lib/quotes/acceptance-queries";
import { getQuoteRequestById } from "@/lib/quotes/queries";
import { acceptQuoteRequestSchema } from "@/lib/quotes/schemas";
import {
  sendAcceptanceEmailToManufacturer,
  sendAcceptanceEmailToBuyer,
} from "@/lib/quotes/acceptance-email-templates";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
}

// In-memory rate limiter: 10 req/min/user (high-value action)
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

const ACCEPTANCE_ERROR_STATUS: Record<AcceptanceError, number> = {
  quote_not_found: 404,
  not_owner: 403,
  invalid_quote_status: 409,
  response_not_found: 404,
  response_not_submitted: 409,
  response_expired: 409,
  response_quote_mismatch: 400,
  already_accepted: 409,
};

const ACCEPTANCE_ERROR_MESSAGE: Record<AcceptanceError, string> = {
  quote_not_found: "Quote request not found",
  not_owner: "You do not have permission to accept responses for this quote",
  invalid_quote_status:
    "Quote is not in a status that allows acceptance",
  response_not_found: "Quote response not found",
  response_not_submitted:
    "Response is not in submitted status and cannot be accepted",
  response_expired: "Response has expired and can no longer be accepted",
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

/** Generic quote ids are minted as `q_<uuid>`; every other id is the legacy EBATT-047 path. */
const GENERIC_QUOTE_PREFIX = "q_";

const LETTER_REQUIRED_MESSAGE = "Read the Letter of Intent before accepting";

/** EBATT-915: the absent-commercial-layer refusal; kept local because Next validates route exports. */
const COMMERCIAL_LAYER_MESSAGE =
  "Quote acceptance requires the commercial layer, which is not included in this build.";

/** EBATT-870: with the switch on, accepting must go through the letter screen first. */
function letterRequired(letterPath: string, requestId: string): Response {
  return apiError("validation_error", LETTER_REQUIRED_MESSAGE, {
    status: 409,
    requestId,
    details: { code: "letter_required", letterPath },
  });
}

type AuthSuccess = Extract<Awaited<ReturnType<typeof authenticateRequest>>, { success: true }>;

/** SPEC §4.6: one status, envelope type and message per generic accept refusal. */
function acceptGenericError(error: AcceptQuoteError, requestId: string): Response {
  switch (error) {
    case "quote_not_found":
      return apiError("validation_error", "Quote not found", { status: 404, requestId });
    case "not_buyer":
      return apiError("authorization_error", "Only the buyer may accept this quote", { status: 403, requestId });
    case "read_only":
      return apiError("authorization_error", "Your role may not accept quotes", { status: 403, requestId });
    case "project_access_denied":
      return apiError("authorization_error", "You do not own this quote's project", { status: 403, requestId });
    case "already_accepted":
      return apiError("validation_error", "This quote is already accepted", { status: 409, requestId });
    case "not_issued":
      return apiError("validation_error", "Only an issued quote can be accepted", { status: 409, requestId });
    case "not_firm":
      return apiError("validation_error", "This quote is not firm", { status: 409, requestId });
    case "project_missing":
      return apiError("validation_error", "This quote has no project", { status: 409, requestId });
    case "commercial_layer_required":
      return apiError("internal_error", COMMERCIAL_LAYER_MESSAGE, {
        status: 501,
        requestId,
        details: { code: "commercial_layer_required" },
      });
  }
}

/** The `q_` branch: no body, one guarded `quotes` UPDATE through the server bridge. */
async function acceptGeneric(
  db: D1Database,
  id: string,
  auth: AuthSuccess,
  requestId: string,
  startTime: number,
): Promise<Response> {
  const result = await acceptGenericQuote(db, id, auth.context.actor, {
    userId: auth.context.userId,
    tenantId: requestTenant(auth).id,
  });
  if (!result.ok) return acceptGenericError(result.error, requestId);
  return apiSuccess(
    { quote: result.view, acceptedAt: result.acceptedAt },
    {
      standard: "EBATT-668",
      requestId,
      responseTimeMs: Math.round(performance.now() - startTime),
    },
  );
}

export async function POST(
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

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before accepting more quotes.",
        { status: 429, requestId },
      );
    }

    const { id } = await params;

    // EBATT-668 Sprint 4: a generic quote is accepted before the legacy body parse. `return await`
    // keeps a rejection (a thrown error, or requestTenant's tenant split) inside this try/catch.
    if (id.startsWith(GENERIC_QUOTE_PREFIX)) {
      if (isLetterOfIntentEnabled()) {
        return letterRequired(`/quotes/${id}/letter`, requestId);
      }
      return await acceptGeneric(env.env.DB, id, auth, requestId, startTime);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON in request body", {
        requestId,
      });
    }

    const parsed = acceptQuoteRequestSchema.safeParse(body);
    if (!parsed.success) {
      return apiError(
        "validation_error",
        parsed.error.issues[0].message,
        { requestId },
      );
    }

    const { responseId } = parsed.data;

    if (isLetterOfIntentEnabled()) {
      return letterRequired(
        `/quotes/${id}/letter?responseId=${encodeURIComponent(responseId)}`,
        requestId,
      );
    }

    const acceptance = await acceptQuoteResponse(
      env.env.DB,
      id,
      responseId,
      auth.context.userId,
      env.env.PROJECT_DOCS,
      auth.context.tenantId,
    );

    if (acceptance.error) {
      const status = ACCEPTANCE_ERROR_STATUS[acceptance.error];
      const message = ACCEPTANCE_ERROR_MESSAGE[acceptance.error];
      return apiError(getErrorType(acceptance.error), message, {
        status,
        requestId,
      });
    }

    // Fire-and-forget email notifications
    const acceptedWithMfr = await getAcceptedResponse(env.env.DB, id);
    if (acceptedWithMfr) {
      const quote = await getQuoteRequestById(
        env.env.DB,
        id,
        auth.context.userId,
      );
      const quoteTitle = quote?.title ?? "Battery Quote Request";
      const resp = acceptance.result.acceptedResponse;
      const leadTimeWeeks = Math.ceil(resp.leadTimeDays / 7);

      if (acceptedWithMfr.manufacturerEmail) {
        // Must await — Cloudflare Workers terminate unawaited promises after response
        await sendAcceptanceEmailToManufacturer(
          acceptedWithMfr.manufacturerEmail,
          {
            manufacturerName: acceptedWithMfr.manufacturerCompanyName,
            quoteTitle,
            quoteId: id,
            poNumber: acceptance.result.poNumber,
            chemistry: resp.offeredChemistry,
            quantity: resp.quantityOffered,
            unitPrice: resp.unitPriceAmount,
            currency: resp.unitPriceCurrency,
            totalPrice: resp.totalPriceAmount ?? resp.unitPriceAmount * resp.quantityOffered,
            leadTimeWeeks,
            buyerName: null,
          },
        ).catch((err) => console.error("Failed to send acceptance email to manufacturer:", err));
      }

      // Must await — same Workers runtime constraint
      await sendAcceptanceEmailToBuyer(auth.context.email, {
        buyerName: null,
        quoteTitle,
        quoteId: id,
        poNumber: acceptance.result.poNumber,
        manufacturerName: acceptedWithMfr.manufacturerCompanyName,
        chemistry: resp.offeredChemistry,
        quantity: resp.quantityOffered,
        unitPrice: resp.unitPriceAmount,
        currency: resp.unitPriceCurrency,
        totalPrice: resp.totalPriceAmount ?? resp.unitPriceAmount * resp.quantityOffered,
        leadTimeWeeks,
      }).catch((err) => console.error("Failed to send acceptance email to buyer:", err));
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(acceptance.result, {
      standard: "EBATT-047",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_acceptance_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
