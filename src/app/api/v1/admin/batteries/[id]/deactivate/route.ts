/**
 * POST /api/v1/admin/batteries/[id]/deactivate
 * Deactivate a catalog battery (sets deactivated_at = unixepoch()). Requires
 * an operator super_admin (requirePlatformRole). Removes the battery from user-facing list/search/selection/AI
 * surfaces while keeping saved designs/quotes resolvable, and bumps the
 * catalog_version KV counter (EBATT-317) so cached AI tool results bust
 * immediately instead of waiting out the TTL.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { setBatteryDeactivated } from "@/lib/batteries/queries";
import { bumpCatalogVersion } from "@/lib/ai/cache";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

export async function POST(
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

    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const { id } = await params;
    const batteryId = parseInt(id, 10);
    if (isNaN(batteryId) || batteryId <= 0) {
      return apiError("validation_error", "Invalid battery ID", {
        status: 400,
        requestId,
      });
    }

    const result = await setBatteryDeactivated(env.DB, batteryId, true);
    if (result.changes === 0) {
      return apiError("validation_error", "Battery not found", {
        status: 404,
        requestId,
      });
    }

    // Bust cached AI catalog tool results immediately. Best-effort — a KV miss
    // degrades to a no-op and must not fail the request. Awaited INSIDE the try
    // (EBATT-316 lesson: an un-awaited promise escapes this catch → framework 500).
    await bumpCatalogVersion(env.AI_CACHE);

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { id: batteryId, deactivated_at: result.deactivated_at },
      { standard: "EBATT-319", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_battery_deactivate_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
