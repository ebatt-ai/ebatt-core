/**
 * POST /api/v1/threads/[id]/settle — Mark a VENDOR_CLARIFICATION thread as
 * settled. Renders the transcript as a PDF, persists it via
 * saveGeneratedDocument with `docType='VENDOR_CLARIFICATION'`, then UPDATEs
 * `threads.settled_at`/`settled_by` so the thread leaves the active comms
 * surface and appears in the project's DocumentsCard instead.
 *
 * EBATT-224 Sprint 3 (FR-quote-4). Idempotent: a second call on a thread
 * already settled returns 200 with the existing settle metadata.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { settleClarificationThread } from '@/lib/comms/thread-queries';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env | undefined;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503, requestId,
      });
    }
    if (!env.PROJECT_DOCS) {
      return apiError('internal_error', 'Storage not configured', {
        status: 503, requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status, requestId,
      });
    }

    const { id } = await params;
    const outcome = await settleClarificationThread({
      db: env.DB,
      r2: env.PROJECT_DOCS,
      threadId: id,
      ownerUserId: auth.context.userId,
      tenantId: auth.context.tenantId,
      actorId: auth.context.userId,
    });

    if (outcome.kind === 'not_found' || outcome.kind === 'wrong_type') {
      return apiError('validation_error', 'Thread not found or not a vendor clarification', {
        status: 404, requestId,
      });
    }
    if (outcome.kind === 'forbidden') {
      return apiError('authorization_error', 'Access denied', {
        status: 403, requestId,
      });
    }

    return apiSuccess(
      {
        docRegisterId: outcome.docRegisterId,
        settledAt: outcome.settledAt,
        alreadySettled: outcome.kind === 'already_settled',
      },
      { standard: 'EBATT-224', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'thread_settle_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
