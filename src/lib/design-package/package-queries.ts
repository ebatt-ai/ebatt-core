/**
 * D1 CRUD for design_packages and design_package_items tables (EBATT-061).
 * Raw SQL with parameter binding — no ORM.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type {
  DesignPackageRow,
  DesignPackageItemRow,
  DesignPackage,
  DesignPackageType,
  DesignPackageStatus,
  CreateDesignPackageInput,
  ProjectKnowledgeRow,
} from './types';

// --- Row mapping ---

function mapPackageRow(row: DesignPackageRow): DesignPackage {
  return {
    id: row.id,
    projectId: row.project_id,
    workflowId: row.workflow_id,
    purchaseId: row.purchase_id,
    packageType: row.package_type as DesignPackageType,
    status: row.status as DesignPackageStatus,
    docCountExpected: row.doc_count_expected,
    docCountGenerated: row.doc_count_generated,
    createdBy: row.created_by,
    createdAt: row.created_at,
    completedAt: row.completed_at,
    errorMessage: row.error_message,
  };
}

// --- Create ---

/**
 * Create a new design package with PENDING status.
 * Returns the mapped package.
 *
 * NOTE (EBATT-332 Sprint 3): `input.projectId` SHOULD be a `project_contexts.id`
 * (canonical). The legacy `GET /api/v1/design-package/data` path instead files it
 * under a `project_workflows.id` (`createDesignPackage({ projectId: workflow.id })`).
 * That legacy mis-key is tolerated by the namespace-resilient `getPackageOwnerUserId`
 * below; new code should file design packages under a `project_contexts.id`. Behavior
 * unchanged here — this is documentation only (full retirement deferred to P19).
 */
export async function createDesignPackage(
  db: D1Database,
  input: CreateDesignPackageInput
): Promise<DesignPackage> {
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  await db
    .prepare(
      `INSERT INTO design_packages
         (id, project_id, workflow_id, purchase_id, package_type, status,
          doc_count_expected, doc_count_generated, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'PENDING', ?, 0, ?, ?, ?)`
    )
    .bind(
      id,
      input.projectId,
      input.workflowId ?? null,
      input.purchaseId ?? null,
      input.packageType,
      input.docCountExpected,
      input.createdBy,
      now,
      now
    )
    .run();

  return {
    id,
    projectId: input.projectId,
    workflowId: input.workflowId ?? null,
    purchaseId: input.purchaseId ?? null,
    packageType: input.packageType,
    status: 'PENDING',
    docCountExpected: input.docCountExpected,
    docCountGenerated: 0,
    createdBy: input.createdBy,
    createdAt: now,
    completedAt: null,
    errorMessage: null,
  };
}

// --- Read ---

/** Get a design package by ID. */
export async function getPackageById(
  db: D1Database,
  packageId: string
): Promise<DesignPackage | null> {
  const row = await db
    .prepare('SELECT * FROM design_packages WHERE id = ?')
    .bind(packageId)
    .first<DesignPackageRow>();

  return row ? mapPackageRow(row) : null;
}

/** Get a design package by workflow ID (for idempotency on payment). */
export async function getPackageByWorkflow(
  db: D1Database,
  workflowId: string
): Promise<DesignPackage | null> {
  const row = await db
    .prepare(
      'SELECT * FROM design_packages WHERE workflow_id = ? ORDER BY created_at DESC LIMIT 1'
    )
    .bind(workflowId)
    .first<DesignPackageRow>();

  return row ? mapPackageRow(row) : null;
}

/** Get all design packages for a project, ordered newest first. */
export async function getPackagesByProject(
  db: D1Database,
  projectId: string
): Promise<DesignPackage[]> {
  const result = await db
    .prepare(
      'SELECT * FROM design_packages WHERE project_id = ? ORDER BY created_at DESC'
    )
    .bind(projectId)
    .all<DesignPackageRow>();

  return (result.results || []).map(mapPackageRow);
}

