/**
 * POST /api/v1/workflow/projects/:projectId/workflow/approve — Request or decide approval
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getProjectForUser, getWorkflowByProject } from "@/lib/workflow/queries";
import { WorkflowOrchestrator } from "@/lib/workflow/orchestrator";
import type { D1Database } from "@/lib/cloudflare-types";
import { z } from "zod";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const approvalActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("request"),
  }),
  z.object({
    action: z.literal("decide"),
    decision: z.enum(["approve", "reject"]),
    comments: z.string().max(2000).optional(),
  }),
]);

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

    const body = await request.json();
    const validation = approvalActionSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid approval action", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const orchestrator = new WorkflowOrchestrator({
      db: env.DB,
      tenantId: auth.context.tenantId,
    });

    if (validation.data.action === "request") {
      const result = await orchestrator.requestApproval(
        workflow.id,
        auth.context.userId,
      );
      if (!result.success) {
        return apiError("validation_error", result.error ?? "Cannot request approval", {
          requestId,
        });
      }
      return apiSuccess({ approved: false, status: "review" }, {
        standard: "EBATT-023",
        requestId,
      });
    }

    // action === "decide"
    const result = await orchestrator.processApproval(
      workflow.id,
      auth.context.userId,
      validation.data.decision,
      validation.data.comments,
    );
    if (!result.success) {
      return apiError("validation_error", result.error ?? "Cannot process approval", {
        requestId,
      });
    }

    return apiSuccess(
      {
        approved: validation.data.decision === "approve",
        status: validation.data.decision === "approve" ? "approved" : "in-progress",
      },
      { standard: "EBATT-023", requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_approve_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
