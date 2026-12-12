/**
 * GET /api/v1/admin/vendor-listings — combined pending queue (listings + services).
 * Auth: authenticateRequest + requirePlatformRole('admin') (operator staff; super_admin via role hierarchy).
 * Query params: limit (default 50, max 100), offset (default 0). Same to both lists.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listPendingListings } from "@/lib/vendor-listings/listings-queries";
import { listPendingServices } from "@/lib/vendor-listings/services-queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- opennextjs-cloudflare pattern
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")];
    const env = { DB: cfCtx?.env?.DB as D1Database };
    if (!env.DB) {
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
    const rawLimit = parseInt(url.searchParams.get("limit") ?? "50", 10);
    const rawOffset = parseInt(url.searchParams.get("offset") ?? "0", 10);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(100, rawLimit)) : 50;
    const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? rawOffset : 0;

    const [listings, services, listingsCountRow, servicesCountRow] = await Promise.all([
      listPendingListings(env.DB, limit, offset),
      listPendingServices(env.DB, limit, offset),
      env.DB
        .prepare(`SELECT COUNT(*) as count FROM vendor_listings WHERE status = 'pending' AND deleted_at IS NULL`)
        .first<{ count: number }>(),
      env.DB
        .prepare(`SELECT COUNT(*) as count FROM vendor_services WHERE status = 'pending' AND deleted_at IS NULL`)
        .first<{ count: number }>(),
    ]);

    return apiSuccess(
      {
        listings,
        services,
        totalListings: listingsCountRow?.count ?? 0,
        totalServices: servicesCountRow?.count ?? 0,
      },
      { standard: "EBATT-228b", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "admin_vendor_listings_get_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
