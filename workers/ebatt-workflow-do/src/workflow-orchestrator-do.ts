import type { WorkflowState, WorkflowPhase, PhaseState } from "./types";
import { PHASE_ORDER } from "./types";

/** Env bindings for the DO worker */
export interface Env {
  WORKFLOW_ORCHESTRATOR: DurableObjectNamespace;
}

/**
 * Durable Object that manages a single battery system design workflow.
 * One DO instance per workflow, keyed by workflowId.
 *
 * Routes:
 *   POST /workflow/create — initialize a new workflow
 *   GET  /workflow/status — retrieve current workflow state
 *   GET  /health          — liveness check
 */
export class WorkflowOrchestratorDO implements DurableObject {
  private doState: DurableObjectState;

  constructor(state: DurableObjectState, _env: Env) {
    this.doState = state;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    if (request.method === "POST" && path === "/workflow/create") {
      return this.handleCreate(request);
    }
    if (request.method === "GET" && path === "/workflow/status") {
      return this.handleStatus();
    }
    if (request.method === "GET" && path === "/health") {
      return Response.json({
        ok: true,
        timestamp: new Date().toISOString(),
      });
    }

    return Response.json({ error: "Not found" }, { status: 404 });
  }

  private async handleCreate(request: Request): Promise<Response> {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return Response.json(
        { error: "Invalid JSON body" },
        { status: 400 },
      );
    }

    const workflowId = body.workflowId as string | undefined;
    const projectId = body.projectId as string | undefined;
    const tenantId = body.tenantId as string | undefined;
    const userId = body.userId as string | undefined;

    if (!workflowId || !projectId || !tenantId || !userId) {
      return Response.json(
        {
          error:
            "Missing required fields: workflowId, projectId, tenantId, userId",
        },
        { status: 400 },
      );
    }

    // Check for duplicate creation
    const existing =
      await this.doState.storage.get<WorkflowState>("workflow");
    if (existing) {
      return Response.json(
        { error: "Workflow already exists", workflowId: existing.workflowId },
        { status: 409 },
      );
    }

    // Initialize all phases as pending
    const now = new Date().toISOString();
    const phases = {} as Record<WorkflowPhase, PhaseState>;
    for (const phase of PHASE_ORDER) {
      phases[phase] = { phase, status: "pending" };
    }

    const workflow: WorkflowState = {
      workflowId,
      projectId,
      tenantId,
      userId,
      status: "created",
      currentPhase: "load-profile",
      phases,
      createdAt: now,
      updatedAt: now,
    };

    await this.doState.storage.put("workflow", workflow);

    return Response.json({ success: true, workflow }, { status: 201 });
  }

  private async handleStatus(): Promise<Response> {
    const workflow =
      await this.doState.storage.get<WorkflowState>("workflow");
    if (!workflow) {
      return Response.json({ error: "No workflow found" }, { status: 404 });
    }
    return Response.json({ success: true, workflow });
  }
}