/**
 * Return the owning user_id for a design package, resilient across BOTH project
 * namespaces (EBATT-332 Sprint 3).
 *
 * `design_packages.project_id` may legitimately hold EITHER a `project_contexts.id`
 * (canonical, Workspace-created projects) OR a `project_workflows.id` (legacy path:
 * `GET /api/v1/design-package/data` files the row under `workflow.id` — see
 * `createDesignPackage` above and `data/route.ts`). The old single
 * `JOIN project_contexts` matched no row for every legacy-keyed package, so this
 * function returned null and `/design-packages/[packageId]` called `notFound()` on
 * the TRUE owner. The dual `LEFT JOIN` + `COALESCE(pc.user_id, pw.user_id)` now
 * resolves the owner from whichever namespace holds the row (canonical preferred).
 * Additive — no data migration; historically mis-keyed rows are left in place (full
 * retirement deferred to P19).
 *
 * Returns null if the package does not exist or matches neither namespace. Fail-closed:
 * a null owner never equals a session user id, so the page still gates correctly.
 * Used by server-rendered pages (e.g. /design-packages/[packageId]) for ownership gating.
 */
export async function getPackageOwnerUserId(
  db: D1Database,
  packageId: string
): Promise<string | null> {
  const row = await db
    .prepare(
      `SELECT COALESCE(pc.user_id, pw.user_id) AS user_id
         FROM design_packages dp
         LEFT JOIN project_contexts  pc ON pc.id = dp.project_id
         LEFT JOIN project_workflows pw ON pw.id = dp.project_id
        WHERE dp.id = ?`
    )
    .bind(packageId)
    .first<{ user_id: string | null }>();

  return row?.user_id ?? null;
}

/** Get all items for a package. */
export async function getPackageItems(
  db: D1Database,
  packageId: string
): Promise<DesignPackageItemRow[]> {
  const result = await db
    .prepare(
      'SELECT * FROM design_package_items WHERE package_id = ? ORDER BY created_at ASC'
    )
    .bind(packageId)
    .all<DesignPackageItemRow>();

  return result.results || [];
}

// --- Update status ---

/**
 * Update package status. Guarded: no-op on terminal statuses (COMPLETE, FAILED).
 * Returns true if the update was applied, false if guarded.
 */
export async function updatePackageStatus(
  db: D1Database,
  packageId: string,
  status: DesignPackageStatus,
  errorMessage?: string
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const completedAt = status === 'COMPLETE' ? now : null;

  // On COMPLETE, clear any stale error_message from prior FAILED attempts.
  // On other transitions, preserve existing error_message if none provided.
  const errorValue = status === 'COMPLETE' ? null : (errorMessage ?? null);
  const useCoalesce = status !== 'COMPLETE' && errorMessage === undefined;

  const sql = useCoalesce
    ? `UPDATE design_packages
       SET status = ?, updated_at = ?, completed_at = COALESCE(?, completed_at),
           error_message = COALESCE(?, error_message)
       WHERE id = ? AND status NOT IN ('COMPLETE', 'FAILED')`
    : `UPDATE design_packages
       SET status = ?, updated_at = ?, completed_at = COALESCE(?, completed_at),
           error_message = ?
       WHERE id = ? AND status NOT IN ('COMPLETE', 'FAILED')`;

  const result = await db
    .prepare(sql)
    .bind(status, now, completedAt, errorValue, packageId)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

/**
 * Mark package as COMPLETE. Terminal status guard prevents re-completing.
 */
export async function markPackageComplete(
  db: D1Database,
  packageId: string
): Promise<boolean> {
  return updatePackageStatus(db, packageId, 'COMPLETE');
}

/**
 * Mark package as FAILED with error message. Terminal status guard prevents re-failing.
 */
export async function markPackageFailed(
  db: D1Database,
  packageId: string,
  errorMessage: string
): Promise<boolean> {
  return updatePackageStatus(db, packageId, 'FAILED', errorMessage);
}

/**
 * Increment the doc_count_generated counter on a package.
 * Guarded: no-op on terminal statuses.
 */
export async function incrementDocCount(
  db: D1Database,
  packageId: string
): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);
  const result = await db
    .prepare(
      `UPDATE design_packages
       SET doc_count_generated = doc_count_generated + 1, updated_at = ?
       WHERE id = ? AND status NOT IN ('COMPLETE', 'FAILED')`
    )
    .bind(now, packageId)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

// --- Project Knowledge CRUD ---

/** Options for filtering project knowledge entries. */
export interface ListKnowledgeOptions {
  scope?: string;
  keyPrefix?: string;
}

/**
 * Save one or more project knowledge entries via UPSERT.
 * ON CONFLICT (project_id, key, scope) overwrites value fields.
 */
