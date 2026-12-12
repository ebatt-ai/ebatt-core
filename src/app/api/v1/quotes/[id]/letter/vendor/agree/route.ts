/**
 * POST /api/v1/quotes/:id/letter/vendor/agree — the supplier's clause-7 agreement
 * (EBATT-874 Sprint 4).
 *
 * The route owns HTTP only: switch, env, vendor authentication (the sole 401/404 split), the
 * read-only-role 403, body validation and the error mapping. The release is written by
 * `agreeToClause7` from the authenticated principal's vendor, never from the request body, so a
 * caller cannot record an agreement for anyone else.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { apiError, apiSuccess } from "@/lib/api/response";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import { authenticateVendorForLetter } from "@/lib/quotes/letter-vendor-auth";
import { agreeToClause7, type AgreeError } from "@/lib/quotes/letter-release";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const READ_ONLY_MESSAGE = "Only an owner, admin or member may agree to clause 7";

const agreeSchema = z.object({
  signatoryName: z
    .string()
    .trim()
    .min(1, "Enter the signatory name")
    .max(200, "The signatory name is too long"),
  signatoryTitle: z
    .string()
    .trim()
    .min(1, "Enter the signatory title")
    .max(200, "The signatory title is too long"),
  authorityConfirmed: z
    .boolean()
    .refine((value) => value === true, { message: "Confirm you agree to clause 7" }),
});

interface FailureCopy {
  status: 400 | 404 | 409;
  message: string;
}

function agreeFailureCopy(error: AgreeError): FailureCopy {
  switch (error) {
    case "no_letter":
      return { status: 404, message: "Letter not found" };
    case "letter_lapsed":
      return { status: 409, message: "The Letter of Intent has expired" };
    case "not_ticked":
      return { status: 400, message: "Confirm you agree to clause 7" };
    case "missing_signatory":
      return { status: 400, message: "Enter the signatory name and title" };
  }
}

function getCloudflareEnv(): { env: Env } | undefined {
  return (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env: Env } | undefined;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  if (!isLetterOfIntentEnabled()) {
    return apiError("validation_error", "Not found", { status: 404, requestId });
  }
  const cf = getCloudflareEnv();
  if (!cf?.env?.DB) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }

  let quoteId = "";
  try {
    const { id } = await params;
    quoteId = id;
    const auth = await authenticateVendorForLetter(request, cf.env, id);
    if (!auth.ok) {
      return auth.status === 401
        ? apiError("authentication_error", auth.error, { status: 401, requestId })
        : apiError("validation_error", auth.error, { status: 404, requestId });
    }
    if (!auth.principal.canAgree) {
      return apiError("authorization_error", READ_ONLY_MESSAGE, { status: 403, requestId });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON in request body", { requestId });
    }
    const parsed = agreeSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", parsed.error.issues[0].message, { requestId });
    }

    const result = await agreeToClause7(cf.env.DB, {
      quoteId: id,
      vendor: auth.principal.vendor,
      ...parsed.data,
    });
    if (!result.ok) {
      const { status, message } = agreeFailureCopy(result.error);
      return apiError("validation_error", message, {
        status,
        requestId,
        details: { code: result.error },
      });
    }
    return apiSuccess(
      { agreed: true, agreedAt: result.agreement.agreedAt },
      { standard: "EBATT-874", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "letter_vendor_agree_error",
        requestId,
        quoteId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
