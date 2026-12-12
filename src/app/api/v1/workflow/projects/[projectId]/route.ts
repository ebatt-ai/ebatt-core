/**
 * GET /api/v1/workflow/projects/:projectId — Get project with latest workflow status
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getProjectForUser, getWorkflowByProject } from "@/lib/workflow/queries";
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
    // #981: owner-scoped (projects.user_id, the project's owner — not
    // workflows.user_id, the actor; EBATT-508 P11 ruling). One 404 for
    // cross-tenant, unowned and absent ids.
    const project = await getProjectForUser(
      env.DB,
      projectId,
      auth.context.tenantId,
      auth.context.userId,
    );
    if (!project) {
      return apiError("validation_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    const workflow = await getWorkflowByProject(
      env.DB,
      projectId,
      auth.context.tenantId,
    );

    return apiSuccess(
      { project, workflow: workflow ?? null },
      { standard: "EBATT-023", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_get_project_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
