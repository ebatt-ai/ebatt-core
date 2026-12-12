/**
 * GET /api/v1/standard-systems/matches?projectId=… — the published standard systems that could
 * replace a project's custom DC design, under the caller's project read scope (EBATT-686 §4.6).
 * Read-only: matches, differences and a price comparison only where the claim is supported (OD-15).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { projectScope } from "@/lib/data/project-scope";
import { getProjectContext } from "@/lib/project-context/queries";
import { runStandardSystemMatch } from "@/lib/dc-systems/match-service";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getEnv(): Env {
  const cfCtx = (globalThis as Record<symbol, { env?: { DB?: D1Database } } | undefined>)[
    Symbol.for("__cloudflare-context__")
  ]?.env;
  return { DB: cfCtx?.DB as D1Database };
}

/** §4.6: a bounded opaque project id (the read scope, not this schema, decides visibility). */
const projectIdSchema = z.string().min(1).max(128);

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const startedAt = performance.now();
  try {
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    }
    const auth = await authenticateRequest(request, env as never);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    }
    const parsed = projectIdSchema.safeParse(request.nextUrl.searchParams.get("projectId"));
    if (!parsed.success) {
      return apiError("validation_error", "projectId query parameter is required", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }
    // The one authorization gate: a project the scope cannot read is a 404, never an empty list.
    const project = await getProjectContext(env.DB, parsed.data, projectScope(auth.context));
    if (project === null) {
      return apiError("validation_error", "Project not found", { status: 404, requestId });
    }
    const result = await runStandardSystemMatch(env.DB, project);
    return apiSuccess(result, {
      standard: "EBATT-686",
      requestId,
      responseTimeMs: Math.round(performance.now() - startedAt),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "standard_system_match_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
