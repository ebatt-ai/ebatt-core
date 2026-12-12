/**
 * GET /api/v1/admin/atlas/review/[manufacturerId]
 * Full review detail for one Atlas manufacturer (header + tier + products +
 * certificates + computed data-quality flags + latest decision). Requires
 * super_admin. Read-only over the Sprint-1 review queries.
 *
 * Deterministic check order: 503 no DB -> 401 unauth -> 403 not super_admin ->
 * 404 unknown manufacturerId -> 200.
 *
 * Mirrors the auth flow of
 * src/app/api/v1/admin/atlas/manufacturers/[manufacturerId]/tier/route.ts.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getManufacturerReviewDetail } from "@/lib/atlas/review-queries";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ manufacturerId: string }> },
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

    const { manufacturerId } = await params;

    const detail = await getManufacturerReviewDetail(env.DB, manufacturerId);
    if (!detail) {
      return apiError("validation_error", "Manufacturer not found", {
        status: 404,
        requestId,
      });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(detail, {
      standard: "EBATT-242",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_atlas_review_detail_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
