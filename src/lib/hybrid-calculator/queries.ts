/**
 * D1 CRUD for hybrid_simulations table (EBATT-101).
 * Raw SQL with parameter binding — no ORM.
 * Follows EBATT-061 Sprint 1 pattern for query helpers.
 */

import type { D1Database } from '@/lib/cloudflare-types';
import type {
  HybridSimulationRow,
  HybridSimulation,
  SimulationListItem,
  CreateSimulationParams,
  SimulationStatus,
} from './types';
import type { HybridContactInput } from './contact-schemas';
import type { SimulationSummary, TopologyType, ControlMode } from './engine/types';
import { orgScope, type ProjectScopeInput } from '@/lib/data/project-scope';

// ── Row mapping ───────────────────────────────────────────────────────────

function parseSummary(json: string | null): SimulationSummary | null {
  if (!json) return null;
  try {
    return JSON.parse(json) as SimulationSummary;
  } catch {
    return null;
  }
}

function mapRow(row: HybridSimulationRow): HybridSimulation {
  return {
    id: row.id,
    userId: row.user_id,
    projectWorkflowId: row.project_workflow_id,
    projectContextId: row.project_context_id,
    topology: row.topology as TopologyType,
    controlMode: row.control_mode as ControlMode,
    latitude: row.latitude,
    seed: row.seed,
    status: row.status as SimulationStatus,
    summary: parseSummary(row.summary_json),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    contactEmail: row.contact_email ?? null,
    contactName: row.contact_name ?? null,
    contactCompany: row.contact_company ?? null,
    contactPhone: row.contact_phone ?? null,
    requestDiscussion: (row.request_discussion ?? 0) === 1,
    requestQuote: (row.request_quote ?? 0) === 1,
    leadCaptured: (row.lead_captured ?? 0) === 1,
  };
}

function mapListItem(row: HybridSimulationRow): SimulationListItem {
  return {
    id: row.id,
    topology: row.topology as TopologyType,
    controlMode: row.control_mode as ControlMode,
    latitude: row.latitude,
    status: row.status as SimulationStatus,
    summary: parseSummary(row.summary_json),
    errorMessage: row.error_message,
    createdAt: row.created_at,
    completedAt: row.completed_at,
  };
}

// ── Create ────────────────────────────────────────────────────────────────

/**
 * Insert a new simulation record with 'pending' status.
 * Returns the generated UUID.
 * `orgId`: the acting org (`orgIdForInsert`); null → the 0093 trigger assigns the project's
 * org, else the creator's personal org (never for `'anonymous'`).
 */
export async function createSimulation(
  db: D1Database,
  params: CreateSimulationParams,
  orgId: string | null = null
): Promise<string> {
  const id = crypto.randomUUID();

  await db
    .prepare(
      `INSERT INTO hybrid_simulations
       (id, user_id, project_workflow_id, project_context_id, topology, control_mode, latitude, seed, input_json, status, org_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
    )
    .bind(
      id,
      params.userId,
      params.projectWorkflowId ?? null,
      params.projectContextId ?? null,
      params.topology,
      params.controlMode,
      params.latitude,
      params.seed,
      params.inputJson,
      orgId
    )
    .run();

  return id;
}

// ── Read ──────────────────────────────────────────────────────────────────

/** Get a single simulation by ID. */
export async function getSimulation(
  db: D1Database,
  id: string
): Promise<HybridSimulation | null> {
  const row = await db
    .prepare('SELECT * FROM hybrid_simulations WHERE id = ?')
    .bind(id)
    .first<HybridSimulationRow>();

  return row ? mapRow(row) : null;
}

/**
 * Get a simulation row only when `who` can see it (EBATT-640, BF-3; EBATT-681 org rule).
 * Visible to `who` per the org rule (EBATT-681); a string is the creator rule (signed-out
 * `'anonymous'`). Returns null for both "no such id" and "not yours", so callers answer one
 * uniform 404.
 */
export async function getOwnedSimulationRow(
  db: D1Database,
  id: string,
  who: ProjectScopeInput,
): Promise<HybridSimulationRow | null> {
  const scope = orgScope('hybrid_simulations', who);
  const row = await db
    .prepare(`SELECT * FROM hybrid_simulations WHERE id = ? AND ${scope.orgSql}`)
    .bind(id, ...scope.orgParams)
    .first<HybridSimulationRow>();
  return row ?? null;
}

/** List simulations for `who`, optionally filtered by project. */
export async function listSimulations(
  db: D1Database,
  who: ProjectScopeInput,
  projectWorkflowId?: string,
  projectContextId?: string,
): Promise<SimulationListItem[]> {
  const scope = orgScope('hybrid_simulations', who);
  let query = `SELECT id, topology, control_mode, latitude, seed, status,
               summary_json, error_message, created_at, completed_at, r2_key, user_id,
               project_workflow_id, project_context_id, input_json
               FROM hybrid_simulations WHERE ${scope.orgSql}`;
  const binds: (string | number)[] = [...scope.orgParams];

  if (projectWorkflowId) {
    query += ' AND project_workflow_id = ?';
    binds.push(projectWorkflowId);
  }

  if (projectContextId) {
    query += ' AND project_context_id = ?';
    binds.push(projectContextId);
  }

  query += ' ORDER BY created_at DESC LIMIT 50';

  const result = await db
    .prepare(query)
    .bind(...binds)
    .all<HybridSimulationRow>();

  return (result.results ?? []).map(mapListItem);
}

/**
 * Find simulations attached to a project_contexts row, scoped to `who`.
 * Cross-tenant safety: a row outside the scope returns an empty result.
 */
export async function findByProjectContextId(
  db: D1Database,
  projectContextId: string,
  who: ProjectScopeInput,
): Promise<HybridSimulation[]> {
  const scope = orgScope('hybrid_simulations', who);
  const result = await db
    .prepare(
      `SELECT * FROM hybrid_simulations
       WHERE project_context_id = ? AND ${scope.orgSql}
       ORDER BY created_at DESC LIMIT 50`
    )
    .bind(projectContextId, ...scope.orgParams)
    .all<HybridSimulationRow>();

  return (result.results ?? []).map(mapRow);
}

// ── Update ────────────────────────────────────────────────────────────────

/**
 * Mark a simulation as 'running'.
 * No-op if already in a terminal status.
 */
export async function markSimulationRunning(
  db: D1Database,
  id: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE hybrid_simulations
       SET status = 'running'
       WHERE id = ? AND status NOT IN ('completed', 'failed')`
    )
    .bind(id)
    .run();
}

