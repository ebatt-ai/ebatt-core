/**
 * EBATT-874 Sprint 2 — the pure HTTP response mappers for the Letter of Intent authorise route.
 *
 * Extracted from `route.ts` unchanged so the route stays under the project's 300-line cap while
 * Sprint 2 adds the R-3 refusal and the `letter_not_stored` 500 mapping. Nothing here reads the
 * request or the database; each function turns a core refusal into the envelope the route returns.
 */
import { apiError, apiSuccess } from "@/lib/api/response";
import type { LetterContextError } from "@/lib/quotes/letter-data";
import type { AuthoriseLetterRefusal, LegacyAcceptPayload } from "@/lib/quotes/letter-authorise";
import type { AcceptanceError } from "@/lib/quotes/acceptance-queries";
import type { AcceptQuoteError } from "@/lib/ee-bridge/quotes";
import type { QuoteLetter } from "@/lib/quotes/letter-store";

/** EBATT-915: the absent-commercial-layer refusal message; exported so its test asserts it. */
export const COMMERCIAL_LAYER_MESSAGE =
  "Quote acceptance requires the commercial layer, which is not included in this build.";

/** The wordings and statuses the two accept surfaces already use (accept/route.ts:61-84). */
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
  invalid_quote_status: "Quote is not in a status that allows acceptance",
  response_not_found: "Quote response not found",
  response_not_submitted: "Response is not in submitted status and cannot be accepted",
  response_expired: "Response has expired and can no longer be accepted",
  response_quote_mismatch: "Response does not belong to the specified quote",
  already_accepted: "A response has already been accepted for this quote",
};

function getErrorType(error: AcceptanceError): "validation_error" | "authorization_error" {
  return error === "not_owner" ? "authorization_error" : "validation_error";
}

/** SPEC §4.8 / plan §15.4.1: the preview route's exact loader refusal map. */
export function loaderErrorResponse(error: LetterContextError, requestId: string): Response {
  switch (error) {
    case "not_owner":
      return apiError("authorization_error", "You do not have permission to read this letter", {
        status: 403,
        requestId,
      });
    case "invalid_state":
      return apiError("validation_error", "This quote cannot be accepted", { status: 409, requestId });
    case "not_found":
    case "not_buyer":
    case "response_not_found":
      return apiError("validation_error", "Letter not found", { status: 404, requestId });
  }
}

/** The core's pre-accept refusals (plan §15.4.3). */
export function refusalResponse(error: AuthoriseLetterRefusal, requestId: string): Response {
  switch (error) {
    case "authority_not_confirmed":
      return apiError("validation_error", "Confirm your authority to issue this letter", { requestId });
    case "missing_signatory":
      return apiError("validation_error", "Enter the signatory name and title", { requestId });
    case "invalid_order":
      return apiError("validation_error", "Invalid document order", { requestId });
    case "invalid_end_date":
      return apiError("validation_error", "Invalid end date", { requestId });
    case "stale_letter":
      return apiError("validation_error", "The letter has changed. Please read it again.", {
        status: 409,
        requestId,
        details: { code: "stale_letter" },
      });
    case "already_authorised":
      return apiError("validation_error", "This letter has already been authorised", {
        status: 409,
        requestId,
        details: { code: "already_authorised" },
      });
  }
}

export function genericAcceptError(error: AcceptQuoteError, requestId: string): Response {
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

/**
 * A refused accept. `letter_not_stored` is an internal invariant failure (the accept committed but
 * this call's guarded letter insert did not), so it answers 500, never the 409 an accept refusal
 * would.
 */
export function acceptFailureResponse(id: string, error: string, requestId: string): Response {
  if (error === "letter_not_stored") {
    return apiError("internal_error", "The letter could not be stored", {
      status: 500,
      requestId,
    });
  }
  if (id.startsWith("q_")) return genericAcceptError(error as AcceptQuoteError, requestId);
  const legacy = error as AcceptanceError;
  return apiError(
    getErrorType(legacy),
    ACCEPTANCE_ERROR_MESSAGE[legacy] ?? "The quote could not be accepted",
    { status: ACCEPTANCE_ERROR_STATUS[legacy] ?? 409, requestId },
  );
}

export function successResponse(
  letter: QuoteLetter,
  requestId: string,
  startTime: number,
  legacyAccept?: LegacyAcceptPayload,
): Response {
  return apiSuccess(
    {
      letterId: letter.id,
      templateVersion: letter.templateVersion,
      bodySha256: letter.bodySha256,
      authorisedAt: letter.authorisedAt,
      ...(legacyAccept === undefined
        ? {}
        : {
            acceptedResponse: legacyAccept.acceptedResponse,
            projectId: legacyAccept.projectId,
            acceptedAt: legacyAccept.acceptedAt,
          }),
    },
    { standard: "EBATT-870", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
  );
}
