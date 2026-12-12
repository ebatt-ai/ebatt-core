/**
 * POST /api/v1/expert-queue/[id]/claim — Consultant claims a pending request
 * (EBATT-225 Sprint 3).
 *
 * Idempotent for the SAME consultant: re-claiming a request you already
 * hold returns 200 with the current row unchanged. A different consultant
 * trying to claim the same in-progress row gets 409.
 *
 * Auth: authenticateRequest → requireExpertOrSuperAdmin (EBATT-287; allowlist,
 * not a hierarchy minimum — `admin` stays denied). The claiming caller's userId
 * is written to expert_user_id, which FK-references users(id) and is satisfied
 * by a super_admin id as-is.
 * Race: the UPDATE WHERE clause includes status='pending' so concurrent
 * claims serialise — only one wins (changes=1); the loser re-reads the row
 * to determine which 409 reason applies.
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

async function readRow(
  db: D1Database,
  id: string,
  tenantId: string,
): Promise<ExpertRequestRow | null> {
  return db
    .prepare('SELECT * FROM expert_requests WHERE id = ? AND tenant_id = ?')
    .bind(id, tenantId)
    .first<ExpertRequestRow>();
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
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

    const { id } = await params;
    if (!id) {
      return apiError('validation_error', 'expert_request_id_required', { requestId });
    }

    const row = await readRow(env.DB, id, auth.context.tenantId);
    if (!row) {
      return apiError('validation_error', 'expert_request_not_found', {
        status: 404,
        requestId,
      });
    }

    if (row.status === 'in-progress') {
      if (row.expert_user_id === auth.context.userId) {
        return apiSuccess({ request: row }, { standard: 'EBATT-225', requestId });
      }
      return apiError(
        'validation_error',
        'expert_request_already_claimed_by_another',
        {
          status: 409,
          requestId,
          details: { code: 'expert_request_already_claimed_by_another' },
        },
      );
    }

    if (row.status !== 'pending') {
      return apiError('validation_error', 'expert_request_not_pending', {
        status: 409,
        requestId,
        details: { code: 'expert_request_not_pending', currentStatus: row.status },
      });
    }

    const updateResult = await env.DB.prepare(
      `UPDATE expert_requests
          SET status = 'in-progress',
              expert_user_id = ?,
              claimed_at = unixepoch()
        WHERE id = ? AND tenant_id = ? AND status = 'pending'`,
    )
      .bind(auth.context.userId, id, auth.context.tenantId)
      .run();

    if (updateResult.meta?.changes !== 1) {
      // Lost the race — re-read and surface the appropriate 409.
      const after = await readRow(env.DB, id, auth.context.tenantId);
      if (after && after.status === 'in-progress' && after.expert_user_id === auth.context.userId) {
        return apiSuccess({ request: after }, { standard: 'EBATT-225', requestId });
      }
      return apiError(
        'validation_error',
        'expert_request_already_claimed_by_another',
        {
          status: 409,
          requestId,
          details: { code: 'expert_request_already_claimed_by_another' },
        },
      );
    }

    const updated = await readRow(env.DB, id, auth.context.tenantId);
    return apiSuccess({ request: updated }, { standard: 'EBATT-225', requestId });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_queue_claim_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
