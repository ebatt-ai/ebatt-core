/**
 * GET /api/v1/admin/ai-feedback
 *
 * Read-only admin view of assistant-response feedback (EBATT-480 / P05,
 * Sprint 3). One tenant-scoped, filtered, paginated page of votes joined to the
 * answer they are about and the question that produced it.
 *
 * Strictly GET-only — this spec writes no table. Requires admin role minimum
 * (admin + super_admin pass via ROLE_HIERARCHY). The tenant ALWAYS comes from
 * the session, never from the query string.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listAdminFeedback } from "@/lib/ai/admin-feedback-queries";
import {
  parseAdminFeedbackFilters,
  parseAdminFeedbackPaging,
} from "@/lib/ai/admin-feedback-filters";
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

    const url = new URL(request.url);
    const { page, pageSize } = parseAdminFeedbackPaging(url);
    const filters = parseAdminFeedbackFilters(url);

    // Known cost (spec §4.1): `surfaced_manufacturers_json` has no SQL
    // predicate, so when `filters.manufacturer` is set `listAdminFeedback`
    // takes its slow path — a capped scan of up to AGGREGATE_ROW_CAP (10 000)
    // rows filtered and paged in JS, with `pagination.total` as the POST-filter
    // count. Every other filter is index-backed SQL.
    const result = await listAdminFeedback(
      env.DB,
      auth.context.tenantId,
      page,
      pageSize,
      filters,
    );

    // Pass `{ rows, pagination }` through whole — the Sprint 5 tab reads these
    // field names directly; rebuilding the object here would risk renaming one.
    return apiSuccess(result, { standard: "EBATT-480", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_ai_feedback_get_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
