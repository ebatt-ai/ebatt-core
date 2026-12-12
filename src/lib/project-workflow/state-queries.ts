/**
 * State projection and step result queries for project workflows.
 * Used by tool pages to pre-populate inputs from workflow state
 * and report step completion back to the workflow.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  WorkflowStep,
  WorkflowStepEntry,
  WorkflowDeliverable,
} from './schemas';
import { mapWorkflowRow } from './schemas';
import type { ProjectWorkflowRow } from './schemas';

/** State projection for a tool page — contains only what the page needs. */
export interface WorkflowPageState {
  workflowId: string;
  workflowState: string;
  /** Input parameters for the requested step (null if not stored yet). */
  inputParams: Record<string, unknown> | null;
  /** Current status of the requested step. */
  stepStatus: string | null;
  /** Project requirements from the workflow. */
  requirements: Record<string, unknown> | null;
  /** Overall step progress: { total, completed, pending, ready }. */
  progress: {
    total: number;
    completed: number;
    pending: number;
    ready: number;
  };
  /** Deliverables from all completed steps. */
  completedDeliverables: Array<{
    step: WorkflowStep;
    deliverables: WorkflowDeliverable[];
  }>;
  /** All steps with their current status (for progress bar rendering). */
  steps: Array<{
    step: WorkflowStep;
    status: string;
    resultSummary?: string;
  }>;
  /** Associated quote request ID (for RFQ step URL). */
  quoteRequestId: string | null;
}

/** Result data that a tool page reports after step completion. */
export interface StepResult {
  /** Result data to store (e.g., sizing calculation output). */
  result: Record<string, unknown>;
  /** Summary text for the step entry. */
  resultSummary?: string;
  /** Deliverables produced by this step. */
  deliverables?: WorkflowDeliverable[];
}

/**
 * Get workflow state projected for a specific tool page.
 * Returns input_params for the requested step, overall progress,
 * and deliverables from completed steps.
 * Enforces user isolation via userId.
 */
export async function getWorkflowPageState(
  db: D1Database,
  workflowId: string,
  userId: string,
  step: WorkflowStep,
): Promise<WorkflowPageState | null> {
  const row = await db.prepare(
    'SELECT * FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<ProjectWorkflowRow>();

  if (!row) return null;

  const workflow = mapWorkflowRow(row);
  const requestedStep = workflow.steps.find((s) => s.step === step) ?? null;

  const progress = {
    total: workflow.steps.length,
    completed: workflow.steps.filter((s) => s.status === 'complete').length,
    pending: workflow.steps.filter((s) =>
      s.status === 'pending' || s.status === 'running',
    ).length,
    ready: workflow.steps.filter((s) => s.status === 'ready').length,
  };

  const completedDeliverables = workflow.steps
    .filter((s) => s.status === 'complete' && s.deliverables && s.deliverables.length > 0)
    .map((s) => ({
      step: s.step,
      deliverables: s.deliverables!,
    }));

  const stepsSummary = workflow.steps.map((s) => ({
    step: s.step,
    status: s.status,
    resultSummary: s.resultSummary,
  }));

  return {
    workflowId: workflow.id,
    workflowState: workflow.workflowState,
    inputParams: requestedStep?.input_params ?? null,
    stepStatus: requestedStep?.status ?? null,
    requirements: workflow.requirements,
    progress,
    completedDeliverables,
    steps: stepsSummary,
    quoteRequestId: workflow.quoteRequestId,
  };
}

/**
 * Add a deliverable to a workflow step's deliverables array.
 * Read-modify-write on the JSON column. Does NOT change step status.
 * Used by upload-deliverable route after R2 upload succeeds.
 * Enforces user isolation via userId.
 */
export async function addStepDeliverable(
  db: D1Database,
  workflowId: string,
  userId: string,
  step: WorkflowStep,
  deliverable: WorkflowDeliverable,
): Promise<WorkflowStepEntry[] | null> {
  const row = await db.prepare(
    'SELECT completed_steps FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<Pick<ProjectWorkflowRow, 'completed_steps'>>();

  if (!row) return null;

  const steps: WorkflowStepEntry[] = JSON.parse(row.completed_steps);
  const entry = steps.find((s) => s.step === step);
  if (!entry) return null;

  if (!entry.deliverables) {
    entry.deliverables = [];
  }

  // Replace existing deliverable of same type, or append
  const existingIdx = entry.deliverables.findIndex((d) => d.type === deliverable.type);
  if (existingIdx >= 0) {
    entry.deliverables[existingIdx] = deliverable;
  } else {
    entry.deliverables.push(deliverable);
  }

  await db.prepare(
    `UPDATE project_workflows
     SET completed_steps = ?, updated_at = unixepoch()
     WHERE id = ? AND user_id = ?`,
  ).bind(JSON.stringify(steps), workflowId, userId).run();

  return steps;
}

/**
 * Update a step's result after a tool page completes its work.
 * Sets the step status to 'complete', stores deliverables, and
 * triggers auto-complete check if all steps are terminal.
 * Enforces user isolation via userId.
 */
export async function updateStepResult(
  db: D1Database,
  workflowId: string,
  userId: string,
  step: WorkflowStep,
  stepResult: StepResult,
): Promise<WorkflowStepEntry[] | null> {
  const row = await db.prepare(
    'SELECT completed_steps, workflow_state FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<Pick<ProjectWorkflowRow, 'completed_steps' | 'workflow_state'>>();

  if (!row) return null;

  const steps: WorkflowStepEntry[] = JSON.parse(row.completed_steps);
  const entry = steps.find((s) => s.step === step);
  if (!entry) return null;

  // Only allow updating steps that are 'ready' or 'pending'
  if (entry.status !== 'ready' && entry.status !== 'pending') {
    return null;
  }

  entry.status = 'complete';
  entry.resultSummary = stepResult.resultSummary;
  if (stepResult.deliverables && stepResult.deliverables.length > 0) {
    entry.deliverables = stepResult.deliverables;
  }

  // Check if all steps are terminal (complete, failed, or skipped)
  const allTerminal = steps.every(
    (s) => s.status === 'complete' || s.status === 'failed' || s.status === 'skipped',
  );
  const newState = allTerminal ? 'complete' : row.workflow_state;

  await db.prepare(
    `UPDATE project_workflows
     SET completed_steps = ?, workflow_state = ?, updated_at = unixepoch()
     WHERE id = ? AND user_id = ?`,
  ).bind(JSON.stringify(steps), newState, workflowId, userId).run();

  return steps;
}
