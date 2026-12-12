/**
 * GET /api/v1/admin/atlas/review
 * Paginated list of Atlas manufacturers in a given atlas_stage for review.
 * Requires super_admin. Read-only over the Sprint-1 review queries; does not
 * touch /query or write any stage.
 *
 * Deterministic check order: 503 no DB -> 401 unauth -> 403 not super_admin ->
 * 400 invalid query (Zod before DB) -> 200.
 *
 * Mirrors the auth flow of
 * src/app/api/v1/admin/atlas/manufacturers/[manufacturerId]/tier/route.ts.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { reviewListQuerySchema } from "@/lib/atlas/review-schemas";
import { listManufacturersForReview } from "@/lib/atlas/review-queries";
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

    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const url = new URL(request.url);
    const parsed = reviewListQuerySchema.safeParse(
      Object.fromEntries(url.searchParams),
    );
    if (!parsed.success) {
      return apiError("validation_error", "Invalid query", {
        status: 400,
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const { stage, q, page, pageSize } = parsed.data;
    const result = await listManufacturersForReview(
      env.DB,
      stage,
      q,
      page,
      pageSize,
    );

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { ...result, page, pageSize },
      { standard: "EBATT-242", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_atlas_review_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
