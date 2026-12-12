/**
 * GET /api/v1/admin/quotes — List all quotes across all users (admin overview)
 * Requires a platform operator admin (requirePlatformRole).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listAllQuotes } from "@/lib/admin/manufacturer-queries";
import { adminQuoteListQuerySchema } from "@/lib/quotes/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    }

    const url = new URL(request.url);
    const parsed = adminQuoteListQuerySchema.safeParse({
      status: url.searchParams.get("status") ?? undefined,
      page: url.searchParams.get("page") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });

    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const result = await listAllQuotes(env.DB, parsed.data);
    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, { standard: "EBATT-040", requestId, responseTimeMs });
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_list_quotes_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
