/**
 * GET /api/v1/project-documents
 * List the authenticated user's uploaded project documents, paginated.
 * Auth-gated (any authenticated user).
 * EBATT-052 Sprint 1 Phase 2.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { listUserUploads } from "@/lib/project-documents/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env;
    const env: Env = { DB: cfCtx?.DB };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Auth check
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // Parse pagination params
    const url = new URL(request.url);
    const limitParam = url.searchParams.get("limit");
    const offsetParam = url.searchParams.get("offset");
    const limit = Math.min(
      Math.max(parseInt(limitParam || "20", 10) || 20, 1),
      100,
    );
    const offset = Math.max(parseInt(offsetParam || "0", 10) || 0, 0);

    const { uploads, total } = await listUserUploads(
      env.DB,
      auth.context.userId,
      { limit, offset },
    );

    return apiSuccess(
      {
        uploads,
        pagination: {
          total,
          limit,
          offset,
          hasMore: offset + limit < total,
        },
      },
      { standard: "EBATT-052", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_document_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
