/**
 * GET /api/v1/batteries/ups-eligible (EBATT-950, UPS_FORM).
 *
 * The UPS picker's only product source. Anonymous callers are allowed (the tool
 * is public); the response carries the minted anon cookie so the following
 * sizing POST spends the same free-use budget. A new sibling route: the
 * existing `src/app/api/v1/batteries/` routes are not edited.
 */
import { NextRequest } from "next/server";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { batteryVisibilityForTenantId } from "@/lib/batteries/visibility";
import { listUpsEligibleProducts } from "@/lib/batteries/ups-eligible";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequestAllowAnon(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const visibility = await batteryVisibilityForTenantId(auth.context.tenantId, env);
    const products = await listUpsEligibleProducts(env.DB, visibility);
    const responseTimeMs = Math.round(performance.now() - startTime);

    const response = apiSuccess({ products }, {
      standard: "EBATT-950",
      requestId,
      responseTimeMs,
    });
    // A dropped cookie mints a fresh anon id on the next call, resetting the
    // free-use budget (src/app/api/v1/calculate/ups/route.ts:60-75).
    if (auth.anon && auth.anonCookieToSet) {
      response.headers.append("Set-Cookie", auth.anonCookieToSet);
    }
    return response;
  } catch (error) {
    console.error(JSON.stringify({
      event: "ups_eligible_products_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