export async function saveProjectKnowledge(
  db: D1Database,
  projectId: string,
  entries: Array<{
    key: string;
    scope: string;
    valueText: string;
    valueNum?: number | null;
    unit?: string | null;
    source: string;
    sourceDocId?: string | null;
    revNumber: number;
  }>
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  const batch = entries.map((e) => {
    const id = crypto.randomUUID();
    return db
      .prepare(
        `INSERT INTO project_knowledge
           (id, project_id, key, scope, value_text, value_num, unit, source, source_doc_id, rev_number, captured_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (project_id, key, scope) DO UPDATE SET
           value_text = excluded.value_text, value_num = excluded.value_num,
           unit = excluded.unit, source = excluded.source,
           source_doc_id = excluded.source_doc_id, rev_number = excluded.rev_number,
           captured_at = excluded.captured_at`
      )
      .bind(
        id,
        projectId,
        e.key,
        e.scope,
        e.valueText,
        e.valueNum ?? null,
        e.unit ?? null,
        e.source,
        e.sourceDocId ?? null,
        e.revNumber,
        now
      );
  });

  if (batch.length > 0) {
    await db.batch(batch);
  }
}

/**
 * Get a single project knowledge entry by exact key and optional scope.
 *
 * @deprecated Use `getProjectKnowledgeForUser` below (EBATT-503): this function
 * applies NO ownership predicate, so any caller that can name a project id reads
 * that project's facts. After EBATT-503 Sprint 3 it has zero production callers —
 * its only non-test reference was `getProjectFact`
 * (`src/lib/ai/tools/project-context-tools.ts:98`). It is kept, not deleted,
 * because three cases in `src/__tests__/ai/project-context.test.ts` exercise it
 * and deleting tests to get green is a programme anti-goal; retirement belongs to
 * the P13 allowlist sweep.
 */
export async function getProjectKnowledge(
  db: D1Database,
  projectId: string,
  key: string,
  scope?: string
): Promise<ProjectKnowledgeRow | null> {
  const effectiveScope = scope ?? 'global';
  return db
    .prepare(
      'SELECT * FROM project_knowledge WHERE project_id = ? AND key = ? AND scope = ?'
    )
    .bind(projectId, key, effectiveScope)
    .first<ProjectKnowledgeRow>();
}

/**
 * List project knowledge entries for a project (unscoped by ownership).
 * Optional scope filter and keyPrefix for namespace filtering (e.g. 'sizing.' prefix).
 *
 * @deprecated Use `listProjectKnowledgeForUser` below. This applies NO ownership
 * predicate. After EBATT-512 Sprint 3 it has zero production callers — its last,
 * `assembleProjectContext` (`src/lib/ai/project-context.ts`), now reads through
 * `listProjectKnowledgeForUser` behind a project_workflows ownership gate. Kept,
 * not deleted, because `src/__tests__/ai/project-context.test.ts` exercises it and
 * deleting tests is a programme anti-goal; retirement belongs to the P13 sweep,
 * as for `getProjectKnowledge` above.
 */
export async function listProjectKnowledge(
  db: D1Database,
  projectId: string,
  options?: ListKnowledgeOptions
): Promise<ProjectKnowledgeRow[]> {
  let sql = 'SELECT * FROM project_knowledge WHERE project_id = ?';
  const params: unknown[] = [projectId];

  if (options?.scope) {
    sql += ' AND scope = ?';
    params.push(options.scope);
  }

  if (options?.keyPrefix) {
    sql += ' AND key LIKE ?';
    params.push(options.keyPrefix + '%');
  }

  sql += ' ORDER BY captured_at DESC';

  const stmt = db.prepare(sql);
  const result = await stmt.bind(...params).all<ProjectKnowledgeRow>();
  return result.results || [];
}

// --- Project Knowledge: ownership-scoped reads (EBATT-503) ---

