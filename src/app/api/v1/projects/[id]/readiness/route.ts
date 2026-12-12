/**
 * GET /api/v1/projects/[id]/readiness — what the chosen sizing method still needs.
 * EBATT-923 (programme assistant-wave1-2026-12, item W1_1).
 *
 * Auth-gated and project-scoped exactly like GET /api/v1/projects/[id]: the same
 * getProjectContext + projectScope pair, and the same 404 body for an unknown id and
 * another org's id. D1 reads only; no model; the contract subtraction is pure.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiError, apiSuccess } from "@/lib/api/response";
import { evaluateReadiness } from "@/lib/ai/readiness/missing";
import { getProjectContext } from "@/lib/project-context/queries";
import { projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

function getEnv(): Env {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  return { DB: cfCtx?.DB };
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const { id } = await params;
    const env = getEnv();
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

    const project = await getProjectContext(env.DB, id, projectScope(auth.context));
    if (!project) {
      // Same body as GET /api/v1/projects/[id]: unknown and out-of-scope are one 404.
      return apiError("internal_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    return apiSuccess(evaluateReadiness(project), { standard: "EBATT-923", requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_readiness_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
