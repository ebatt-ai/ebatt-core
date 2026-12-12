/**
 * EBATT-216 Sprint 6: ensureDefaultProject helper.
 *
 * Returns the caller's default project within the acting organisation, or creates one.
 * The default is still one row per (user_id, tenant_id) (migration 0032's partial unique
 * index `idx_project_contexts_default`), but EBATT-926 resolves it inside the caller's
 * `ProjectScopeInput` so a user acting in org B never activates an org-A default the acting
 * org cannot read (#3089/#3090's class of fault):
 *
 * 1. Fast path: an unarchived `is_default = 1` row visible under the scope.
 * 2. Reuse: an earlier draft named `DEFAULT_PROJECT_NAME` visible under the scope. An
 *    unarchived draft is reused; an archived one only when it is empty (this helper's own
 *    archive from a previous org switch), so a draft the user filled stays archived.
 * 3. Create through `createProjectContext` with the same scope, then claim it.
 *
 * Claiming clears the previous default for (user_id, tenant_id) first; the clear archives
 * that row only when it is empty, so no row is deleted and no migration is needed. A lost
 * unique race is recovered by one scoped re-read; a second failure throws with context.
 *
 * A read-only (viewer) scope keeps the EBATT-673 creator fallback: its default is the user's
 * personal project, and the lookups must use that same bare user id or every call would
 * create a fresh project.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import { createProjectContext } from './queries';
import { DEFAULT_PROJECT_NAME, DRAFT_IS_EMPTY_SQL } from './draft-project';
import {
  canWriteProjects,
  orgScope,
  toProjectScope,
  type OrgClause,
  type ProjectScopeInput,
} from '@/lib/data/project-scope';

/**
 * Result shape: `created: true` when this call bootstrapped the default
 * project; `created: false` when it already existed (or a concurrent call won).
 */
export interface EnsureDefaultResult {
  id: string;
  projectCode: string;
  created: boolean;
}

interface DefaultProjectRow {
  id: string;
  project_code: string;
}

async function selectDefault(
  db: D1Database,
  tenantId: string,
  userId: string,
  read: OrgClause,
): Promise<DefaultProjectRow | null> {
  return db
    .prepare(
      `SELECT id, project_code FROM project_contexts
        WHERE user_id = ? AND tenant_id = ? AND is_default = 1 AND archived_at IS NULL
          AND ${read.orgSql}
        LIMIT 1`,
    )
    .bind(userId, tenantId, ...read.orgParams)
    .first<DefaultProjectRow>();
}

function isUniqueConstraintError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /UNIQUE constraint failed/i.test(msg);
}

/**
 * Clear the previous default and claim `projectId`. The clear archives the old row only
 * when `DRAFT_IS_EMPTY_SQL` holds; the claim unarchives the target.
 */
async function claimDefault(
  db: D1Database,
  tenantId: string,
  userId: string,
  projectId: string,
): Promise<void> {
  const now = new Date().toISOString();
  await db
    .prepare(
      `UPDATE project_contexts
          SET is_default = 0,
              archived_at = CASE WHEN ${DRAFT_IS_EMPTY_SQL} THEN datetime('now') ELSE archived_at END,
              updated_at = ?
        WHERE user_id = ? AND tenant_id = ? AND is_default = 1 AND id <> ?`,
    )
    .bind(now, userId, tenantId, projectId)
    .run();
  await db
    .prepare(
      `UPDATE project_contexts
          SET is_default = 1, archived_at = NULL, updated_at = ?
        WHERE id = ? AND user_id = ?`,
    )
    .bind(now, projectId, userId)
    .run();
}

/**
 * One claim attempt. A lost unique race returns the visible winner (or null when none is
 * visible); any other error is rethrown with the caller's identifiers.
 */
async function claimOrRecover(
  db: D1Database,
  tenantId: string,
  userId: string,
  projectId: string,
  read: OrgClause,
  orgId: string,
): Promise<DefaultProjectRow | null> {
  try {
    await claimDefault(db, tenantId, userId, projectId);
    return null;
  } catch (err) {
    if (!isUniqueConstraintError(err)) {
      throw new Error(
        `ensureDefaultProject failed for user=${userId} tenant=${tenantId}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const winner = await selectDefault(db, tenantId, userId, read);
    if (winner) return winner;
    throw new Error(
      `ensureDefaultProject: unique-constraint race for user=${userId} tenant=${tenantId} org=${orgId} but no visible winner`,
    );
  }
}

export async function ensureDefaultProject(
  db: D1Database,
  tenantId: string,
  who: ProjectScopeInput,
): Promise<EnsureDefaultResult> {
  const scope = toProjectScope(who);
  const userId = scope.userId;
  // A viewer (or any scope that cannot create) keeps the creator fallback, and the read
  // must use the same effective scope or every call would create a fresh project.
  const effectiveScope = canWriteProjects(scope) ? scope : scope.userId;
  const read = orgScope('project_contexts', effectiveScope);
  const orgId = scope.kind === 'org' ? scope.orgId : 'creator';

  // 1. Fast path: existing unarchived default visible under the scope.
  const existing = await selectDefault(db, tenantId, userId, read);
  if (existing) {
    return { id: existing.id, projectCode: existing.project_code, created: false };
  }

  // 2. Reuse an earlier draft visible under the scope: unarchived, or archived and empty.
  const prior = await db
    .prepare(
      `SELECT id, project_code FROM project_contexts
        WHERE user_id = ? AND tenant_id = ? AND name = ?
          AND (archived_at IS NULL OR ${DRAFT_IS_EMPTY_SQL})
          AND ${read.orgSql}
        ORDER BY (archived_at IS NOT NULL) ASC, created_at ASC
        LIMIT 1`,
    )
    .bind(userId, tenantId, DEFAULT_PROJECT_NAME, ...read.orgParams)
    .first<DefaultProjectRow>();
  if (prior) {
    const winner = await claimOrRecover(db, tenantId, userId, prior.id, read, orgId);
    if (winner) return { id: winner.id, projectCode: winner.project_code, created: false };
    return { id: prior.id, projectCode: prior.project_code, created: false };
  }

  // 3. Bootstrap via the existing create path (reuses generateFallbackProjectCode).
  const project = await createProjectContext(db, effectiveScope, tenantId, {
    name: DEFAULT_PROJECT_NAME,
    projectType: 'battery',
  });

  // Re-SELECT project_code (hydrated ProjectContext type does not expose it).
  const codeRow = await db
    .prepare('SELECT project_code FROM project_contexts WHERE id = ? AND user_id = ?')
    .bind(project.id, userId)
    .first<{ project_code: string }>();

  const winner = await claimOrRecover(db, tenantId, userId, project.id, read, orgId);
  if (winner) return { id: winner.id, projectCode: winner.project_code, created: false };
  return { id: project.id, projectCode: codeRow?.project_code ?? '', created: true };
}
