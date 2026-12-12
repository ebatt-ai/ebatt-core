/**
 * GET /api/v1/admin/expert-requests
 *
 * Read-only admin oversight of expert requests (EBATT-286 / P03). Lists the
 * caller's tenant's expert_requests, paginated and optionally status-filtered.
 * Requires admin role minimum (admin + super_admin pass via ROLE_HIERARCHY).
 *
 * Strictly GET-only — no mutation surface. Claim/answer for super_admin is the
 * separate sibling P04 (widening /expert-queue). The full question_body is kept
 * out of the payload; the route ships a 200-char questionExcerpt instead (same
 * convention as the expert-queue route's shapeQueueEntry).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listAllExpertRequests } from "@/lib/expert/queries";
import { isExpertRequestStatus } from "@/lib/expert/types";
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
    const rawPage = parseInt(url.searchParams.get("page") ?? "1", 10);
    const rawSize = parseInt(url.searchParams.get("pageSize") ?? "20", 10);
    const page = Number.isFinite(rawPage) ? Math.max(1, rawPage) : 1;
    const pageSize = Number.isFinite(rawSize) ? Math.max(1, Math.min(100, rawSize)) : 20;
    const statusParam = url.searchParams.get("status");
    const status = statusParam && isExpertRequestStatus(statusParam) ? statusParam : undefined;

    const { requests, pagination } = await listAllExpertRequests(
      env.DB,
      auth.context.tenantId,
      page,
      pageSize,
      { status },
    );

    return apiSuccess(
      {
        requests: requests.map((r) => ({
          id: r.id,
          status: r.status,
          questionExcerpt: r.question_body.slice(0, 200),
          creditsCharged: r.credits_charged,
          submittedAt: r.submitted_at,
          claimedAt: r.claimed_at,
          answeredAt: r.answered_at,
          cancelledAt: r.cancelled_at,
          scheduledAt: r.scheduled_at,
          bookingStatus: r.booking_status,
          expertUserId: r.expert_user_id,
          askerEmail: r.asker_email,
          expertEmail: r.expert_email,
          project: {
            projectId: r.project_context_id,
            projectName: r.project_name,
            projectCode: r.project_code,
          },
        })),
        pagination,
      },
      { standard: "EBATT-286", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_expert_requests_get_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
