/**
 * Workflow types for EBATT-023 MCP Battery System Design.
 * Used by queries.ts, state-machine.ts (Sprint 3), and API routes (Sprint 4).
 */

/** 6 phases of battery system design workflow */
export type WorkflowPhase =
  | "load-profile"
  | "ieee485-calc"
  | "battery-select"
  | "spatial-layout"
  | "ventilation"
  | "documentation";

/** All 6 phases in sequence order */
export const PHASE_ORDER: readonly WorkflowPhase[] = [
  "load-profile",
  "ieee485-calc",
  "battery-select",
  "spatial-layout",
  "ventilation",
  "documentation",
] as const;

/** Status of a single workflow phase */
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

/** Project status */
export type ProjectStatus = "draft" | "active" | "completed" | "archived";

/** Approval status */
export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";

// --- D1 Row Types ---

/** Project row from D1 */
export interface ProjectRow {
  id: string;
  tenant_id: string;
  user_id: string;
  name: string;
  description: string | null;
  application_type: string | null;
  system_voltage: number | null;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

/** Workflow row from D1 */
export interface WorkflowRow {
  id: string;
  project_id: string;
  tenant_id: string;
  user_id: string;
  status: WorkflowStatus;
  current_phase: WorkflowPhase;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

/** Phase history row from D1 */
export interface PhaseHistoryRow {
  id: number;
  workflow_id: string;
  tenant_id: string;
  phase: WorkflowPhase;
  from_status: string;
  to_status: string;
  actor: string;
  reason: string | null;
  created_at: string;
}

/** Approval row from D1 */
export interface ApprovalRow {
  id: string;
  workflow_id: string;
  tenant_id: string;
  phase: WorkflowPhase;
  requested_by: string;
  reviewed_by: string | null;
  status: ApprovalStatus;
  comments: string | null;
  requested_at: string;
  reviewed_at: string | null;
  expires_at: string | null;
}

/** Design result row from D1 */
export interface DesignResultRow {
  id: number;
  workflow_id: string;
  tenant_id: string;
  phase: WorkflowPhase;
  /** JSON string — call JSON.parse() to get phase output */
  result_json: string;
  version: number;
  created_at: string;
}

// --- Load Profile Types (Phase 1 input) ---

/** Single load in the load profile */
export interface LoadProfileEntry {
  name: string;
  powerWatts: number;
  durationMinutes: number;
  /** Priority: 1 = essential, 2 = important, 3 = deferrable */
  priority: 1 | 2 | 3;
}

/** Load profile for the entire DC system */
export interface LoadProfile {
  loads: LoadProfileEntry[];
  ambientTemperatureC: number;
  /** Minimum design autonomy in minutes */
  designAutonomyMinutes: number;
  /** Aging factor (1.0 = no aging, 1.25 = 25% derating) */
  agingFactor: number;
  /** Design margin percentage (0.10 = 10%) */
  designMargin: number;
}

/** Phases that require human approval before advancing */
export const APPROVAL_REQUIRED_PHASES: readonly WorkflowPhase[] = [
  "ieee485-calc",
  "battery-select",
  "spatial-layout",
] as const;

/** Default approval timeout in milliseconds (1 hour) */
export const APPROVAL_TIMEOUT_MS = 60 * 60 * 1000;
