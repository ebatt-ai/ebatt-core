/**
 * GET /api/v1/workflow/projects/:projectId/workflow/history — Get phase history
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getProjectForUser, getWorkflowByProject, getPhaseHistory } from "@/lib/workflow/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> },
): Promise<Response> {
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

    const { projectId } = await params;
    // #981: owner gate (projects.user_id, EBATT-508 P11) before any workflow
    // read or body parse. Unowned and cross-tenant ids get this handler's
    // existing "no workflow" 404, identical to an absent project's.
    const project = await getProjectForUser(
      env.DB,
      projectId,
      auth.context.tenantId,
      auth.context.userId,
    );
    if (!project) {
      return apiError("validation_error", "No workflow found for this project", {
        status: 404,
        requestId,
      });
    }

    const workflow = await getWorkflowByProject(
      env.DB,
      projectId,
      auth.context.tenantId,
    );
    if (!workflow) {
      return apiError("validation_error", "No workflow found for this project", {
        status: 404,
        requestId,
      });
    }

    const history = await getPhaseHistory(
      env.DB,
      workflow.id,
      auth.context.tenantId,
    );

    return apiSuccess({ history }, { standard: "EBATT-023", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_history_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
