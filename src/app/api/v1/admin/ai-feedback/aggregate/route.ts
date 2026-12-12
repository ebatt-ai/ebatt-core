/**
 * GET /api/v1/admin/ai-feedback/aggregate
 *
 * Read-only aggregate over exactly the rows the sibling list route pages
 * through (EBATT-480 / P05, Sprint 3): week × vote, by qualifier, by model, by
 * surfaced manufacturer, plus totals and a `truncated` flag.
 *
 * Same guard as the list route — admin minimum, tenant from the session. Takes
 * the identical filter query string, which is what keeps the strip and the
 * table describing the same set (spec §3 step 6).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { aggregateAdminFeedback } from "@/lib/ai/admin-feedback-queries";
import { parseAdminFeedbackFilters } from "@/lib/ai/admin-feedback-filters";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for("__cloudflare-context__")
    ]?.env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const filters = parseAdminFeedbackFilters(new URL(request.url));

    // As with the list route, a `manufacturer` filter puts this on the capped
    // in-JS scan path (spec §4.1) and sets `truncated` at AGGREGATE_ROW_CAP.
    const aggregate = await aggregateAdminFeedback(env.DB, auth.context.tenantId, filters);

    // Returned as-is: `truncated` and the honest empty `byManufacturer`
    // (spec §2.4) are already correct from the query layer and must not be
    // re-derived here.
    return apiSuccess(aggregate, { standard: "EBATT-480", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_ai_feedback_aggregate_get_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