/**
 * Dual-namespace ownership join for `project_knowledge` (EBATT-503).
 *
 * `project_knowledge.project_id` is an unconstrained project reference
 * (migrations/0023…:37, no FK) and holds ids from EITHER namespace. Today every
 * row is project_workflows-keyed, because the only writing route gates on a
 * project_workflows-only check before the write
 * (design-package/[packageId]/file/route.ts:105 -> :157); when that gate is fixed
 * the table starts receiving project_contexts ids. Both arms are therefore live.
 *
 * NOT a fallback. The arms are resolved by COALESCE into ONE owner before any
 * comparison with the caller, and migration 0055:21 records 0 id overlap, so at
 * most one arm can match. A denial is never retried in the other table.
 * Precedent: getPackageOwnerUserId above (:155), same shape, same reason.
 *
 * The workflow arm yields `pwu.id` (= users.id = pw.user_id) rather than
 * pw.user_id, so a tenant mismatch on the users join NULLs the arm instead of
 * leaking past it. project_workflows has no tenant_id column (0014 DDL), which is
 * why the tenant is reached through users.tenant_id (0004…:33) — the same
 * technique as verifyProjectWorkflowOwnership (doc-register/ownership.ts:64-66).
 */
export const PROJECT_KNOWLEDGE_OWNER_JOIN =
  ' LEFT JOIN project_contexts  pc  ON pc.id  = pk.project_id AND pc.tenant_id = ?' +
  ' LEFT JOIN project_workflows pw  ON pw.id  = pk.project_id' +
  ' LEFT JOIN users             pwu ON pwu.id = pw.user_id    AND pwu.tenant_id = ?';

/** Fail-closed: COALESCE yields NULL when neither arm resolves, and NULL never
 *  equals a session user id. Appended LAST and unconditionally — see :listProjectKnowledgeForUser. */
export const PROJECT_KNOWLEDGE_OWNER_PREDICATE =
  ' AND COALESCE(pc.user_id, pwu.id) = ?';

/**
 * Get a single project knowledge entry, scoped to the calling user and tenant.
 *
 * Ownership-scoped replacement for `getProjectKnowledge` above. A non-owner and a
 * non-existent key both yield `null` from the same statement, so a denial is
 * indistinguishable from a miss without any coordinating message constant.
 *
 * Parameter order mirrors the EBATT-499 primitives so call sites read alike. The
 * BIND order deliberately differs from it — the JOIN placeholders precede the
 * WHERE placeholders, hence `(tenantId, tenantId, projectId, …)`. Do not "tidy"
 * the binds to match the signature: transposing the tenant binds past `projectId`
 * authorises across projects and still type-checks.
 *
 * `SELECT pk.*` (not `SELECT *`) keeps the returned shape exactly
 * `ProjectKnowledgeRow`; no joined column leaks into it.
 */
export async function getProjectKnowledgeForUser(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string,
  key: string,
  scope?: string,
): Promise<ProjectKnowledgeRow | null> {
  const effectiveScope = scope ?? 'global';
  return db
    .prepare(
      'SELECT pk.* FROM project_knowledge pk' +
        PROJECT_KNOWLEDGE_OWNER_JOIN +
        ' WHERE pk.project_id = ? AND pk.key = ? AND pk.scope = ?' +
        PROJECT_KNOWLEDGE_OWNER_PREDICATE,
    )
    .bind(tenantId, tenantId, projectId, key, effectiveScope, userId)
    .first<ProjectKnowledgeRow>();
}

/**
 * List project knowledge entries for a project, scoped to the calling user and
 * tenant. Ownership-scoped replacement for `listProjectKnowledge` above; an
 * unowned project returns `[]`, identical to an owned project with no facts.
 */
export async function listProjectKnowledgeForUser(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string,
  options?: ListKnowledgeOptions,
): Promise<ProjectKnowledgeRow[]> {
  let sql =
    'SELECT pk.* FROM project_knowledge pk' +
    PROJECT_KNOWLEDGE_OWNER_JOIN +
    ' WHERE pk.project_id = ?';
  const params: unknown[] = [tenantId, tenantId, projectId];

  if (options?.scope) {
    sql += ' AND pk.scope = ?';
    params.push(options.scope);
  }
  if (options?.keyPrefix) {
    sql += ' AND pk.key LIKE ?';
    params.push(options.keyPrefix + '%');
  }

  // Appended after the optional filters and OUTSIDE every branch: no combination
  // of options can omit it, and ORDER BY must follow the last predicate.
  sql += PROJECT_KNOWLEDGE_OWNER_PREDICATE;
  params.push(userId);
  sql += ' ORDER BY pk.captured_at DESC';

  const result = await db.prepare(sql).bind(...params).all<ProjectKnowledgeRow>();
  return result.results || [];
}
