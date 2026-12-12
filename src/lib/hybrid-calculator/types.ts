/**
 * TypeScript types for Hybrid Simulation persistence layer (EBATT-101).
 * Mirrors D1 schema from migration 0024.
 * Engine types live in engine/types.ts — this file covers D1 + API layer only.
 */

import type { SimulationSummary, TopologyType, ControlMode } from './engine/types';

// ── Status ────────────────────────────────────────────────────────────────

export type SimulationStatus = 'pending' | 'running' | 'completed' | 'failed';

export const TERMINAL_STATUSES: ReadonlySet<SimulationStatus> = new Set([
  'completed',
  'failed',
]);

// ── D1 Row ────────────────────────────────────────────────────────────────

/** Raw D1 row from hybrid_simulations table. */
export interface HybridSimulationRow {
  id: string;
  user_id: string;
  project_workflow_id: string | null;
  project_context_id: string | null;
  topology: number;
  control_mode: number;
  latitude: number;
  seed: number;
  input_json: string;
  summary_json: string | null;
  r2_key: string | null;
  status: string;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
  // Contact capture columns (migration 0025)
  contact_email: string | null;
  contact_name: string | null;
  contact_company: string | null;
  contact_phone: string | null;
  request_discussion: number;
  request_quote: number;
  lead_captured: number;
}

// ── API Types ─────────────────────────────────────────────────────────────

/** Mapped simulation for API responses (detail view). */
export interface HybridSimulation {
  id: string;
  userId: string;
  projectWorkflowId: string | null;
  projectContextId: string | null;
  topology: TopologyType;
  controlMode: ControlMode;
  latitude: number;
  seed: number;
  status: SimulationStatus;
  summary: SimulationSummary | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
  // Contact capture (EBATT-104)
  contactEmail: string | null;
  contactName: string | null;
  contactCompany: string | null;
  contactPhone: string | null;
  requestDiscussion: boolean;
  requestQuote: boolean;
  leadCaptured: boolean;
}

/** Lightweight simulation for list responses (no input_json). */
export interface SimulationListItem {
  id: string;
  topology: TopologyType;
  controlMode: ControlMode;
  latitude: number;
  status: SimulationStatus;
  summary: SimulationSummary | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

/** Input for creating a new simulation record. */
export interface CreateSimulationParams {
  userId: string;
  projectWorkflowId?: string;
  projectContextId?: string;
  topology: TopologyType;
  controlMode: ControlMode;
  latitude: number;
  seed: number;
  inputJson: string;
}
