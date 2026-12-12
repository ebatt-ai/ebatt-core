/**
 * GET /api/v1/admin/extractions
 * List extraction history with optional filters.
 * Admin-only.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listExtractions } from "@/lib/import-export/extraction-queries";
import type { ExtractionStatus } from "@/lib/import-export/extraction-schemas";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const VALID_STATUSES: readonly string[] = [
  "pending",
  "extracting",
  "review",
  "approved",
  "rejected",
  "failed",
];

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
    const env: Env = { DB: cfCtx?.DB };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const manufacturerIdParam = url.searchParams.get("manufacturer_id");
    const pageParam = url.searchParams.get("page");
    const limitParam = url.searchParams.get("limit");

    // Validate status filter
    let status: ExtractionStatus | undefined;
    if (statusParam) {
      if (!VALID_STATUSES.includes(statusParam)) {
        return apiError(
          "validation_error",
          `Invalid status. Must be one of: ${VALID_STATUSES.join(", ")}`,
          { requestId },
        );
      }
      status = statusParam as ExtractionStatus;
    }

    const manufacturerId = manufacturerIdParam
      ? parseInt(manufacturerIdParam, 10)
      : undefined;
    const page = pageParam ? Math.max(1, parseInt(pageParam, 10) || 1) : 1;
    const limit = limitParam
      ? Math.min(100, Math.max(1, parseInt(limitParam, 10) || 20))
      : 20;

    const { rows, total } = await listExtractions(env.DB, {
      status,
      manufacturer_id: manufacturerId,
      page,
      limit,
    });

    return apiSuccess(
      {
        extractions: rows,
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.ceil(total / limit),
        },
      },
      { standard: "EBATT-038", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "extractions_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
