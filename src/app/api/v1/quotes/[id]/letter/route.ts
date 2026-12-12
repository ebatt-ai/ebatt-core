/**
 * POST /api/v1/quotes/:id/letter — the browser-free Letter of Intent preview (EBATT-870 Sprint 4).
 *
 * Renders the `loi@1` body from stored data plus the buyer's choices and returns it with its
 * SHA-256 for the screen to post back on authorise. It writes nothing. SPEC operator amendment 2
 * makes this a POST with a JSON body so no personal data travels in the URL; the page stays a GET.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { isLetterOfIntentEnabled } from "@/lib/quotes/letter-switch";
import {
  loadLetterContext,
  type LetterContextError,
} from "@/lib/quotes/letter-data";
import {
  LETTER_TEMPLATE_VERSION,
  hashLetterText,
  orderEntries,
  renderLetterOfIntent,
  resolveEndDate,
  resolveOrder,
} from "@/lib/quotes/letter-of-intent";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const previewBodySchema = z.object({
  responseId: z.string().min(1).optional(),
  endDate: z.string().optional(),
  order: z.array(z.number()).optional(),
  signatoryName: z.string().optional(),
  signatoryTitle: z.string().optional(),
  buyerAddress: z.string().optional(),
  buyerPhone: z.string().optional(),
});

/** SPEC §4.8 / plan §14.4.2: the route fixes the envelope type, message and status per refusal. */
function loaderErrorResponse(error: LetterContextError, requestId: string): Response {
  switch (error) {
    case "not_owner":
      return apiError("authorization_error", "You do not have permission to read this letter", {
        status: 403,
        requestId,
      });
    case "invalid_state":
      return apiError("validation_error", "This quote cannot be accepted", {
        status: 409,
        requestId,
      });
    case "not_found":
    case "not_buyer":
    case "response_not_found":
      return apiError("validation_error", "Letter not found", { status: 404, requestId });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // The switch is read per request, before the env check and before auth (plan test case 1).
    if (!isLetterOfIntentEnabled()) {
      return apiError("validation_error", "Not found", { status: 404, requestId });
    }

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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON in request body", { requestId });
    }

    const parsed = previewBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", parsed.error.issues[0].message, { requestId });
    }
    const input = parsed.data;

    if (!id.startsWith("q_") && input.responseId === undefined) {
      return apiError("validation_error", "responseId is required", { requestId });
    }

    const loaded = await loadLetterContext(env.env.DB, id, input.responseId ?? null, {
      userId: auth.context.userId,
      email: auth.context.email,
      actor: auth.context.actor,
    });
    if (!loaded.ok) return loaderErrorResponse(loaded.error, requestId);
    const context = loaded.context;

    const order = resolveOrder(input.order ?? null);
    if (order === null) {
      return apiError("validation_error", "Invalid document order", { requestId });
    }
    const endDate = resolveEndDate(context.letterDate, input.endDate ?? null);
    if (endDate === null) {
      return apiError("validation_error", "Invalid end date", { requestId });
    }

    const signatoryName =
      (input.signatoryName ?? "").trim() || context.buyerNameDefault;
    const signatoryTitle = (input.signatoryTitle ?? "").trim();
    const buyerAddress = (input.buyerAddress ?? "").trim();
    const buyerPhone = (input.buyerPhone ?? "").trim();

    const bodyText = renderLetterOfIntent(context, {
      endDate,
      order,
      signatoryName,
      signatoryTitle,
      buyerAddress,
      buyerPhone,
    });
    const bodySha256 = await hashLetterText(bodyText);

    return apiSuccess(
      {
        letter: {
          templateVersion: LETTER_TEMPLATE_VERSION,
          bodyText,
          bodySha256,
          letterDate: context.letterDate,
          endDate,
          order: orderEntries(order),
          signatoryName,
          signatoryTitle,
          signatoryNameDefault: context.buyerNameDefault,
          supplier: { company: context.supplierCompany },
          buyer: {
            company: context.buyerCompany,
            email: context.buyerEmail,
            address: buyerAddress === "" ? null : buyerAddress,
            phone: buyerPhone === "" ? null : buyerPhone,
          },
        },
      },
      {
        standard: "EBATT-870",
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "letter_preview_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
