/**
 * DELETE /api/v1/expert-requests/[id] — Cancel a pending expert request.
 *
 * Auth-gated. Tenant + user scoped. Refunds 5 credits when cancelling a
 * pending row. Idempotent: DELETE on an already-cancelled (or refunded)
 * request returns 200 with refunded:0 (no double-refund). EBATT-225 Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { cancelExpertRequest } from '@/lib/expert/queries';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]?.env as Env;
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

    const { id } = await params;
    if (!id) {
      return apiError('validation_error', 'expert_request_id_required', { requestId });
    }

    const result = await cancelExpertRequest(env, {
      tenantId: auth.context.tenantId,
      userId: auth.context.userId,
      expertRequestId: id,
    });

    if (!result.ok) {
      if (result.code === 'NOT_FOUND') {
        return apiError('validation_error', 'expert_request_not_found', {
          status: 404,
          requestId,
        });
      }
      return apiError('validation_error', 'expert_request_in_progress', {
        status: 409,
        requestId,
        details: { code: 'expert_request_in_progress' },
      });
    }

    return apiSuccess(
      {
        refunded: result.refunded,
        creditsRemaining: result.creditsRemaining,
        alreadyCancelled: result.alreadyCancelled,
      },
      { standard: 'EBATT-225', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_request_cancel_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
