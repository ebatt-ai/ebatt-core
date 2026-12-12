/**
 * D1 query functions for workflow projects (EBATT-023).
 * Raw SQL with parameter binding — no ORM.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type {
  ProjectRow,
  WorkflowRow,
  PhaseHistoryRow,
  ApprovalRow,
  DesignResultRow,
  WorkflowPhase,
  ApprovalStatus,
} from "./types";

// --- ID generation ---

/** Generate a prefixed unique ID (e.g., 'proj_abc123'). */
export function generateId(prefix: string): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < 12; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${prefix}_${id}`;
}

// --- Projects ---

export async function createProject(
  db: D1Database,
  params: {
    tenantId: string;
    userId: string;
    name: string;
    description?: string;
    applicationType?: string;
    systemVoltage?: number;
  },
): Promise<ProjectRow> {
  const id = generateId("proj");
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO projects (id, tenant_id, user_id, name, description, application_type, system_voltage, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)`,
    )
    .bind(
      id,
      params.tenantId,
      params.userId,
      params.name,
      params.description ?? null,
      params.applicationType ?? null,
      params.systemVoltage ?? null,
      now,
      now,
    )
    .run();

  const row = await db
    .prepare("SELECT * FROM projects WHERE id = ?")
    .bind(id)
    .first<ProjectRow>();
  if (!row) throw new Error(`Failed to retrieve created project ${id}`);
  return row;
}

/**
 * Tenant-only project read. Internal callers only (WorkflowOrchestrator.
 * executePhase, acting on an already-authorized workflow); caller-facing
 * routes use getProjectForUser.
 */
export async function getProject(
  db: D1Database,
  projectId: string,
  tenantId: string,
): Promise<ProjectRow | null> {
  return db
    .prepare("SELECT * FROM projects WHERE id = ? AND tenant_id = ?")
    .bind(projectId, tenantId)
    .first<ProjectRow>();
}

/**
 * Owner-scoped project read for caller-facing routes (#981). Gates on
 * projects.user_id — the project's OWNER — never workflows.user_id (the actor
 * who started a workflow), per the EBATT-508 (P11) ruling. Returns null alike
 * for cross-tenant, unowned and absent ids so callers emit one uniform 404.
 */
export async function getProjectForUser(
  db: D1Database,
  projectId: string,
  tenantId: string,
  userId: string,
): Promise<ProjectRow | null> {
  return db
    .prepare("SELECT * FROM projects WHERE id = ? AND tenant_id = ? AND user_id = ?")
    .bind(projectId, tenantId, userId)
    .first<ProjectRow>();
}

export async function listProjects(
  db: D1Database,
  tenantId: string,
  userId: string,
  params: { status?: string; page: number; pageSize: number },
): Promise<{ projects: ProjectRow[]; total: number }> {
  const conditions = ["tenant_id = ?", "user_id = ?"];
  const binds: (string | number)[] = [tenantId, userId];

  if (params.status) {
    conditions.push("status = ?");
    binds.push(params.status);
  }

  const where = conditions.join(" AND ");
  const offset = (params.page - 1) * params.pageSize;

  const countResult = await db
    .prepare(`SELECT COUNT(*) as count FROM projects WHERE ${where}`)
    .bind(...binds)
    .first<{ count: number }>();

  const result = await db
    .prepare(
      `SELECT * FROM projects WHERE ${where} ORDER BY updated_at DESC LIMIT ? OFFSET ?`,
    )
    .bind(...binds, params.pageSize, offset)
    .all<ProjectRow>();

  return {
    projects: result.results ?? [],
    total: countResult?.count ?? 0,
  };
}

export async function updateProjectStatus(
  db: D1Database,
  projectId: string,
  tenantId: string,
  status: string,
): Promise<void> {
  await db
    .prepare(
      "UPDATE projects SET status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
    )
    .bind(status, new Date().toISOString(), projectId, tenantId)
    .run();
}

// --- Workflows ---

