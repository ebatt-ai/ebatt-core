/** 6 phases of battery system design workflow */
export type WorkflowPhase =
  | "load-profile"
  | "ieee485-calc"
  | "battery-select"
  | "spatial-layout"
  | "ventilation"
  | "documentation";

/** Status of a single phase */
export type PhaseStatus =
  | "pending"
  | "in-progress"
  | "review"
  | "approved"
  | "completed"
  | "failed"
  | "skipped";

/** Overall workflow status */
export type WorkflowStatus =
  | "created"
  | "active"
  | "paused"
  | "completed"
  | "failed";

/** Phase with its current status */
export interface PhaseState {
  phase: WorkflowPhase;
  status: PhaseStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
}

/** Workflow state stored in DO storage */
export interface WorkflowState {
  workflowId: string;
  projectId: string;
  tenantId: string;
  userId: string;
  status: WorkflowStatus;
  currentPhase: WorkflowPhase;
  phases: Record<WorkflowPhase, PhaseState>;
  createdAt: string;
  updatedAt: string;
}

/** All 6 phases in order */
export const PHASE_ORDER: readonly WorkflowPhase[] = [
  "load-profile",
  "ieee485-calc",
  "battery-select",
  "spatial-layout",
  "ventilation",
  "documentation",
] as const;
