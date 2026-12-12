/**
 * POST /api/v1/rfis/[id]/respond — Add a response to an RFI.
 *
 * Auth-gated. Terminal-state guard enforced in library (rfi-queries.ts).
 * EBATT-029B Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { respondToRfi } from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import type { D1Database } from '@/lib/cloudflare-types';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const respondSchema = z.object({
  messageId: z.string().min(1),
  respondedByPartyId: z.string().min(1),
  responseStatus: z.enum(['OFFICIAL', 'DRAFT', 'SUPERSEDED']).optional(),
});

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env;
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

    const { id: rfiId } = await params;
    if (!rfiId) {
      return apiError('validation_error', 'RFI ID is required', {
        requestId,
      });
    }

    // Ownership check: look up RFI's project_id, then verify user owns that project
    const rfiRow = await env.DB
      .prepare('SELECT project_id FROM rfis WHERE id = ?')
      .bind(rfiId)
      .first<{ project_id: string }>();
    if (!rfiRow) {
      return apiError('validation_error', 'RFI not found', { status: 404, requestId });
    }
    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      rfiRow.project_id,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = respondSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid response input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = await respondToRfi(env.DB, {
      rfiId,
      messageId: validation.data.messageId,
      respondedByPartyId: validation.data.respondedByPartyId,
      responseStatus: validation.data.responseStatus,
    });

    if (!result.success) {
      return apiError('validation_error', result.error ?? 'Response failed', {
        requestId,
      });
    }

    return apiSuccess(
      { responseId: result.responseId },
      { standard: 'EBATT-029B', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rfi_respond_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
