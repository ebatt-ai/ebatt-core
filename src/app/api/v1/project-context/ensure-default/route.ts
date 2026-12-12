/**
 * POST /api/v1/project-context/ensure-default — returns the authenticated
 * user's default project, creating one if none exists. Thin wrapper around
 * `ensureDefaultProject()` from EBATT-216 Sprint 6.
 *
 * EBATT-216 post-deploy #47 — called by useSaveAiDeliverable when an
 * authenticated user triggers Save without an active project, so the first
 * save doesn't 403 and doesn't require manual project creation.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { ensureDefaultProject } from "@/lib/project-context/ensure-default";
import { projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getEnv(): Env {
  const cfCtx = (globalThis as unknown as Record<symbol, { env?: Env }>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
  return { DB: cfCtx?.DB as D1Database };
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as never);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const result = await ensureDefaultProject(
      env.DB,
      auth.context.tenantId,
      projectScope(auth.context),
    );

    return apiSuccess(
      {
        id: result.id,
        projectCode: result.projectCode,
        created: result.created,
      },
      { standard: "EBATT-216", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "ensure_default_project_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "Failed to ensure default project", {
      requestId,
    });
  }
}
