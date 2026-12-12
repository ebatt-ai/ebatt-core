/**
 * GET /api/v1/manufacturer/rfqs — List RFQs received by authenticated manufacturer.
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * Paginated, filterable by junction status.
 */
import { NextRequest } from "next/server";
import { authenticateManufacturerRequest } from "@/lib/api/manufacturer-auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  getManufacturerRfqs,
  getManufacturerRfqCounts,
} from "@/lib/quotes/manufacturer-queries";
import type { D1Database } from "@/lib/cloudflare-types";
import type { QuoteManufacturerStatus } from "../../../../../../generated/types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const VALID_STATUSES = new Set<QuoteManufacturerStatus>([
  "pending",
  "sent",
  "viewed",
  "responded",
  "declined",
  "expired",
]);

export async function GET(request: NextRequest): Promise<Response> {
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

    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const pageParam = url.searchParams.get("page");
    const limitParam = url.searchParams.get("limit");

    // Validate status filter
    let status: QuoteManufacturerStatus | undefined;
    if (statusParam) {
      if (!VALID_STATUSES.has(statusParam as QuoteManufacturerStatus)) {
        return apiError(
          "validation_error",
          `Invalid status filter. Must be one of: ${[...VALID_STATUSES].join(", ")}`,
          { status: 400, requestId },
        );
      }
      status = statusParam as QuoteManufacturerStatus;
    }

    const page = pageParam ? Math.max(1, parseInt(pageParam, 10) || 1) : 1;
    const limit = limitParam
      ? Math.min(50, Math.max(1, parseInt(limitParam, 10) || 20))
      : 20;

    const [rfqResult, counts] = await Promise.all([
      getManufacturerRfqs(env.DB, auth.context.manufacturerId, {
        status,
        page,
        limit,
      }),
      getManufacturerRfqCounts(env.DB, auth.context.manufacturerId),
    ]);

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(
      {
        rfqs: rfqResult.rfqs,
        pagination: rfqResult.pagination,
        counts,
      },
      { standard: "EBATT-040", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "manufacturer_rfq_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
