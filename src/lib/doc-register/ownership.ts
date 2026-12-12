/**
 * Project ownership verification for doc-register save flows (EBATT-214 Sprint 3).
 *
 * After migration 0030, doc_register.project_id has an FK to project_contexts(id).
 * A second helper, verifyProjectWorkflowOwnership, covers the legacy
 * project_workflows namespace below. Six API routes still carry private
 * `verifyProjectOwnership` copies, none tenant-scoped: design-package `complete`
 * and `file` on project_workflows, four doc-register routes on project_contexts.
 * The comms routes use src/lib/comms/project-gate.ts (EBATT-781). The new save
 * route (Sprint 3) MUST verify ownership against project_contexts since that is
 * the FK target and the source of truth for Phase A ProjectContext.
 *
 * The project_contexts helpers are tenant-scoped predicates that take a
 * ProjectScopeInput: an org scope (`src/lib/data/project-scope.ts`, ADR-049 rule
 * 2) or a bare user id, which is the creator rule and keeps every existing
 * string caller's semantics. No row hydration — callers that need the full
 * project read it separately.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import { orgScope, type OrgClause, type ProjectScopeInput } from '@/lib/data/project-scope';

/**
 * Write gate (filing, issuing, accepting): the row is visible to `who` AND
 * `who` may change it. A bare user id keeps the creator rule — the project must
 * be owned by that user under the given tenant (NFR-sec-3).
 */
export async function verifyProjectContextOwnership(
  db: D1Database,
  tenantId: string,
  projectId: string,
  who: ProjectScopeInput,
): Promise<boolean> {
  return projectRowMatches(db, tenantId, projectId, orgScope('pc', who, 'write'));
}

/**
 * Read gate (downloads): the row is visible to `who`. Same tenant predicate as
 * the write gate; an org scope needs no write role.
 */
export async function verifyProjectContextVisible(
  db: D1Database,
  tenantId: string,
  projectId: string,
  who: ProjectScopeInput,
): Promise<boolean> {
  return projectRowMatches(db, tenantId, projectId, orgScope('pc', who, 'read'));
}

async function projectRowMatches(
  db: D1Database,
  tenantId: string,
  projectId: string,
  clause: OrgClause,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT pc.id FROM project_contexts pc WHERE pc.id = ? AND pc.tenant_id = ? AND ${clause.orgSql}`,
    )
    .bind(projectId, tenantId, ...clause.orgParams)
    .first<{ id: string }>();
  return row !== null;
}

/**
 * Returns true iff project_workflows (0014) row `projectId` is owned by userId
 * under tenantId. NOT verifyWorkflowProjectOwnership below (0006 workflows).
 *
 * NAMESPACE. This is the project_workflows counterpart to
 * verifyProjectContextOwnership above. The two tables are NOT
 * interchangeable: migration 0055's header records project_workflows = 1 row
 * (vestigial) against project_contexts = 91, with 0 id overlap. Call the one
 * matching the ids the subsystem actually writes; never fall back from one to
 * the other, because a fallback rescues a denial and that is the failure-open
 * shape this programme exists to remove.
 *
 * TENANT. project_workflows has no tenant_id column (0014 DDL; no ALTER adds
 * one), so the predicate is reached by joining users. This is defence in
 * depth, not a new restriction: users.tenant_id is a scalar column
 * (0004_multi-tenancy.sql:33), so a user belongs to exactly one tenant and
 * pw.user_id = ? already pins the tenant for any self-consistent AuthContext.
 * The join makes an INCONSISTENT AuthContext fail closed instead of passing.
 */
export async function verifyProjectWorkflowOwnership(
  db: D1Database,
  tenantId: string,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT pw.id FROM project_workflows pw ' +
        'JOIN users u ON u.id = pw.user_id ' +
        'WHERE pw.id = ? AND pw.user_id = ? AND u.tenant_id = ?',
    )
    .bind(projectId, userId, tenantId)
    .first<{ id: string }>();
  return row !== null;
}

/**
 * Returns true iff `workflowId` names a `workflows` row (migration 0006) whose
 * `projects` parent is owned by `userId` under `tenantId`.
 *
 * NOT `verifyProjectWorkflowOwnership` ABOVE. That one covers
 * `project_workflows` (migration 0014), a DIFFERENT table reached by
 * `src/lib/project-workflow/queries.ts`. This one covers the `workflows` +
 * `projects` pair from `migrations/0006_workflow-projects.sql`, reached by
 * `src/lib/workflow/queries.ts`. The names are near-anagrams; the third
 * parameter is deliberately named `workflowId` here and `projectId` there so
 * the call shapes differ at every site. Do not "harmonise" them.
 *
 * PREDICATE. Ownership is asserted on `projects.user_id`, NOT on
 * `workflows.user_id`, even though the latter exists and is one hop closer.
 * `workflows.user_id` is the actor who started the workflow (`createWorkflow`,
 * `src/lib/workflow/queries.ts`), and it can legitimately differ from the
 * project's owner: before #981 (EBATT-BUGFIX-990) the REST
 * `POST /api/v1/workflow/projects/:projectId/workflow` read the project
 * tenant-only before calling `startWorkflow(projectId, auth.context.userId)`,
 * so rows written then may carry a non-owner actor. That route is now
 * owner-gated by `getProjectForUser`. Gating on the actor would preserve the
 * old access; gating on the container's owner removes it.
 *
 * TENANT. Both tables carry `tenant_id` natively (0006:8, 0006:23), so no
 * `users` join is needed. Both are pinned: a `workflows` row whose tenant
 * disagrees with its project's is inconsistent data and must fail closed.
 */
export async function verifyWorkflowProjectOwnership(
  db: D1Database,
  tenantId: string,
  workflowId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      'SELECT w.id FROM workflows w ' +
        'JOIN projects p ON p.id = w.project_id ' +
        'WHERE w.id = ? AND w.tenant_id = ? AND p.tenant_id = ? AND p.user_id = ?',
    )
    .bind(workflowId, tenantId, tenantId, userId)
    .first<{ id: string }>();
  return row !== null;
}
