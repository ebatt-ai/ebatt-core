/**
 * POST /api/v1/manufacturer/rfqs/:id/decline — Decline an RFQ.
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * Sets junction status to 'declined' with optional reason text.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { declineRfqSchema } from "@/lib/quotes/schemas";
import { declineRfq } from "@/lib/quotes/manufacturer-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Parse and validate body
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      // Empty body is valid — reason is optional
      body = {};
    }

    const parseResult = declineRfqSchema.safeParse(body);
    if (!parseResult.success) {
      return apiError("validation_error", "Invalid request body", {
        status: 400,
        requestId,
        details: { errors: parseResult.error.flatten().fieldErrors },
      });
    }

    const { id: quoteRequestId } = await params;
    const result = await declineRfq(
      env.DB,
      quoteRequestId,
      auth.context.manufacturerId,
      parseResult.data.reason,
    );

    if (!result.success) {
      return apiError("validation_error", result.error, {
        status: 400,
        requestId,
      });
    }

    return apiSuccess(
      { declined: true },
      { standard: "EBATT-040", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_decline_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