export async function createWorkflow(
  db: D1Database,
  params: { projectId: string; tenantId: string; userId: string },
): Promise<WorkflowRow> {
  const id = generateId("wf");
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO workflows (id, project_id, tenant_id, user_id, status, current_phase, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'created', 'load-profile', ?, ?)`,
    )
    .bind(id, params.projectId, params.tenantId, params.userId, now, now)
    .run();

  const row = await db
    .prepare("SELECT * FROM workflows WHERE id = ?")
    .bind(id)
    .first<WorkflowRow>();
  if (!row) throw new Error(`Failed to retrieve created workflow ${id}`);
  return row;
}

export async function getWorkflow(
  db: D1Database,
  workflowId: string,
  tenantId: string,
): Promise<WorkflowRow | null> {
  return db
    .prepare("SELECT * FROM workflows WHERE id = ? AND tenant_id = ?")
    .bind(workflowId, tenantId)
    .first<WorkflowRow>();
}

export async function getWorkflowByProject(
  db: D1Database,
  projectId: string,
  tenantId: string,
): Promise<WorkflowRow | null> {
  return db
    .prepare(
      "SELECT * FROM workflows WHERE project_id = ? AND tenant_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .bind(projectId, tenantId)
    .first<WorkflowRow>();
}

export async function updateWorkflowPhase(
  db: D1Database,
  workflowId: string,
  tenantId: string,
  phase: WorkflowPhase,
  status: string,
): Promise<void> {
  await db
    .prepare(
      "UPDATE workflows SET current_phase = ?, status = ?, updated_at = ? WHERE id = ? AND tenant_id = ?",
    )
    .bind(phase, status, new Date().toISOString(), workflowId, tenantId)
    .run();
}

// --- Phase History ---

export async function recordPhaseHistory(
  db: D1Database,
  params: {
    workflowId: string;
    tenantId: string;
    phase: WorkflowPhase;
    fromStatus: string;
    toStatus: string;
    actor: string;
    reason?: string;
  },
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO phase_history (workflow_id, tenant_id, phase, from_status, to_status, actor, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      params.workflowId,
      params.tenantId,
      params.phase,
      params.fromStatus,
      params.toStatus,
      params.actor,
      params.reason ?? null,
    )
    .run();
}

export async function getPhaseHistory(
  db: D1Database,
  workflowId: string,
  tenantId: string,
): Promise<PhaseHistoryRow[]> {
  const result = await db
    .prepare(
      "SELECT * FROM phase_history WHERE workflow_id = ? AND tenant_id = ? ORDER BY created_at ASC",
    )
    .bind(workflowId, tenantId)
    .all<PhaseHistoryRow>();
  return result.results ?? [];
}

// --- Approvals ---

export async function createApproval(
  db: D1Database,
  params: {
    workflowId: string;
    tenantId: string;
    phase: WorkflowPhase;
    requestedBy: string;
    expiresAt?: string;
    comments?: string;
  },
): Promise<ApprovalRow> {
  const id = generateId("appr");
  const now = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO approvals (id, workflow_id, tenant_id, phase, requested_by, status, comments, requested_at, expires_at)
     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    )
    .bind(
      id,
      params.workflowId,
      params.tenantId,
      params.phase,
      params.requestedBy,
      params.comments ?? null,
      now,
      params.expiresAt ?? null,
    )
    .run();

  const row = await db
    .prepare("SELECT * FROM approvals WHERE id = ?")
    .bind(id)
    .first<ApprovalRow>();
  if (!row) throw new Error(`Failed to retrieve created approval ${id}`);
  return row;
}

export async function updateApproval(
  db: D1Database,
  approvalId: string,
  tenantId: string,
  params: { status: ApprovalStatus; reviewedBy: string; comments?: string },
): Promise<void> {
  await db
    .prepare(
      `UPDATE approvals SET status = ?, reviewed_by = ?, comments = ?, reviewed_at = ?
     WHERE id = ? AND tenant_id = ?`,
    )
    .bind(
      params.status,
      params.reviewedBy,
      params.comments ?? null,
      new Date().toISOString(),
      approvalId,
      tenantId,
    )
    .run();
}

export async function getPendingApprovals(
  db: D1Database,
  workflowId: string,
  tenantId: string,
): Promise<ApprovalRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM approvals WHERE workflow_id = ? AND tenant_id = ? AND status = 'pending'
     ORDER BY requested_at ASC`,
    )
    .bind(workflowId, tenantId)
    .all<ApprovalRow>();
  return result.results ?? [];
}

// --- Design Results ---

export async function recordDesignResult(
  db: D1Database,
  params: {
    workflowId: string;
    tenantId: string;
    phase: WorkflowPhase;
    resultJson: unknown;
  },
): Promise<DesignResultRow> {
  const current = await db
    .prepare(
      `SELECT MAX(version) as max_version FROM design_results
     WHERE workflow_id = ? AND phase = ?`,
    )
    .bind(params.workflowId, params.phase)
    .first<{ max_version: number | null }>();

  const version = (current?.max_version ?? 0) + 1;

  await db
    .prepare(
      `INSERT INTO design_results (workflow_id, tenant_id, phase, result_json, version)
     VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(
      params.workflowId,
      params.tenantId,
      params.phase,
      JSON.stringify(params.resultJson),
      version,
    )
    .run();

  const row = await db
    .prepare(
      "SELECT * FROM design_results WHERE workflow_id = ? AND phase = ? AND version = ?",
    )
    .bind(params.workflowId, params.phase, version)
    .first<DesignResultRow>();
  if (!row) throw new Error("Failed to retrieve design result");
  return row;
}

export async function getLatestDesignResult(
  db: D1Database,
  workflowId: string,
  phase: WorkflowPhase,
): Promise<DesignResultRow | null> {
  return db
    .prepare(
      `SELECT * FROM design_results WHERE workflow_id = ? AND phase = ?
     ORDER BY version DESC LIMIT 1`,
    )
    .bind(workflowId, phase)
    .first<DesignResultRow>();
}

export async function getAllDesignResults(
  db: D1Database,
  workflowId: string,
): Promise<DesignResultRow[]> {
  const result = await db
    .prepare(
      `SELECT * FROM design_results WHERE workflow_id = ?
     ORDER BY phase, version DESC`,
    )
    .bind(workflowId)
    .all<DesignResultRow>();
  return result.results ?? [];
}
