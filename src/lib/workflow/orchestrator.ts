/**
 * Workflow Orchestrator — coordination layer (EBATT-023 Sprint 3).
 * Glues state machine + phase executors + D1 queries.
 * This is what Sprint 4's DO and API routes will call.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  WorkflowPhase,
  WorkflowRow,
  PhaseHistoryRow,
  LoadProfile,
} from "./types";
import { WorkflowStateMachine } from "./state-machine";
import type { PhaseExecutionResult, ProjectContext } from "./phase-executors";
import {
  executeLoadProfile,
  executeIEEE485Calc,
  executeBatterySelect,
  executeSpatialLayout,
  executeVentilation,
  executeDocumentation,
} from "./phase-executors";
import {
  createWorkflow,
  getWorkflow,
  getProject,
  updateWorkflowPhase,
  recordPhaseHistory,
  getPhaseHistory,
  createApproval,
  updateApproval,
  getPendingApprovals,
} from "./queries";

/** Configuration for the orchestrator */
export interface OrchestratorConfig {
  db: D1Database;
  tenantId: string;
}

/** Workflow status snapshot */
export interface WorkflowStatusSnapshot {
  workflow: WorkflowRow;
  currentPhase: WorkflowPhase;
  history: PhaseHistoryRow[];
}

/**
 * Coordinates state machine transitions, phase execution, and D1 persistence.
 */
export class WorkflowOrchestrator {
  private readonly db: D1Database;
  private readonly tenantId: string;

  constructor(config: OrchestratorConfig) {
    this.db = config.db;
    this.tenantId = config.tenantId;
  }

  /** Create a new workflow for a project */
  async startWorkflow(
    projectId: string,
    userId: string,
  ): Promise<WorkflowRow> {
    const workflow = await createWorkflow(this.db, {
      projectId,
      tenantId: this.tenantId,
      userId,
    });
    await recordPhaseHistory(this.db, {
      workflowId: workflow.id,
      tenantId: this.tenantId,
      phase: "load-profile",
      fromStatus: "none",
      toStatus: "pending",
      actor: "system",
      reason: "Workflow created",
    });
    return workflow;
  }

  /** Get current workflow status with history */
  async getWorkflowStatus(
    workflowId: string,
  ): Promise<WorkflowStatusSnapshot | null> {
    const workflow = await getWorkflow(this.db, workflowId, this.tenantId);
    if (!workflow) return null;
    const history = await getPhaseHistory(this.db, workflowId, this.tenantId);
    return {
      workflow,
      currentPhase: workflow.current_phase,
      history,
    };
  }

  /** Execute the current phase with given input */
  async executePhase(
    workflowId: string,
    input?: unknown,
  ): Promise<PhaseExecutionResult> {
    const workflow = await getWorkflow(this.db, workflowId, this.tenantId);
    if (!workflow) {
      return { success: false, error: `Workflow ${workflowId} not found` };
    }
    if (workflow.status === "failed") {
      return { success: false, error: "Workflow is in failed state" };
    }

    // Read actual phase status from D1 history (Sprint 4 fix — was hardcoded 'pending')
    const history = await getPhaseHistory(this.db, workflowId, this.tenantId);
    const latestEntry = history
      .filter((h) => h.phase === workflow.current_phase)
      .pop();
    const actualStatus = latestEntry?.to_status ?? "pending";

    // Allow retry of failed phases: treat 'failed' as 'pending' for state machine
    const smStatus = actualStatus === "failed" ? "pending" : actualStatus;

    const sm = new WorkflowStateMachine(
      workflow.current_phase,
      smStatus as "pending" | "in-progress" | "review" | "approved" | "completed" | "failed" | "skipped",
    );

    // Start the phase
    const startResult = sm.transition("start");
    if (!startResult.success) {
      return { success: false, error: startResult.error };
    }

    // Record the transition
    await recordPhaseHistory(this.db, {
      workflowId,
      tenantId: this.tenantId,
      phase: workflow.current_phase,
      fromStatus: actualStatus,
      toStatus: "in-progress",
      actor: "system",
      reason: actualStatus === "failed" ? "Retrying after failure" : undefined,
    });
    await updateWorkflowPhase(
      this.db,
      workflowId,
      this.tenantId,
      workflow.current_phase,
      "active",
    );

    // Read project context for executors (Sprint 4 fix — was hardcoded values)
    const project = await getProject(this.db, workflow.project_id, this.tenantId);
    const projectContext: ProjectContext | undefined = project
      ? {
          systemVoltage: project.system_voltage ?? 48,
          applicationType: project.application_type ?? undefined,
        }
      : undefined;

    // Run the appropriate executor
    const execResult = await this.runExecutor(
      workflow.current_phase,
      workflowId,
      input,
      projectContext,
    );

    if (!execResult.success) {
      // Transition to failed
      await recordPhaseHistory(this.db, {
        workflowId,
        tenantId: this.tenantId,
        phase: workflow.current_phase,
        fromStatus: "in-progress",
        toStatus: "failed",
        actor: "system",
        reason: execResult.error,
      });
      await updateWorkflowPhase(
        this.db,
        workflowId,
        this.tenantId,
        workflow.current_phase,
        "failed",
      );
      return execResult;
    }

    // If approval required, move to review; otherwise complete
    if (sm.requiresApproval(workflow.current_phase)) {
      await recordPhaseHistory(this.db, {
        workflowId,
        tenantId: this.tenantId,
        phase: workflow.current_phase,
        fromStatus: "in-progress",
        toStatus: "review",
        actor: "system",
      });
    } else {
      await recordPhaseHistory(this.db, {
        workflowId,
        tenantId: this.tenantId,
        phase: workflow.current_phase,
        fromStatus: "in-progress",
        toStatus: "completed",
        actor: "system",
      });
    }

    return execResult;
  }

