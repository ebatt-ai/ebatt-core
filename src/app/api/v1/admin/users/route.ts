/**
 * GET /api/v1/admin/users
 * List all users in the caller's tenant. Paginated.
 * Requires admin role minimum.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listUsers } from "@/lib/admin/queries";
import { listUsersQuerySchema } from "@/lib/admin/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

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
    const parsed = listUsersQuerySchema.safeParse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });

    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const result = await listUsers(
      env.DB,
      auth.context.tenantId,
      parsed.data.page,
      parsed.data.pageSize,
    );

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, {
      standard: "EBATT-015",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_list_users_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
