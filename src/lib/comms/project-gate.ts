/**
 * The one project-ownership gate for the comms tables, rfis and transmittals (EBATT-781).
 * Every comms route, query-layer write and AI tool asks this module, so the namespace those
 * tables store is decided here and nowhere else.
 *
 * NAMESPACE: project_contexts, because rfis.project_id and transmittals.project_id reference it
 * (migrations/0106_rfis-transmittals-project-contexts-fk.sql; ADR-0010 Decision 2 as amended).
 * Never add a fallback to the other namespace: a denial rescued by the other namespace is the
 * failure-open shape ADR-029 removes.
 */
import type { D1Database } from '@/lib/cloudflare-types';
import { orgScope } from '@/lib/data/project-scope';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import type { ProjectAuthContext } from './transmittal-queries';

/** True iff ctx.userId owns projectId under ctx.tenantId, in the namespace the comms tables store. */
export async function verifyCommsProjectOwnership(
  db: D1Database,
  ctx: ProjectAuthContext,
  projectId: string,
): Promise<boolean> {
  return verifyProjectContextOwnership(db, ctx.tenantId, projectId, ctx.userId);
}

/**
 * The creator rule verifyProjectContextOwnership applies for a bare user id (doc-register/ownership.ts).
 * Its SQL does not depend on the id, which is bound, never interpolated: the '' here only selects the
 * creator branch, and callers bind the real user id in its place.
 */
const CREATOR_RULE = orgScope('pc', '', 'write');

/** Kept for the callers' query shape; ownership now lives entirely in RFI_OWNER_PREDICATE. */
export const RFI_OWNER_JOIN = '';

/**
 * Appended after the project filter on a query over rfis aliased `r`. Binds, in order: userId, tenantId.
 * One template literal, so scripts/org-scope-guard.ts sees the kernel clause on the project_contexts read.
 */
export const RFI_OWNER_PREDICATE =
  ` AND r.project_id IN (SELECT pc.id FROM project_contexts pc WHERE ${CREATOR_RULE.orgSql} AND pc.tenant_id = ?)`;
