/**
 * GET /api/v1/manufacturer/rfqs/:id — View RFQ detail for authenticated manufacturer.
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * Auto-marks RFQ as viewed (idempotent, fire-and-forget).
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getManufacturerRfqById,
  markRfqViewed,
} from "@/lib/quotes/manufacturer-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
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

    const { id } = await params;
    const rfq = await getManufacturerRfqById(
      env.DB,
      id,
      auth.context.manufacturerId,
    );

    if (!rfq) {
      return apiError("validation_error", "RFQ not found", {
        status: 404,
        requestId,
      });
    }

    // Fire-and-forget: mark as viewed (idempotent — only sent→viewed)
    markRfqViewed(env.DB, id, auth.context.manufacturerId).catch(() => {
      /* intentional: non-critical */
    });

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(
      { rfq },
      { standard: "EBATT-040", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_rfq_detail_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
