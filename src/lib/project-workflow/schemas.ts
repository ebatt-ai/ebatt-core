/**
 * Project workflow types, enums, and Zod schemas.
 * Tracks AI-guided battery system design workflow state.
 */
import { z } from 'zod';

/** Workflow lifecycle states. */
export type WorkflowState = 'requirements' | 'clarifying' | 'recommending' | 'executing' | 'complete';

export const WORKFLOW_STATES: WorkflowState[] = [
  'requirements', 'clarifying', 'recommending', 'executing', 'complete',
];

/** Individual design steps within the executing phase. */
export type WorkflowStep =
  | 'sizing' | 'spatial' | 'floor_plan' | 'sld' | '3d'
  | 'risk_assessment' | 'logistics' | 'rfq';

export const WORKFLOW_STEPS: WorkflowStep[] = [
  'sizing', 'spatial', 'floor_plan', 'sld', '3d',
  'risk_assessment', 'logistics', 'rfq',
];

/** Human-readable labels for each step. */
export const STEP_LABELS: Record<WorkflowStep, string> = {
  sizing: 'IEEE 485 Battery Sizing',
  spatial: 'Spatial Layout Optimization',
  floor_plan: 'Floor Plan Drawing',
  sld: 'Single-Line Diagram',
  '3d': '3D Visualization',
  risk_assessment: 'Design Risk Assessment',
  logistics: 'Shipping Logistics',
  rfq: 'Request for Quotation',
};

/** Status of an individual workflow step. */
export type StepStatus = 'pending' | 'running' | 'complete' | 'failed' | 'skipped' | 'ready';

/** Deliverable metadata for a completed workflow step. */
export interface WorkflowDeliverable {
  type: string;
  label: string;
  url?: string;
  r2Key?: string;
}

/** A single step entry with status and optional result summary. */
export interface WorkflowStepEntry {
  step: WorkflowStep;
  status: StepStatus;
  resultSummary?: string;
  /** Stored input parameters for the tool page to pre-populate. */
  input_params?: Record<string, unknown>;
  /** Deliverables produced by this step. */
  deliverables?: WorkflowDeliverable[];
  /** URL of the tool page for this step (with ?workflow= param). */
  page_url?: string;
}

/** Result summary returned from step executors. */
export interface StepExecutionResult {
  success: boolean;
  workflowId: string;
  step: 'sizing' | 'spatial' | 'floor_plan' | 'sld' | '3d' | 'rfq' | 'risk_assessment' | 'logistics';
  summary?: string;
  result?: Record<string, unknown>;
  error?: string;
  /** URL for the tool page with ?workflow= param (navigation card). */
  navigateTo?: string;
  /** Label for the navigation card button. */
  navigationLabel?: string;
}

/** D1 row interface for project_workflows table. */
export interface ProjectWorkflowRow {
  id: string;
  user_id: string;
  project_type: string | null;
  requirements_json: string | null;
  selected_battery_id: string | null;
  selected_battery_source: string | null;
  workflow_state: string;
  completed_steps: string;
  sizing_result_json: string | null;
  spatial_result_json: string | null;
  quote_request_id: string | null;
  created_at: number;
  updated_at: number;
}

/** Mapped interface for application use. */
export interface ProjectWorkflow {
  id: string;
  userId: string;
  projectType: string | null;
  requirements: Record<string, unknown> | null;
  selectedBatteryId: string | null;
  selectedBatterySource: string | null;
  workflowState: WorkflowState;
  steps: WorkflowStepEntry[];
  sizingResult: Record<string, unknown> | null;
  spatialResult: Record<string, unknown> | null;
  quoteRequestId: string | null;
  createdAt: number;
  updatedAt: number;
}

/** Zod schema for creating a workflow. */
export const createWorkflowSchema = z.object({
  batteryId: z.string().min(1),
  batterySource: z.enum(['catalog', 'user']),
  requirements: z.record(z.string(), z.unknown()),
  projectType: z.string().optional(),
  steps: z.array(z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'risk_assessment', 'logistics', 'rfq'])).optional(),
});

/** Zod schema for updating a workflow step. */
export const updateStepSchema = z.object({
  workflowId: z.string().min(1),
  step: z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'risk_assessment', 'logistics', 'rfq']),
  status: z.enum(['pending', 'running', 'complete', 'failed', 'skipped', 'ready']),
  resultSummary: z.string().optional(),
});

/** Map a D1 row to application interface. */
export function mapWorkflowRow(row: ProjectWorkflowRow): ProjectWorkflow {
  let steps: WorkflowStepEntry[] = [];
  try {
    steps = JSON.parse(row.completed_steps) as WorkflowStepEntry[];
  } catch {
    steps = [];
  }

  return {
    id: row.id,
    userId: row.user_id,
    projectType: row.project_type,
    requirements: row.requirements_json ? JSON.parse(row.requirements_json) : null,
    selectedBatteryId: row.selected_battery_id,
    selectedBatterySource: row.selected_battery_source,
    workflowState: row.workflow_state as WorkflowState,
    steps,
    sizingResult: row.sizing_result_json ? JSON.parse(row.sizing_result_json) : null,
    spatialResult: row.spatial_result_json ? JSON.parse(row.spatial_result_json) : null,
    quoteRequestId: row.quote_request_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
