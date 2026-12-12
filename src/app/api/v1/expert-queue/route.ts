/**
 * GET /api/v1/expert-queue — Consultant dashboard listing (EBATT-225 Sprint 3).
 *
 * Returns two arrays scoped to the caller's tenant:
 *   - pending: status='pending', ordered oldest first (LIMIT 50).
 *   - inProgressByMe: status='in-progress' AND expert_user_id=auth.userId,
 *     ordered most-recent claim first (LIMIT 50).
 *
 * Auth: authenticateRequest → requireExpertOrSuperAdmin (EBATT-287). Callers
 * who are neither `expert` nor `super_admin` get 403 (allowlist, not a
 * hierarchy minimum — `admin` stays denied).
 * Cross-tenant rows never appear (every WHERE includes tenant_id).
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { requireExpertOrSuperAdmin } from '@/lib/api/authorization';
import type { D1Database } from '@/lib/cloudflare-types';
import type { ExpertRequestRow } from '@/lib/expert/types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

interface QueueRow extends ExpertRequestRow {
  project_name: string | null;
  project_code: string | null;
  project_stage: number | null;
}

const QUEUE_SELECT = `
  SELECT er.*,
         pc.name AS project_name,
         pc.project_code AS project_code,
         pc.stage AS project_stage
    FROM expert_requests er
    LEFT JOIN project_contexts pc ON pc.id = er.project_context_id
`;

function shapeQueueEntry(row: QueueRow) {
  const { project_name, project_code, project_stage, ...request } = row;
  return {
    request,
    project: {
      projectId: row.project_context_id,
      projectName: project_name,
      projectCode: project_code,
      stage: project_stage,
    },
    questionExcerpt: row.question_body.slice(0, 140),
  };
}

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for('__cloudflare-context__')
    ]?.env;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const gate = requireExpertOrSuperAdmin(auth.context);
    if (!gate.authorized) {
      return apiError('authorization_error', 'expert_role_required', {
        status: gate.status,
        requestId,
        details: { code: 'expert_role_required' },
      });
    }

    const pendingResult = await env.DB.prepare(
      `${QUEUE_SELECT}
        WHERE er.tenant_id = ? AND er.status = 'pending'
        ORDER BY er.submitted_at ASC
        LIMIT 50`,
    )
      .bind(auth.context.tenantId)
      .all<QueueRow>();

    const inProgressResult = await env.DB.prepare(
      `${QUEUE_SELECT}
        WHERE er.tenant_id = ?
          AND er.status = 'in-progress'
          AND er.expert_user_id = ?
        ORDER BY er.claimed_at DESC
        LIMIT 50`,
    )
      .bind(auth.context.tenantId, auth.context.userId)
      .all<QueueRow>();

    return apiSuccess(
      {
        pending: (pendingResult.results ?? []).map(shapeQueueEntry),
        inProgressByMe: (inProgressResult.results ?? []).map(shapeQueueEntry),
      },
      { standard: 'EBATT-225', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_queue_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
