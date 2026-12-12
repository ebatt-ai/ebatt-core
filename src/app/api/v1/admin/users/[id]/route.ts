/**
 * GET /api/v1/admin/users/[id]
 * Get user detail by ID. Includes credit summary.
 * Requires admin role minimum.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getUserDetail } from "@/lib/admin/queries";
import { D1Database } from "@/lib/cloudflare-types";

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

    const { id } = await params;
    const user = await getUserDetail(env.DB, id, auth.context.tenantId);

    if (!user) {
      return apiError("validation_error", "User not found", {
        status: 404,
        requestId,
      });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess({ user }, {
      standard: "EBATT-015",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_user_detail_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
