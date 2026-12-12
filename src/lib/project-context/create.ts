/**
 * EBATT-200 / EBATT-673 (MT-P1B-S2): ProjectContext creation.
 *
 * Moved out of `queries.ts` (`:27-119` at ca6cf77c3) to keep that file under the 300-line cap; the
 * body is unchanged except the scope input and the `org_id` column (spec §4.3, plan D4).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectContext } from './types';
import type { ProjectContextCreateInput } from './schemas';
import { hydrate } from './hydrate';
import type { ProjectContextRow } from './hydrate';
import {
  canWriteProjects,
  orgIdForInsert,
  orgScope,
  toProjectScope,
  type ProjectScopeInput,
} from '@/lib/data/project-scope';

/**
 * Generate a fallback project code when the user leaves the field blank:
 * `PRJ-XXXXXX` where XXXXXX is 6 uppercase hex chars from a fresh UUID.
 */
function generateFallbackProjectCode(): string {
  return (
    'PRJ-' + crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase()
  );
}

/**
 * Create a new ProjectContext with defaults. Returns the full hydrated record.
 *
 * EBATT-214 Sprint 2: requires `tenantId` (derived server-side from
 * `authResult.tenantId`, NOT user-supplied). Writes `tenant_id`, `user_id`,
 * and `project_code` columns added by migration 0030. Falls back to
 * `PRJ-<6hex>` when `input.projectCode` is blank/undefined.
 *
 * EBATT-673: `who` is a `ProjectScopeInput`; a bare user id is the creator rule (behaviour
 * unchanged). An org scope stamps `org_id`; a string leaves it NULL for the 0091 trigger. A
 * read-only scope (org `viewer`) is refused here as the data-layer backstop to the route's 403.
 */
export async function createProjectContext(
  db: D1Database,
  who: ProjectScopeInput,
  tenantId: string,
  input: ProjectContextCreateInput,
): Promise<ProjectContext> {
  const scope = toProjectScope(who);
  if (!canWriteProjects(scope)) {
    throw new Error('createProjectContext: scope may not create projects');
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const projectCode = input.projectCode?.trim()
    ? input.projectCode.trim().toUpperCase()
    : generateFallbackProjectCode();

  // BUG-FIX-147: persist optional country/region into location_json so the AI
  // extension (assembleProjectContext) can resolve regional vendor/compliance
  // hints from the project_contexts row. When neither is supplied, omit
  // location_json from the INSERT so the column default applies unchanged.
  const hasLocation =
    (input.country !== undefined && input.country !== null) ||
    (input.region !== undefined && input.region !== null && input.region !== '');

  if (hasLocation) {
    const locationJson = JSON.stringify({
      country: input.country ?? null,
      region: input.region ?? null,
      lat: null,
      lng: null,
      altitudeM: null,
      seismicZone: null,
    });
    await db
      .prepare(
        `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, application, project_code, location_json, created_at, updated_at, org_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        tenantId,
        scope.userId,
        input.name,
        input.projectType ?? 'battery',
        input.application ?? null,
        projectCode,
        locationJson,
        now,
        now,
        orgIdForInsert(scope),
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO project_contexts (id, tenant_id, user_id, name, project_type, application, project_code, created_at, updated_at, org_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        id,
        tenantId,
        scope.userId,
        input.name,
        input.projectType ?? 'battery',
        input.application ?? null,
        projectCode,
        now,
        now,
        orgIdForInsert(scope),
      )
      .run();
  }

  const read = orgScope('project_contexts', scope);
  const row = await db
    .prepare(`SELECT * FROM project_contexts WHERE id = ? AND ${read.orgSql}`)
    .bind(id, ...read.orgParams)
    .first<ProjectContextRow>();

  if (!row) throw new Error('Failed to read back created project context');
  return hydrate(row);
}