  /** Advance from current completed/approved phase to the next */
  async advanceToNextPhase(
    workflowId: string,
    actor: string,
  ): Promise<{ success: boolean; newPhase?: WorkflowPhase; error?: string }> {
    const workflow = await getWorkflow(this.db, workflowId, this.tenantId);
    if (!workflow) {
      return { success: false, error: `Workflow ${workflowId} not found` };
    }

    const sm = new WorkflowStateMachine(workflow.current_phase, "completed");
    const advResult = sm.advanceToNext();
    if (!advResult.success) {
      return { success: false, error: advResult.error };
    }

    await updateWorkflowPhase(
      this.db,
      workflowId,
      this.tenantId,
      advResult.newPhase!,
      "active",
    );
    await recordPhaseHistory(this.db, {
      workflowId,
      tenantId: this.tenantId,
      phase: advResult.newPhase!,
      fromStatus: "none",
      toStatus: "pending",
      actor,
      reason: `Advanced from ${workflow.current_phase}`,
    });

    return { success: true, newPhase: advResult.newPhase };
  }

  /** Request approval for the current phase */
  async requestApproval(
    workflowId: string,
    actor: string,
  ): Promise<{ success: boolean; error?: string }> {
    const workflow = await getWorkflow(this.db, workflowId, this.tenantId);
    if (!workflow) {
      return { success: false, error: `Workflow ${workflowId} not found` };
    }

    const sm = new WorkflowStateMachine(workflow.current_phase, "in-progress");
    if (!sm.requiresApproval(workflow.current_phase)) {
      return {
        success: false,
        error: `Phase '${workflow.current_phase}' does not require approval`,
      };
    }

    await createApproval(this.db, {
      workflowId,
      tenantId: this.tenantId,
      phase: workflow.current_phase,
      requestedBy: actor,
    });
    await recordPhaseHistory(this.db, {
      workflowId,
      tenantId: this.tenantId,
      phase: workflow.current_phase,
      fromStatus: "in-progress",
      toStatus: "review",
      actor,
      reason: "Approval requested",
    });
    return { success: true };
  }

  /** Process an approval decision */
  async processApproval(
    workflowId: string,
    actor: string,
    decision: "approve" | "reject",
    comments?: string,
  ): Promise<{ success: boolean; error?: string }> {
    const workflow = await getWorkflow(this.db, workflowId, this.tenantId);
    if (!workflow) {
      return { success: false, error: `Workflow ${workflowId} not found` };
    }

    const pending = await getPendingApprovals(
      this.db,
      workflowId,
      this.tenantId,
    );
    if (pending.length === 0) {
      return { success: false, error: "No pending approvals found" };
    }
    const approval = pending[0];

    if (decision === "approve") {
      await updateApproval(this.db, approval.id, this.tenantId, {
        status: "approved",
        reviewedBy: actor,
        comments,
      });
      await recordPhaseHistory(this.db, {
        workflowId,
        tenantId: this.tenantId,
        phase: workflow.current_phase,
        fromStatus: "review",
        toStatus: "approved",
        actor,
        reason: comments ?? "Approved",
      });
    } else {
      await updateApproval(this.db, approval.id, this.tenantId, {
        status: "rejected",
        reviewedBy: actor,
        comments,
      });
      await recordPhaseHistory(this.db, {
        workflowId,
        tenantId: this.tenantId,
        phase: workflow.current_phase,
        fromStatus: "review",
        toStatus: "in-progress",
        actor,
        reason: comments ?? "Rejected — revise and resubmit",
      });
    }

    return { success: true };
  }

  /** Route to the correct phase executor */
  private async runExecutor(
    phase: WorkflowPhase,
    workflowId: string,
    input?: unknown,
    projectContext?: ProjectContext,
  ): Promise<PhaseExecutionResult> {
    switch (phase) {
      case "load-profile":
        return executeLoadProfile(
          this.db,
          workflowId,
          this.tenantId,
          input as LoadProfile,
        );
      case "ieee485-calc":
        return executeIEEE485Calc(
          this.db,
          workflowId,
          this.tenantId,
          projectContext,
        );
      case "battery-select":
        return executeBatterySelect(
          this.db,
          workflowId,
          this.tenantId,
          input as { applicationType?: string; criticality?: string } | undefined,
          projectContext,
        );
      case "spatial-layout":
        return executeSpatialLayout(
          this.db,
          workflowId,
          this.tenantId,
          input as { length: number; width: number; height: number },
          projectContext,
        );
      case "ventilation":
        return executeVentilation(this.db, workflowId, this.tenantId);
      case "documentation":
        return executeDocumentation(this.db, workflowId, this.tenantId);
      default:
        return { success: false, error: `Unknown phase: ${phase}` };
    }
  }
}
