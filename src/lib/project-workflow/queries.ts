/**
 * D1 CRUD operations for project_workflows table.
 * All queries enforce user isolation via userId parameter.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectWorkflow, WorkflowState, WorkflowStep, StepStatus, WorkflowStepEntry } from './schemas';
import { mapWorkflowRow, WORKFLOW_STEPS } from './schemas';
import type { ProjectWorkflowRow } from './schemas';

/** Create a new project workflow record. Returns the mapped workflow. */
export async function createProjectWorkflow(
  db: D1Database,
  userId: string,
  params: {
    batteryId: string;
    batterySource: string;
    requirements: Record<string, unknown>;
    projectType?: string;
    steps?: WorkflowStep[];
  },
): Promise<ProjectWorkflow> {
  const id = crypto.randomUUID();
  const stepsToUse = params.steps ?? WORKFLOW_STEPS;
  const initialSteps: WorkflowStepEntry[] = stepsToUse.map((step) => ({
    step,
    status: 'pending' as StepStatus,
  }));

  await db.prepare(
    `INSERT INTO project_workflows (id, user_id, project_type, requirements_json, selected_battery_id, selected_battery_source, workflow_state, completed_steps)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    id,
    userId,
    params.projectType ?? null,
    JSON.stringify(params.requirements),
    params.batteryId,
    params.batterySource,
    'executing',
    JSON.stringify(initialSteps),
  ).run();

  const row = await db.prepare(
    'SELECT * FROM project_workflows WHERE id = ?',
  ).bind(id).first<ProjectWorkflowRow>();

  if (!row) throw new Error('Failed to create workflow');
  return mapWorkflowRow(row);
}

/** Get a workflow by ID with user isolation. */
export async function getProjectWorkflow(
  db: D1Database,
  workflowId: string,
  userId: string,
): Promise<ProjectWorkflow | null> {
  const row = await db.prepare(
    'SELECT * FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<ProjectWorkflowRow>();

  return row ? mapWorkflowRow(row) : null;
}

/** Get the most recent non-complete workflow for a user. */
export async function getActiveWorkflow(
  db: D1Database,
  userId: string,
): Promise<ProjectWorkflow | null> {
  const row = await db.prepare(
    `SELECT * FROM project_workflows
     WHERE user_id = ? AND workflow_state != 'complete'
     ORDER BY created_at DESC LIMIT 1`,
  ).bind(userId).first<ProjectWorkflowRow>();

  return row ? mapWorkflowRow(row) : null;
}

/** Update the workflow state. */
export async function updateWorkflowState(
  db: D1Database,
  workflowId: string,
  userId: string,
  state: WorkflowState,
): Promise<void> {
  await db.prepare(
    `UPDATE project_workflows
     SET workflow_state = ?, updated_at = unixepoch()
     WHERE id = ? AND user_id = ?`,
  ).bind(state, workflowId, userId).run();
}

/**
 * Update a single step's status in the completed_steps JSON array.
 * Read-modify-write pattern on the JSON column.
 * If all steps are complete/skipped/failed, transitions state to 'complete'.
 */
export async function updateWorkflowStep(
  db: D1Database,
  workflowId: string,
  userId: string,
  step: WorkflowStep,
  status: StepStatus,
  resultSummary?: string,
): Promise<WorkflowStepEntry[]> {
  const row = await db.prepare(
    'SELECT completed_steps, workflow_state FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<Pick<ProjectWorkflowRow, 'completed_steps' | 'workflow_state'>>();

  if (!row) throw new Error('Workflow not found');

  const steps: WorkflowStepEntry[] = JSON.parse(row.completed_steps);
  const entry = steps.find((s) => s.step === step);
  if (entry) {
    entry.status = status;
    entry.resultSummary = resultSummary;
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

/**
 * Update a step's status and store input_params, page_url, and deliverables.
 * Used by step executors to set a step to 'ready' with pre-populated params.
 */
export async function updateWorkflowStepWithParams(
  db: D1Database,
  workflowId: string,
  userId: string,
  step: WorkflowStep,
  status: StepStatus,
  params: {
    input_params?: Record<string, unknown>;
    page_url?: string;
    deliverables?: WorkflowStepEntry['deliverables'];
    resultSummary?: string;
  },
): Promise<WorkflowStepEntry[]> {
  const row = await db.prepare(
    'SELECT completed_steps, workflow_state FROM project_workflows WHERE id = ? AND user_id = ?',
  ).bind(workflowId, userId).first<Pick<ProjectWorkflowRow, 'completed_steps' | 'workflow_state'>>();

  if (!row) throw new Error('Workflow not found');

  const steps: WorkflowStepEntry[] = JSON.parse(row.completed_steps);
  const entry = steps.find((s) => s.step === step);
  if (entry) {
    entry.status = status;
    if (params.input_params) entry.input_params = params.input_params;
    if (params.page_url) entry.page_url = params.page_url;
    if (params.deliverables) entry.deliverables = params.deliverables;
    if (params.resultSummary) entry.resultSummary = params.resultSummary;
  }

  // Check if all steps are terminal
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

/** Update a specific result column on the workflow. */
export async function updateWorkflowResult(
  db: D1Database,
  workflowId: string,
  userId: string,
  field: 'sizing_result_json' | 'spatial_result_json' | 'quote_request_id',
  value: string,
): Promise<void> {
  // Use parameterized field name — safe because field is a string literal union
  const sql = `UPDATE project_workflows SET ${field} = ?, updated_at = unixepoch() WHERE id = ? AND user_id = ?`;
  await db.prepare(sql).bind(value, workflowId, userId).run();
}
