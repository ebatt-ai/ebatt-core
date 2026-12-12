/**
 * POST /api/v1/workflow/projects/:projectId/workflow — Start a workflow
 * GET  /api/v1/workflow/projects/:projectId/workflow — Get workflow status
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getProjectForUser, getWorkflowByProject, updateProjectStatus } from "@/lib/workflow/queries";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function POST(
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
    // The gate runs before startWorkflow(projectId, userId), so a non-owner can
    // no longer start a workflow, as actor, on another user's project.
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

    // Check for existing workflow
    const existing = await getWorkflowByProject(
      env.DB,
      projectId,
      auth.context.tenantId,
    );
    if (existing) {
      return apiError("validation_error", "Project already has an active workflow", {
        requestId,
        details: { workflowId: existing.id },
      });
    }

    const orchestrator = new WorkflowOrchestrator({
      db: env.DB,
      tenantId: auth.context.tenantId,
    });

    const workflow = await orchestrator.startWorkflow(
      projectId,
      auth.context.userId,
    );
    await updateProjectStatus(
      env.DB,
      projectId,
      auth.context.tenantId,
      "active",
    );

    return apiSuccess(workflow, { standard: "EBATT-023", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_start_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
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

    const orchestrator = new WorkflowOrchestrator({
      db: env.DB,
      tenantId: auth.context.tenantId,
    });
    const status = await orchestrator.getWorkflowStatus(workflow.id);

    return apiSuccess(status, { standard: "EBATT-023", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_get_status_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