/**
 * Store simulation results. Sets status='completed', summary_json, r2_key, completed_at.
 * Guarded: no-op if already in a terminal status.
 */
export async function updateSimulationResult(
  db: D1Database,
  id: string,
  summary: SimulationSummary,
  r2Key: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE hybrid_simulations
       SET status = 'completed',
           summary_json = ?,
           r2_key = ?,
           completed_at = datetime('now')
       WHERE id = ? AND status NOT IN ('completed', 'failed')`
    )
    .bind(JSON.stringify(summary), r2Key, id)
    .run();
}

/**
 * Mark a simulation as failed with an error message.
 * Guarded: no-op if already in a terminal status.
 */
export async function failSimulation(
  db: D1Database,
  id: string,
  errorMessage: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE hybrid_simulations
       SET status = 'failed',
           error_message = ?,
           completed_at = datetime('now')
       WHERE id = ? AND status NOT IN ('completed', 'failed')`
    )
    .bind(errorMessage, id)
    .run();
}

// ── Contact capture ──────────────────────────────────────────────────────

/**
 * Store contact info on a simulation and mark lead as captured.
 * Returns true if a row was updated, false if not found.
 */
export async function updateSimulationContact(
  db: D1Database,
  simulationId: string,
  contact: HybridContactInput,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE hybrid_simulations
       SET contact_email = ?,
           contact_name = ?,
           contact_company = ?,
           contact_phone = ?,
           request_discussion = ?,
           request_quote = ?,
           lead_captured = 1
       WHERE id = ?`
    )
    .bind(
      contact.email,
      contact.fullName,
      contact.company ?? null,
      contact.phone ?? null,
      contact.requestDiscussion ? 1 : 0,
      contact.requestQuote ? 1 : 0,
      simulationId,
    )
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

// ── Delete ────────────────────────────────────────────────────────────────

/**
 * Delete a simulation by ID when `who` may write it.
 * Read gate then DELETE, both on the write clause: a viewer deletes nothing.
 * Returns true if a row was deleted, false if not found or not writable.
 */
export async function deleteSimulation(
  db: D1Database,
  id: string,
  who: ProjectScopeInput
): Promise<{ deleted: boolean; r2Key: string | null }> {
  // First fetch the r2_key so caller can clean up R2
  const write = orgScope('hybrid_simulations', who, 'write');
  const row = await db
    .prepare(`SELECT r2_key FROM hybrid_simulations WHERE id = ? AND ${write.orgSql}`)
    .bind(id, ...write.orgParams)
    .first<{ r2_key: string | null }>();

  if (!row) {
    return { deleted: false, r2Key: null };
  }

  // A9: count with RETURNING; meta.changes is inflated by triggers on workerd.
  const removed = await db
    .prepare(`DELETE FROM hybrid_simulations WHERE id = ? AND ${write.orgSql} RETURNING id`)
    .bind(id, ...write.orgParams)
    .first<{ id: string }>();

  return {
    deleted: removed !== null,
    r2Key: row.r2_key,
  };
}
