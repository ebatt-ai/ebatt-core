/**
 * POST /api/v1/transmittals/[id]/ack — Acknowledge receipt of a transmittal.
 *
 * Auth-gated. Validates partyId matches authenticated user context.
 * EBATT-029B Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { ackTransmittal, ackTransmittalSchema } from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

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

    const { id: transmittalId } = await params;
    if (!transmittalId) {
      return apiError('validation_error', 'Transmittal ID is required', {
        requestId,
      });
    }

    // Ownership check: look up transmittal's project_id, then verify user owns that project
    const transmittalRow = await env.DB
      .prepare('SELECT project_id FROM transmittals WHERE id = ?')
      .bind(transmittalId)
      .first<{ project_id: string }>();
    if (!transmittalRow) {
      return apiError('validation_error', 'Transmittal not found', { status: 404, requestId });
    }
    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      transmittalRow.project_id,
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

    const validation = ackTransmittalSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid acknowledgment input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = await ackTransmittal(env.DB, {
      recipientId: validation.data.recipientId,
      partyId: validation.data.partyId,
      ackStatus: validation.data.ackStatus,
      ackNotes: validation.data.ackNotes,
    });

    if (!result.success) {
      return apiError('validation_error', result.error ?? 'Acknowledgment failed', {
        requestId,
      });
    }

    return apiSuccess(
      { acknowledged: true },
      { standard: 'EBATT-029B', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_ack_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
