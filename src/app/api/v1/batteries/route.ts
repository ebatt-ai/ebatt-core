/**
 * GET /api/v1/batteries
 * List batteries with pagination, filtering, and sorting.
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { batteryListQuerySchema } from "@/lib/batteries/schemas";
import { getBatteries } from "@/lib/batteries/queries";
import { batteryVisibility } from "@/lib/batteries/visibility";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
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

    const tenant = requestTenant(auth);

    // Build query object from URL search params
    const url = new URL(request.url);
    const rawQuery: Record<string, string> = {};
    for (const [key, value] of url.searchParams.entries()) {
      rawQuery[key] = value;
    }

    const validation = batteryListQuerySchema.safeParse(rawQuery);
    if (!validation.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const result = await getBatteries(env.DB, batteryVisibility(tenant), validation.data);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-022",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "batteries_list_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
